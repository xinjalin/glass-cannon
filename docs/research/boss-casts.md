# Boss casts: which ability each cast ID is

Research notes, 2026-11-20. Nothing here is in the code yet: the last section lists
proposals, of which only the label changes (item 3) have been made, in
`gamedata/boss-mechanics.json`.

The question: when a boss casts, the meter sees a skill ID. For most of them the game's
text has no name (or only "Attack"), and one visible ability is often several IDs (a cast,
then damage under other IDs, often from invisible helper mobs). This report says, per cast
ID, what the player actually sees, as far as our evidence reaches.

## Evidence and how far it goes

| source | what it gave | limits |
| --- | --- | --- |
| The raid capture of 2026-11-20 (`glass-cannon-v0.34.0-windows-x64\captures\20261120-182454`, 169 min, map 600082) | Every message: casts, cast times, marked ground, hits, effects, spawns with positions, HP, stagger gauge. 1 Reactor kill, 12 Ketu attempts with the kill, 13 Eternal Ludra attempts (best 53.3%) | Ludra's phase 2 was reached once, for 30 s. No Rahu: the raid splits five and five, and this character was in Ketu's group. Positions: every other player and mob is tracked, each boss cast carries the boss's facing and target point, and each hit carries where its target stood; your own character's place is known only when it is hit |
| Two raid captures since: 2026-12-30 (normal mode, `glass-cannon-widgets-test2-windows-x64\captures\20261230-213138`: the Reactor, Ketu and Ludra killed, the second Trial survived) and 2027-01-01 (hard mode, `glass-cannon-captures\20270101-180615`, map 600083: 29 wipes on Ludra) | Ludra below 42% HP, the helpers' casts of phase 2, and hard mode (mob types 2300277 to 2300290) | No Rahu in either. The lines sequence (1803390) in hard mode only |
| The app's saved fights (`%APPDATA%\io.github.xinjalin.glass-cannon\fights`): 11 Ludra fights of 13 Nov, 8 of 20 Nov | Boss casts, damage taken by skill and attacker type, deaths, boss HP. Until 2026-12-30 the only record of Ludra from 57% down to 42% (5 fights) | No helper mobs' casts, no spawns, no positions |
| The app's `boss-casts.json` | Which casts each boss type has ever made, with cast times | Counts only. No Rahu in it |
| The 23 other sessions under `Downloads\glass-cannon-test-*` and the release folders | Field bosses and a few short kills (last section but one) | No raid boss in any of them |
| `gamedata/skills.json`, `boss-skills.json`, `npcs.json` | Names, where there are any | Most of the raid's cast IDs have no entry at all |
| Guides, for names and what to do: MMOPIXEL's Ludra guide (10 Nov, the saved page), Mobalytics' Ludra guide (9 Nov), U4N's Ketu (7 Nov) and Rahu (6 Nov) guides, ExpCarry's raid guide (7 Nov; it says itself that it describes the older version) | The community's names, the order of phase 1, what to do | No skill IDs anywhere. Matching a name to an ID is ours, by order and by what the capture shows |
| Leads: GT Companion 0.5.111 has no warnings for this raid (earlier note; no newer installer on disk). A2Tools 2.0.99's local files hold only world event timers. Questlog 0.1.56 and LOXIN 0.1.114 were not unpacked for this: neither has boss-mechanic data in the versions looked at before | Nothing used | |

Confidence, as used in the tables:

- **confirmed**: the capture shows it directly (who is hit, how hard, which mobs appear, where).
  This confirms *what the cast does*, not what the community calls it.
- **likely**: the capture and a guide agree (same place in the fight's order, same shape of
  mechanic), so the guide's name is probably this ID.
- **guess**: one weak sign only. Say so before using it anywhere.

Numbers are from the 20 Nov capture unless a row says "13 Nov". Damage is per hit as the
game shows it; players had roughly 30,000 to 45,000 HP. "Avoided" means the hit arrived with
0 or 1 damage (dodged, blocked or jumped: the capture doesn't say which).

## How the IDs are built

- A boss's cast is usually `xxxxxx0` or `xxxxxx5`. Its damage comes under the same ID, or the
  ID plus a few, and for most big mechanics from a **helper mob**: an invisible mob spawned by
  the cast, with the boss's max HP (or 4,655 / 2 / 12 HP for things that can be hit), that
  does the casting and the damage. Ludra's helpers are mob types 2920745 to 2920820 (all
  named "Eternal Ludra" where they have a name), Ketu's 2920668 to 2920681, 2920775, 2920776,
  2920808, 2920818 and 2921311.
- **1000009 and 1001450 are not attacks.** They fire the moment a boss's stagger gauge
  empties (Ketu: gauge 4500 to 0 at about 128 s, full again 5 s later; confirmed on two
  attempts). 1000009 touches every player with no damage (effect 10000099, 1 s); 1001450 puts
  effect 10000002 on the boss for as long as it is down (Ketu 5 s; Ludra 10 s, twice, after
  the Trial). 9746 is Ludra getting back up.
- Effects that recur on players: 12000151 (20 s) is a damage-over-time wound from physical
  hits; 12000001 (1.5 to 3 s), 12000311 (2.5 to 3 s), 12000342 (3 s) and 16009201 (3 s) come
  with knock-downs or stuns (inferred from their length and the hits they ride on, not read
  from game text).

## Abyssal Forge: Ludra (map 600082)

The raid: the Central Abyss Fusion Reactor with all ten, then the group splits (Group 1
Rahu, Group 2 Ketu, five each, at the same time), then Eternal Ludra with all ten.

### Central Abyss Fusion Reactor (2301008)

One kill (162 s) in the capture; five more fights in the app's record with the same nine
IDs. None of the nine is in our game data. Guides say only that it alternates circular and
cross-shaped area attacks and that Auxiliary Reactors must be destroyed by two players sent
up the updraft, or the main reactor barely takes damage.

| cast | what it does (capture) | cast time | from | seen | confidence |
| --- | --- | --- | --- | --- | --- |
| 1802580 | Seven marked spots, landing 1.1 to 1.5 s later; 8,000 (12,600 max). Filler, every 5 to 8 s | none | pull | 11 | confirmed |
| 1802520 | Hits 1.8 players a cast (4 at most); 14,600, 23,000 max. Those hit stood 4 to 11 m from the reactor, those not hit mostly farther: perhaps the inner circle (6 hit positions) | 1.5 s | pull | 6 | confirmed; shape unknown |
| 1802515 | Mostly avoided (0.5 players a cast); 21,300 | 2 s | 99% | 6 | confirmed; shape unknown |
| 1802510 | Mostly avoided (0.8 a cast); 25,700, 37,500 max; 1 death | 2 s | 90% | 5 | confirmed; shape unknown |
| 1802555 | 2.6 players, two hits, half avoided; 13,600; effect 18025501 (3 s) on those hit. Those hit stood 8 to 15 m out, those not hit mostly closer: perhaps an outer ring (11 hit positions). Both Auxiliary Reactors (2301012 at 56% HP, 2301013 at 27%) appeared within seconds of one | 3 s | 80% | 5 | confirmed; link to the reactors is a guess |
| 1802540 | 2.5 players (5 at most), two hits; 19,600; effect 18025401 (8 s) on one player | 3 s | 67% | 2 | confirmed; what the 8 s effect is: unknown |
| 1802570 | Aimed at a player; 2.7 players take 4 to 5 hits of 10,300 (17,500 max), all within 5 m of the aimed-at spot and of the reactor; 4 of the kill's 7 deaths. Eight Lasers (2301010, 60 s) appeared with one cast | 3 s | 60% | 3 | confirmed |
| 1802530 | 1.5 players; 13,200 (18,200 max) | 1.5 s | 57% | 4 | confirmed; shape unknown |
| 1802550 | 3 players (6 at most), two hits, half avoided; 9,800 (22,200 max); effect 18025501 (3 s). Four Lasers (2301011, 43 s) appeared with one cast | 3 s | 50% | 4 | confirmed |

Around it: waves of Ludra Follower Drakan, Beast, Warmage and Officer (2301001 to 2301004;
their skills are 12392xx to 12394xx, hits of 1,000 to 7,000), and the Lasers (2301010 casts
1225300 "Laser" twice a second; 2301011 casts 1231980).

### Abyssal Wings Ketu (2301007)

Twelve attempts, ten of them longer than 20 s, one kill. Five players. The fight in order,
as every attempt ran it:

1. Pull, normal attacks.
2. First Abyssal Gaze: its lead-in starts at 79 to 84% HP (34 to 45 s in).
3. Normal attacks, now with falling orbs, laser lines and (from about 74%) scythes.
4. Stagger gauge empties at about 128 s: Ketu is down 5 s (1000009, 1001450).
5. Second Abyssal Gaze: lead-in at 59 to 63% HP, with the colour orbs.
6. From 53%: the 6.5 s cast with colour orbs in a row.
7. Eruption of Power at 29 to 34% HP.
8. To the kill: everything again, with 1801956 in place of 1801950.

| cast | game name | what it is | what it does, what to do | cast time | damage and effect IDs | how identified | confidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1801800, 1801810 | Attack | Opening hits on the tank | At the pull: 11,400 and 17,400 on the tank. 1801800 once more late in a long fight | none | same IDs | capture | confirmed |
| 1801870 | Attack | Flurry on the tank | Aimed at the tank 39 of 40 times: 8 hits over 2.8 s, 6,500 each (26,600 max), then two bleeds. Every ~98 s | 1.5 s | 1801870; effects 12000151, 18018601 (20 s) | capture | confirmed |
| 1801860 | Attack | Strike at a random player | Never aimed at the tank (0 of 27). A cone towards the aimed-at player (60° each side, reaching 24 m): two hits of 7,400 on 1.5 players, a bleed | 1.5 s | 1801860; effect 12000151 | capture | confirmed |
| 1801820 | Attack | Blast at the tank | 1.9 players; 10,700, 27,900 max; a 3 s knock-down on some. Rare (9 casts) | 2 s | 1801820; effect 12000001 | capture | confirmed; shape unknown |
| 1801840 then 1801841 or 1801842, then 1801843 then the other one | Attack; 1801843 has no entry | Scythe spin: two hits on opposite halves of the arena | 1801840 (hit on the tank, 11,800), then one of 1801841 / 1801842 lands 1.2 to 1.4 s later: two hits of 18,000 (29,700 max) on whoever is in it, half avoided, 3 s knock-down. By where the hit players stood, 1801841 takes one side of his facing (27 of 36) and 1801842 the other (19 of 28), reaching 20 m; players close behind him were rarely hit by either. Then 1801843 (tank, 11,100) and the other one. The order of 1801841 and 1801842 changes from chain to chain (25 to 22). 14 deaths. Move out of the first half, then cross into it. Every ~78 s | 1.3 s, none, 1.3 s, none | 1801840 to 1801843; effect 12000342 (3 s) | capture (positions); U4N (the scythe spin, then two halves) | likely: left and right of his facing. The split is not clean in the positions, and which is his left on screen was not checked |
| 1801850, then 1801851 twice, 1801934 with 1801930, then 1801932 (or 1801933) | Attack; 1801851, 1801932 to 1801934 have no entry | The eye mark and the jump | 1801850, then two quick hits (1801851: 6,400, on anyone within 5 m of him, front or back) as he leaves for the far end. 1801934 marks a random player (the tank 12 of 49 times): no damage, effect 18021302 for 3 s. 1801930 is cast at the same moment from 31 to 39 m away and lands 2.2 to 2.3 s later on 2.7 players, mostly for nothing (23,100 at most): the landing, which the tank should block. All 105 hit players stood within 9 m of the marked player's spot. 3.2 s later 1801932 (46 times, no damage on anyone) or 1801933 (3 times, and a mob 2920776 then casts 1801931: 19,300 to 22,500 on up to 5, 1 death). Every ~62 s | 2 s, then none | 1801851 (effect 18005602, 1 s); 1801930 (effects 18019301 2 s, 12000001 3 s); 1801931; mark 18021302, 18020008 | capture (positions); U4N (the jump the tank must block) | confirmed: a jump from the far end onto the marked player's spot. That 1801932 is "blocked, no ring" and 1801933 "not blocked, jump the ring" is a guess from 46 to 3 |
| 1801940 | Attack | Two falling orbs ("Sink silently and perish") | 4 s after the cast starts, two orbs (2920668, cast 1801942, 1 s) fall on two spots (2920669). Catching one puts effect 18019421 (30 s) on the catcher: 62 of 70 were caught. One that lands: 1801943, 28,200 (35,900 max) on 2.3 players; 5 deaths from 4 landings. From ~79% HP, every ~54 s | 2 s | 1801942, 1801943, 1801941 (a marker, 2920808); effects 18019421, 18019404 | capture; U4N | confirmed |
| 1801950 | (no entry) | Laser line | A row of 14 casters 6 m apart along an edge of the arena (2920676 × 14, each casting 1801951 for 1 s); the players hit stood 17 to 35 m from the caster that hit them, so these are beams across the arena, not round blasts: 22,500 (45,100 max), half avoided, 1.5 s knock-down, 12 deaths. A marker mob (2920702) stays 20 s. Outside the Gaze it is followed at once by 1801952: his own hit at close range (3 to 7 m, mostly in front), 11,300 (29,700 max) on 1.5 players and a 20 s bleed. Every ~45 s; 64 casts | 1.16 s | 1801951 "Attack", 1801952 "Attack"; effects 12000001, 18018601 | capture (positions); U4N (his hand shows where the lasers come) | confirmed for the row; the name likely |
| 1801956 | (no entry) | Laser line, late | As 1801950, below 34% HP (after Eruption of Power) | 1.16 s | as above | capture | confirmed |
| 1801830 then 1801831 | Attack; (no entry) | Chasing scythes | 1801831 is cast on a player and a Ketu's Scythe (2920670, 12 HP) appears and follows: 1801832, 9,100 a hit (12,900 max), no deaths. Kill the scythe. From ~74% HP; 21 casts | 2.1 s, none | 1801832; boss effect 18018812 (4 s) | capture; U4N | confirmed |
| 1801980, 1801880, then 1801963 once a second | Attack | Abyssal Gaze, lead-in | 1801980 at a player (the boss gets effect 568 for 42 s), 1801880, then 1801963 ticks for about 30 s while spirits come in waves: Fearsome Evil Spirits (2920674, 8 HP; 1801910 hits for nothing and slows, effect 12000461) and Destruction Evil Spirits (2920675, 2 HP; 1801920, 4,700). Kill them before they reach him | none | 1801963 (8,000, 61 hits in all); boss effects 568, 18019631 (30 s), 18018001 (39 s) | capture; guides | confirmed |
| 1801950 then 1801887, inside the lead-in | (no entry) | Ketu's double and its lasers | 1801887 brings a second "Abyssal Wings Ketu" (2920671) that marks 20 spots every 1.25 s for the rest of the Gaze: 1801881, 14,400 (24,900 max); with 1801885 and 1801888, 15 deaths | 1.16 s, none | 1801881, 1801882, 1801885, 1801886, 1801888, 1801891 | capture | confirmed |
| 1801902, then 1801969 (first Gaze) or 1801962 (second) | (no entry); Abyssal Gaze | Abyssal Gaze, the cast | A 20 s cast. As it ends: 1801892 every 0.5 s about 15 times (3,500 on 4 of 5) and 1801966 once a second 7 times (12,600 on nearly everyone; 4 deaths). End in the middle | 20 s | 1801892 "Attack", 1801966 "Abyssal Gaze"; boss effects 18018921 (7 s), 18019622 (6 s) | capture; game name | confirmed |
| 1801967, 1801968 | (no entry) | The colour orbs: 1801967 blue (turn away), 1801968 red (face it) | Each puts one orb out: 1801967 → 2920677, which casts 1801964 (1.5 s): 19,000 (26,900 max), 10 deaths. 1801968 → 2920678, which casts 1801965 (1.5 s): 23,200, 1 death. In the second Gaze and after the 6.5 s cast. As 1801965 went off, 57 of the 93 players who took nothing were looking within 60° of the orb and the 3 it hit were looking away; as 1801964 went off, 89 of 147 unhurt players had their backs more than half turned to it | none | 1801964 "Attack", 1801965 "Attack"; boss effects 18019671, 18019681 | capture (where players were looking); U4N | confirmed that they are the two orbs; the colours likely (1801965 is clear, 1801964 less so: its 15 victims looked every way) |
| 1801961 | Attack | Blast, then colour orbs in a row | From 53% HP, every 62 to 72 s: his own hit 26,200 (39,000 max), half avoided, 5 deaths; then two or three orbs (the two boss effects come with 1.0, 1.8 and 2.6 s) | 6.5 s | 1801961; then 1801967 / 1801968 | capture; U4N (orbs also come outside the Gaze, several in a row) | likely |
| 1801981, then 1801970, then 1801972 ten times | Attack; Eruption of Power; Attack | Eruption of Power | At 29 to 34% HP, once. Sixteen Mortal Soul Stones (2920672, 2 HP: two hits each) appear on a grid. Five casters at Ketu's place (2920679, 2920680, 2920681, 2920818, 2921311), one per player, each cast 1801971 (4.5 s) at one player, 17 to 34 m away: 15,000 (29,100 max) on about 3 players each (a fan towards that player, not a circle on them: those hit stood up to 46 m from the aimed-at spot). 20 deaths, the most of any ID in the fight. Breaking a stone gives the breaker effect 18018924 for 3.5 s (17 times in 8 attempts): the immunity | none, 9 s, none | 1801971 "Attack", 1801893, 1801894; effects 18018924 (3.5 s), 12000342; boss effects 568 (20 s), 18018816, 18019701 | capture; game name; U4N | confirmed |
| 1000009, 1001450 | (no entry) | Ketu staggered | See "How the IDs are built". About 128 s in, and again some 200 s later | none | effects 10000099, 10000002 (5 s) | capture (the gauge) | confirmed |

### Isolation Specialist Rahu (2301006)

**No capture at all.** The recordings of 6 Nov are no longer on disk, the app's record has no
Rahu, and on 20 Nov this character was in Ketu's group. What there is:

- From the game data: 1802680 Refracting Spear, 1802720 Soul Strike, 1802900 Wheel of
  Torment, 1802980 and 1802981 Feeding Time. From `boss-mechanics.json`: 1802730 (a 1.5 s
  cast that took 17 of 76 deaths on 6 Nov).
- From the guides (U4N, Mobalytics), with no IDs: cross-shaped attacks; a close hit followed
  by a ring with a safe centre; the eye mark with a line attack to aim away; the SOS Bomb
  (20 s, passed by standing with someone; three failures wipe); ring attacks to stack for;
  Wheel of Torment after the first HP threshold (everyone thrown to the edges, regroup on
  the marked player); puddles to drop at the edge; the arena cut in four at about 50%;
  Feeding Time (aim the eye's line through a monster).

Which ID is which of these, beyond the four named ones, is unknown. One recorded night in
Group 1 would settle it the way this report does for Ketu.

### Eternal Ludra (2301014)

13 attempts on 20 Nov (best 53.3%), 11 saved fights from 13 Nov (best 42.3%). Only three
of her IDs are in our game data (1803000, 1803010, 1803011).

**The 37 s block that 1803240 opens (2026-11-28).** Inside phase 1's script there is a
block with no variation at all: in all 26 of its runs in the replayed fights of the 21 Nov
night, each cast began within 0.1 s of the same moment after 1803240's cast began, and its
damage landed within a few tenths. The meter now counts down to each step from that cast
(`ludra.ludra.closing` in `gamedata/boss-mechanics.json`).

| step | cast begins | damage lands | what it is |
| --- | ---: | ---: | --- |
| 1803240 | 0 | (1803245 ticks from about +4, rarely) | The outer floor turns deadly and stays so for the block: the arena closes in |
| 1803210 | +6.9 | +10.0 (1803215) | Orbs to catch, and tornadoes leaving the centre in lanes |
| 1803120 | +12.5 | +15.3 | The breath, a cone in front of her |
| 1803250 | +17.9 | +20.4 | Lightning on every player |
| 1803210 | +21.7 | +24.9 (1803215) | Orbs and tornado lanes again |
| 1803120 | +27.3 | +30.2 | The breath again |
| 1803230 | +32.7 | +37.2 to +39.6 (1803235) | The red circle |

The eye mark (effect 12000064) goes on one player 6 to 7 s in (26 of 26) and comes off at
about +32 in 16 of them, just after the second breath, so it belongs to the breaths. Its
holder was hit by the breath in 2 of 43 breaths. Seen in the fight (the user, 2026-11-28):
she aims the breath, a cone, at where the eye's player stands; if that player dies before
she takes aim, it goes at a random player. So the card tells the eye's holder to keep it
off the raid, and everyone else to get out of the cone.

The red circle, seen in the fight too (2026-11-28): the centre takes a massive hit, and
outside the red circle, on the outer floor, there are only small ticks that can be healed
through. That settles 1803230's safe place, and it fits our positions after all: the
pulses we counted (1803235, about 5,000 each, on players 18 to 33 m out) are those ticks,
and the players they missed stood further in. Whether the centre's big hit is in our
records under an ID of its own is not checked.

What each step is on screen is a lead from a practice trainer made from clear videos
(angyeety.itch.io/aion2-zikel-practice, `ludra.html`; no licence, so nothing of it is
copied, and its author says it isn't exact). Its clock minus 2.6 s is seconds after
1803240's cast begins: with that, its tornado burst (+9.7), breath (+15.1), lightning
strike (+20.4) and red circle's blast (+36.7) fall within 0.5 s of our damage times. It
says: the outer floor floods purple and the arena shrinks to about 18 m; twelve tornado
lanes leave the centre with gaps between them; the breath is a cone of about 100° that
follows the player with the eye and is set 1.5 s before it fires; a circle about 5 m in
radius appears under every player 1.2 s before its strike; and for the red circle, which
fills the inner arena, the outer floor is the safe place (confirmed in the fight, above).
It corrects three of our rows below: 1803240 is the arena closing, not the tornadoes; the
"blast around her" that comes with 1803210's orbs is the tornadoes; and 1803230's pulses
are the outer floor's ticks, the price of standing where it's safe.

Its other page (`zikel.html`) is phase 2's Zikel sequence (our 1803390): four lines 3.9 s
apart after a 1.5 s lead, 17.1 s in all (we see the next cast 16.4 to 16.5 s after
1803390, 6 of 6); each line is marked 1.1 s ahead, struck, then safe to stand on while
everything off it blasts 1.6 s later; rows of pillars then cross the arena from the south,
west, east and north in turn. Hard mode adds a puddle under each player every 3.7 s. Its
"colours" mode is the later phase we have no record of: blue players west and red east
facing her, turning to red north and blue south after the second line. None of that is
checked against a capture.

**Phase 1 is a script.** Every attempt runs the same order; the only variation is a filler
around 29 to 40 s (one or two of 1803060, 1803070, 1803080, 1803090, 1803100, 1803110,
1803130) that moves everything after it by up to 9 s. The usual times, in seconds from the
pull: 0 tail swipe · 4 cleave · 7 double hit · 13 and 16 cleave and follow-up · 21 cleave ·
24 and 29 marked ground · 35 orbs (4 blue and red) · 44 fields · 50 tornadoes from the
centre · 57 orbs, then a blast around her · 63 double hit · 68 lightning on every player (1803250) ·
72 orbs, then a blast around her · 77 double hit ·
83 arena-wide · 92 fields · 98 sweeping breath · 102 and 108 marked ground · 113 orbs
(4 blue and red) · then the same blocks again until the Trial.

| cast | what it is | what it does, what to do | cast time | damage and effect IDs | how identified | confidence |
| --- | --- | --- | --- | --- | --- | --- |
| 1803080 | Tail swipe | Opens every pull, then about every 82 s. Lands 0.3 s after in the arc behind her (all 24 hit players stood 120° or more round from her facing, out to about 25 m): 2.2 players, three hits; 22,900 (40,300 max) when it connects, two thirds avoided; 3 s knock-down and a bleed. Tank: block it | 0.9 s | 1803080; effects 12000311, 12000151 | capture (positions); Mobalytics (the pull opens with a tail attack on the tank) | confirmed that it hits behind her; the name likely |
| 1803050 | Cleave on the tank | Aimed at the tank 22 of 28 times; two hits 1.2 s later in a cone in front of her (about 150° wide, 12 m; of 48 hit players none stood beside or behind her), 17,200 (23,900 max), a bleed. Second cast of every pull | none | 1803050; effect 12000151 | capture (positions); Mobalytics (a cleave follows the tail) | confirmed frontal cone; the name likely |
| 1803060, 1803070 | Side swipes, one side each | Fillers: 1.4 to 2.5 players within about 10 m, two hits, 21,300 and 16,500, a bleed. 1803060 hit only players on one side of her (10 of 10), 1803070 only players on the other (6 of 6) | 0.6 s | same IDs | capture (positions) | likely (16 hit positions) |
| 1803090, 1803100 | Heavy single hits | Fillers, 3 casts in all: one or two players, 32,400 | 1.5 s | same IDs | capture | guess (too few) |
| 1803110 | Heavy strike on one player | One player a cast, at any angle and any distance (9 to 58 m from her): 37,500, 68,600 max. 13 deaths in 13 casts on 20 Nov. A filler in phase 1, and twice in every Trial, 9 s apart | 1.5 s | 1803110 | capture | confirmed |
| 1803120 | The double hit | Third cast of every pull and straight after every 1803210. Two impacts, 0.5 and about 1 s after it goes off, over the half in front of her out to at least 24 m (all 19 hit players stood within 90° of her facing; of 117 players not hit, 107 were beside or behind her); usually avoided (0.5 players a cast); 23,100, 55,500 max; 11 deaths. Be behind her, or dodge or block both | 2.33 s | 1803120 | capture (positions); Mobalytics (a double hit to dodge or block follows the eye) | confirmed frontal half; the name likely |
| 1803130 | Two expanding rings | Aimed at the tank; two waves 1.6 and 2.2 s after it goes off reach 3.6 players (8 at most) on every side of her, 7 to 26 m out, two thirds avoided; 27,400 max; knock-down. Jump both. 5 casts | 1.5 s | 1803130; effects 12000311, 12000001 | capture; Mobalytics (two rings to jump, early in phase 1) | likely |
| 1803140 then 1803150 | Cleave, follow-up, and two blasts under players | 1803140: 16,700 on the spot of the player it is aimed at (those hit stood within 9 m of it; the tank 11 of 19 times). 1803150 at once: a cone in front of her (60° each side, 20 m), hits at 1.3 and 2.2 s, 21,300 (30,800 max), 6 deaths. And a field appears under each of two players (helper 2920745) that goes off 3 s later: 1803155, 23,200 (27,000 max), 13 deaths. Move off the field. At 13 s, then every ~106 s | 1.5 s, none | 1803140, 1803150, 1803155; effect 18031552 (5.5 s, on the field) | capture (positions) | confirmed; no guide name fits cleanly |
| 1803220, 1803225 | Twelve marked spots | Twelve marks on the ground each, landing 4.05 to 4.75 s after. 1803220 is aimed at a player who is not the tank (21 of 22). 26,800 and 15,500 (41,400 max), 2 s knock-down; 12 deaths together. Always as a pair 5 s apart, and 1803225 once more just before the Trial | 1.5 s | same IDs; effect 12000001 | capture (the marks); Mobalytics (plus-shaped areas) | confirmed for the marks; the plus shape is a guess |
| 1803200 | Orb set: four blue and the red | Four blue orbs fall from 10 m (2920753 over landing spots 2920752) at four fixed corners 28 m out, and the red one (2920755 over 2920754) 16 m from the centre, in front of her. 10 s to catch them. Red caught: 1803202 on the catcher, no damage, effect 18032014 for 15 s (17 of 20). A blue one lands: 1803203, 21,000 (31,500 max) on 7 of 10. The red one goes off: 1803204, 162,000 (224,700 max) on everyone: a wipe, 3 times. Blue: anyone jumps into them; red: the tank, blocking. Every ~78 s from 35 s | 2.33 s | 1803201 to 1803204; effects 18032011, 18032012, 18032021, 18032022 (10 s, on the orbs), 18032014 | capture (positions and heights); all three Ludra guides | confirmed |
| 1803210 | Orb set (two or three blue) and a blast around her | Two or three blue orbs 20 m out, and as the cast ends a blast around her (helper 2920793 at her feet casts 1803215 on itself, 0.7 s): 20,800 (40,900 max) on 2.9 players (6 at most), half avoided, 3 s knock-down, 12 deaths. The 91 hit players stood 7 to 18 m from her, on every side; those not hit were mostly 19 m or more away. Comes in pairs 15 s apart; effect 12000064 (25 s) goes on one player just before the first of each pair. Be 20 m from her as the cast ends | 2 s | 1803215, 1803201, 1803203; effects 16009201, 12000064 | capture (positions) | confirmed for the orbs and the blast around her. It is *not* the guides' eye attack (a large area on a marked player): 1803215 is centred on her and never aimed at the player with 12000064. 12000064 may still be the eye mark, with its attack unfound (guess) |
| 1803170 then 1803450 | Seven fields: "arena reduction", later "chasing tornadoes" | 1803450 touches every player (no damage, effect 18034502 for 3 s) and seven fields appear (helper 2920748) that tick 1803185 twice a second for 12 s on anyone within about 7 m of one: 7,200 (11,200 max), 9 deaths. The first two times in a fight they stand on fixed points (the centre and six of eight points 20 and 28 m out, two left free); the third time (137 to 158 s) they start where players are. Every ~48 s from 44 s | 2 s, none | 1803185; effects 18034502, 18031851 | capture (positions); Mobalytics' phase 1 order | confirmed for the fields; the two names likely |
| 1803240 | Tornadoes from the centre | A helper at the centre casts 1803246 (3.8 s), then another (2920751) stays there 30 s ticking 1803245 every 0.8 s; it hit only 4 times all night (15,300). At ~50 s, then every ~89 s | 1.5 s | 1803245, 1803246 | capture; Mobalytics (tornadoes come out of the centre together with an orb set; 1803210 follows it every time) | likely |
| 1803230 | The arena-wide attack | A helper at the centre casts 1803236 (4.2 s), then 2920750 pulses 1803235 four times in 2.5 s on 8 of 10 players: 5,000 a pulse, 31,500 max; 10 deaths. Twice before the Trial. Guides: run all the way out of the marked area. Positions: the players hit stood 18 to 33 m from the centre, the few not hit 11 to 25 m (11 samples), so where it is safe is not settled | 1.5 s | 1803235, 1803236 | capture; MMOPIXEL and Mobalytics (it comes twice before the first Bingo) | likely |
| 1803160 | Sweeping breath | Three bands of three blasts 30 m apart (helper 2920746 × 9, each casting 1803165 for 0.8 s), one band a second, crossing the arena from a side that changes (east to west, west to east, south to north all seen): 28,500 (42,500 max), 4 deaths; each blast reached players up to 23 m from its centre. Go to the far side | 1.67 s | 1803165; effect 18031651 | capture (positions); guides (a breath that sweeps from one side to the other) | likely |
| 1803250 | Lightning strike on every player | 1.0 s after it goes off, a strike lands on each player: three hits, 16,500 (30,500 max), two thirds avoided; 2 s knock-down and a bleed. 16 deaths, the most in phase 1. A player always took 3, 6 or 9 hits, by how many players stood within about 4 m, themselves included (alone 3, two together 6, three together 9), so players standing together take each other's strikes; 40 of the 42 players who took nothing stood alone. Always between a double hit and an orb set. Spread out and dodge your own | 1.5 s | 1803250; effects 12000001, 12000151 | seen on screen by the maintainer (2026-11-20); capture (hits per player against who stood together) | confirmed. (An earlier reading here, "a blast all round her", was wrong: the hit players were on every side of her because the melee group stands there together) |

**Ludra's Trial** (the guides' "Bingo"). Starts between 59 and 55% HP in all 15 recorded
Trials, always straight after a 1803225 (so probably a 60% trigger that waits for the
running block).

| cast | by | what it is | notes | confidence |
| --- | --- | --- | --- | --- |
| 1803010 "Ludra's Trial" (1.67 s) | Ludra | The grid appears | 6 × 6 tiles of 6 m: 35 unsafe tiles (2920772) and one safe tile (2920771), somewhere different each time | confirmed |
| 1803011 "Ludra's Trial" (16 s) | helper 2920770, centre | The wipe timer | Starts 1.8 s after 1803010 starts; its damage lands 2.9 s after it ends: 144,000 (224,700 max) on everyone outside the safe tile. So the blow lands about 20.7 s after the Trial's cast begins | confirmed |
| 1803012 (2.75 s, again every 3.75 s) | helper 2920757, centre | The blasts aimed at players that reveal tiles | 24,600 (43,300 max) on anyone standing in one; 30 deaths over both nights. Tiles it lands on get effect 18030121, then 18030123 for good | confirmed |
| 1803014 | the unsafe tiles | Standing on a revealed tile | 3,300 a tick (4,500 max) | confirmed |
| 1803013, 1803015 | the safe tile | The safe tile's protection | No damage; effect 18030131 (3 s) on players in it | confirmed |
| 1803221, 1803222, 1803223, 1803224 (instant) | Ludra | Unknown: one attack in four variants | Two per Trial (about 4.5 and 13 s in), a different pair each time. No damage ID of their own seen. Guides: after the first two reveals she attacks the middle of the arena | guess |
| 1803110 (1.5 s) | Ludra | Heavy strike, twice | See phase 1 | confirmed |
| 1803440 (instant) | Ludra | The Trial is survived | About 22 s after the Trial's cast began | confirmed |
| 1000009, 1001450 twice (10 s apart), 9746 | Ludra | Staggered, then up again | The free damage window: about 20 s | confirmed |
| 1803000 "Supply Eldritch Energy", 1803451, 1803275 (all instant) | Ludra | Into phase 2 | 33 to 38 s after the Trial's cast began. A helper (2920769, 4,655 HP) stands at the centre for 27 s | confirmed that it is the transition; what the player sees: unknown |

The Trial was survived in 7 of 15 records.

**Phase 2** (after the Trial, 57% down to 45%). From the five long fights of 13 Nov, plus
30 s of one attempt on 20 Nov. The damage numbers are thin and there are no positions, so
most names are weaker here.

| cast | what it is | what the records show | cast time | damage IDs | confidence |
| --- | --- | --- | --- | --- | --- |
| 1803260 | Five marked spots at a player | Five marks landing 2 s later. 27 casts, about every 23 s; it never damaged anyone | none | none seen | confirmed for the marks; what it is: unknown |
| 1803310 | Blasts under players that hit twice | Her own hit, 30,400 to 37,300 (2 hits), and fields under two players (helper 2920760, as 2920745 in phase 1): 1803315, 21,100 (27,100 max), 3 deaths. 17 casts. Spread, dodge both | 1.5 s | 1803310, 1803315 | likely (Mobalytics: areas under players that strike twice) |
| 1803280 | Expanding rings, two jumps | 12 casts; caught one player once: 1803285 (helper 2920819), 139,400, dead | 2.67 s | 1803285 | likely |
| 1803290 | The other ring cast | 6 casts; a helper (2920820) casts 1803295 for 3.23 s; hit no one | 2.67 s | 1803295 | guess (perhaps the rings that come with orbs) |
| 1803380 | Copies of players | Copies of raid members appear (2920763: 67 in the 9 casts of 2027-01-01) and each strikes once, 3.6 to 4.8 s after the cast begins: 1803385, 31,700 (42,600 max) on about 2, half avoided. 8 deaths in 11 casts on 13 Nov, 8 in 9 in hard mode. Usually straight after a ring cast | 2 s | 1803385 | confirmed (2027-01-01) |
| 1803350 then 1803370 | Unknown: a heavy hit that often comes twice | 1803370: her own hit, 32,900 (50,400 max) on about 2, a third avoided, 14 deaths. 17 casts, often two 19 s apart | 2 s, 1.67 s | 1803370 | guess: the "pizza" (two hits, opposite safe sides, can be blocked) |
| 1803270, 1803271, 1803272, 1803273 | Unknown: one attack in four variants | 12 casts over the four IDs; hit no one | 2 s | none seen | guess: four directions of one attack |
| 1803390 | The Zikel sequence: four lines, and a row of pillars after each | At 45% HP in all four records, then no cast for 16 s. Helper 2920764: 1803395, 36,000 (56,300 max), 8 deaths; and 1803396, 164,000 to 226,000, 6 hits, 6 deaths. Guides: lasers from south, west, east, north; face each as it comes. Worked out below | 3 s | 1803395, 1803396, 1801951 | confirmed in hard mode (2027-01-01) |
| 1803360 | Orb set: four blue and the red | Straight after the Zikel sequence (3 of 4), once more later. Its orbs come 3.4 s after it begins: hard mode 10 of 10, normal 1 of 1 (2026-12-30) | 2 s | as 1803200's | confirmed |

**The last stages (2026-12-30 in normal mode, the whole kill; 2027-01-01 in hard).** Before
these two nights nothing of her was on record below 42% HP. The guides have the colours (red
and blue players kept apart), a second Bingo at about 25%, and the coloured safe spots to
enter in the last second.

| cast | by | what it is | what the records show | confidence |
| --- | --- | --- | --- | --- |
| 1803006 and 1803005 (instant), then 1803400 (2.5 s) | Ludra | A stage opens at about a third of her HP | At 32.5, 31.9 and 31.0% in hard mode, 29.2% in normal, and again straight after the second Trial (normal, 5.3%) | confirmed that it opens a stage |
| 1803401, 1803402 (instant) | Ludra | The stage going on | From 4.6 s after 1803400, about 20 a second between the two, until the second Trial. The players themselves cast 1803403 to 1803407 meanwhile: a mark that jumps between players, so probably the guides' colours | likely |
| 1803040 "Ludra's Trial" (2.67 s), 1803041 (16 s, helper 2920799) | Ludra | The second Trial | At 24.7 and 23.7% in hard mode, 19.1% in normal. The times below | confirmed |
| 1803410 (2.17 s), then 1803030 "Ure's Area" (5 s), 1803035 from helper 2920768 | Ludra | Unknown, under 2% HP | Normal mode only so far, once; 2 deaths | confirmed that it comes; what it is: unknown |

The second Trial, in seconds from 1803040's start, the same to 0.1 s in all three: it goes
off at +2.7; the timer 1803041 starts at +7.3 to +7.4; the aimed blasts (1803012) come at
+7.4 and then every 3.7 s; the orbs start to fall at +8.1, and the ones nobody caught go off
at +16.3 (8 of the 10 deaths after the two hard mode ones, and both pulls were over there);
the timer ends at +23.3 to +23.4; 1803440 (survived) is at +26.1, in the normal kill. Not
known: when its blow lands (between the last two; nobody took it), and how it ends in hard
mode. The card is `ludra.ludra.trial2`.

**The lines and the pillars (1803390).** Seven casts in hard mode on 2027-01-01, alike to
0.1 s, in seconds from the cast's start:

| | round 1 | 2 | 3 | 4 |
| --- | ---: | ---: | ---: | ---: |
| the line strikes (1803395: 46,000 to 64,000) | 5.7 | 9.7 | 13.6 | 17.6 |
| everything off the line goes off (1803396: 147,000 to 244,000) | 7.3 | 11.2 | 15.2 | 19.1 |
| a row of 14 pillars 6 m apart is set off (1801951, helper 2920676: Ketu's line of beams) | 8.3 | 12.3 | 16.3 | 20.2 |
| the pillars hit | 9.5 to 10.4 | 13.3 to 13.8 | 17.4 to 17.5 | 22.3 |

So: off the line as it strikes, then onto it. Players the line hit stood 0 to 3.6 m from it
(11), those it missed 3 m or more (20); players 1803396 then hit stood 2.1 to 12.5 m off it
(10), those it missed mostly within 1.4 m (68). The four lines lie at the same angles in the
same order every time, and the pillars come from the south, west, east and north, as the
guides have it (the game's y grows southwards: [protocol.md](../protocol.md)). 34 deaths in
the 24 s after the seven casts: 1801951 13, 1803395 11, 1803396 10. Hard mode adds 1803012, a
blast at a player, every 3.75 s. In normal mode we have no recording of it with the helpers'
casts; the saved fights of November agree in the damage and in the next cast (16.4 to 16.5 s
on, 6 of 6). The card is `ludra.ludra.lines`.

### Hard mode (2027-01-01, map 600083)

Its own mob types, 2300277 to 2300290, named as the normal mode's: Rahu 2300282 (not seen),
Ketu 2300283, the Reactor 2300284, Eternal Ludra 2300290. One kill of the Reactor and of Ketu
and 29 wipes on Ludra, best 23.2% HP; the first Trial came at 46.9 to 58.9% HP. The casts,
their order and their times are the normal mode's, the 37 s script's with them (39 runs). Enrage 600 s on
all 34 of Ludra's pulls, as in normal. What differs:

- **More red orbs.** One set of each:

  | cast | hard | normal |
  | --- | --- | --- |
  | 1803200 | 6 blue, 2 red | 4 blue, 1 red |
  | 1803210 | 4 blue, 2 red | 2 or 3 blue |
  | the first Trial | 3 blue, 1 red | 2 blue |
  | the second Trial | 2 blue, 2 red | 4 blue |
  | 1803360 | 4 blue, 1 red | 4 blue, 1 red |

  Ones nobody caught go off 8.2 s after they start to fall. The red one (1803204) was the
  night's top killer, 135 deaths, none of them from 1803200's sets: 112 from 1803210's (the
  two orb steps of the 37 s script), 15 from the first Trial's, 8 from the second's.
- **1803012** also comes in the lines sequence (above).
- **Creeping Hellfire (1806495)**, her own instant cast, about 15 a second: in the first Trial
  from +1.1 s for 9 to 20 s, in the second from +8.9 s. 94 hits landed, median 5,037; 2
  deaths. **1806496**, instant too: four as the first Trial begins (12 of 12), five at +7.8 s
  of the second (2 of 2); what it does is unknown. Neither was in the normal kill two days
  before, so they are hard mode's, or came with a game update in those two days.

The meter logs only one a second of an instant cast that keeps coming (1806495, 1803401,
1803402), past the first nine, so its counts of those are not how often she cast them.

## Corroded Decontamination Facility (map 620011)

Added 2026-11-28, from one night: a first clear, recorded whole
(`glass-cannon-v0.41.0-windows-x64\captures\20261128-124103`, 137 MB, no gaps on replay) and
in the app's saved fights. Dungeon key `ErosionPurifier_01`, a Sanctuary, ten players. One
fight each with the first three bosses, so their rows are thin; seven pulls of 150 to 555 s
with Terminator Bargott (six wipes and the kill), whose casts never varied in order.

Guides, for what a move is and what to do (leads: nothing of theirs is copied, the wording
here is ours):

| guide | what it gave |
| --- | --- |
| GuideMMO (2026-07-09), with a clip of each move | Each boss's attacks in the order it uses them, and the mechanics with their HP thresholds. The fullest |
| aion2t.com (2026-04-17), with a picture of each move | The same moves, named and described independently |
| Mobalytics (2026-11-27) | The ten-player version on Global: Bargott has 8 hit points in the bomb phase; the voice lines |
| AION2 Codex (2026-09-29), Metaroad (2026-10-21), Aion 2 Timers | Digests of Korean video and written guides from the eight-player version |
| Metabot, the fan wiki | Game client data: Klawfly's skill names, Bargott's enrage at 8:00 |

"Likely" below means the guides agree with one another on a move and our record has it
where they say (its place in the order, its HP threshold, who it hits). A first reading of
this night against the two digests alone got three of Bargott's moves wrong (the three
circles as a "left, right, front" combo, the rolls as a jump with waves, the flash as time
bombs); the fuller guides, and the checks they pointed to, put them right.

Across the raid: **a hit of exactly five times the victim's max HP is a kill by design**
(240,300 on a player with 48,060 HP, 223,590 on 44,718, and so on). Klawfly's 1805840,
Blatt's 1804430, 1804431 and 1804401, and Bargott's 1803725 after his enrage all do it.

### Surveillance Device (2301216)

One kill, 95 s. No guide covers it. Three casts in a fixed 13 s loop: 1243040 (2.5 s cast),
1243050 (2 s), 1243091 (2.5 s), each a few small hits (about 2,000). The damage that
matters is helper 2920999's 1243100: 119 hits of about 10,300 on 2 players at a time (4 at
most), 3 of the 4 deaths. What it looks like: not known. Around it: Contaminated Sura
Battle Mages and Soldiers and a Defiled Sura Captain (2301201, 2301202, 2301217).

### Devouring Klawfly (2301209)

One kill, 292 s, 11 deaths. The guides stress the poison: most of his attacks add a stack,
and three stacks hit very hard, so cleanse.

| cast | what it does (our fight) and what the guides call it | cast time | when | confidence |
| --- | --- | --- | --- | --- |
| 1805840 | A hit of 5 x max HP on 1 to 2 players: 3 deaths. **The stones**: he summons six, numbers four players and jumps on them in order; break five, hide behind the sixth from this blast, and leave as it ends (the stone bursts) | 3 s | 75% and 25% HP | likely |
| 1805820 Unstable Venom Sphere | A 20 s cast. **The orbs**: eight spread out from the centre; take one only while it is purple, one player at a time in an agreed order (the others turn red or orange for a moment after each). An orb reaching the wall wipes the raid | 20 s | 49% HP | likely |
| 1805806, then 1805807 | 16,000 to 19,000 on all ten, 5.35 s after 1805806 starts (2 of 2): 3 deaths. Perhaps the guides' half circle then a very large circle | 1.5 s | 35% and 24% | confirmed; what it is: a guess |
| 1805830 | The raid's only cast with marked ground: 7 areas (5 once), landing 2.85 s later; almost all avoided. Perhaps the poison rain on each player | none | 4 times | confirmed; the name: a guess |
| 1804750, then 1804756 and helper 2920887's 1804757 | 4,100 a hit on 2 to 5 players, 1.8 s after 1804750: 3 deaths | 1 s | 38% and 22% | confirmed; what it is: unknown |
| 1804710, 1804740, 1804700, 1805805 | Hundreds of hits of 1,500 to 2,400: the steady damage | 0 to 1.2 s | throughout | confirmed |

Not placed: the guides' web pull (he jumps to the edge and drags everyone toward a poison
field), the beam (a breath that turns 90 degrees: stand behind him) and the burrow (he
chases one player, from about 55%). The game client names a 3 s cast with a 3 s warning
"Wriggling Poison Fluid"; which ID it is we can't tell.

Mobs around him: Detritus (2920890, 2920891: the stones; one hit of 32,974 on 3 players
from 2920890's 1804785), and Klaw adds (2920973: twelve, 180,000 HP each, six at about
40% and six at about 15%, each living about 8 s).

### Black Blood Blatt (2301207)

One kill, 292 s, 22 deaths. Both of his big mechanics show step for step in the record.

**The colour phase**, at 72% HP (guides: about 75%, and again near 20%). He names two
colours in a voice line, the first word being the first colour; he fires a shot to dodge
(and to keep off the puddles), then everyone must be in a puddle of the first colour, then
the same for the second.

| after 1804568 | cast | what it is |
| ---: | --- | --- |
| 0 s | 1804568 (instant) | the phase opens |
| 2.4 s | 1804512 (1 s cast) | his shot |
| 6.4 s | 1804431 (1.1 s cast), landing at 7.9 s | the first colour's check: 5 x max HP on four players |
| 9.1 s | 1804512 | his shot again |
| 13.1 s | 1804430 (1.1 s cast), landing at 14.5 s | the second colour's check: 5 x max HP on the other six |

The whole raid died to it and was back up within seconds.

**The slimes**, at 28% HP (guides: 25% to 35%). Four slimes (2920951), two players to
each. Keep yours at low health, not dead; aim his line away from it; step into his white
beam so it doesn't heal the slime (a slime healed to full explodes); then kill the slime
in the last two seconds of Fierce Toxic Aura Wave for a barrier that lasts about three.

| after 1804420 | cast | what it is |
| ---: | --- | --- |
| 0 s | 1804420 (2 s cast) | the slimes appear |
| 5.7 s | 1804512 (1 s cast) | his line |
| 8.8 s | 1804513 (1 s cast) | the white healing beam (26,800 to 33,600 on whoever takes it) |
| 11.9 s | 1804512 | his line again |
| 15.0 s | 1804513 | the beam again |
| 18.1 s | 1804432 Fierce Toxic Aura Wave (4 s cast) | the wipe to shelter from |

In our fight the slimes' 1804428 hit seven players for 33,000 to 38,000 (3 deaths: a slime
exploding), and helper 2920955's 1804421 hit 2 to 5 players for 10,000 to 14,400 several
times (6 deaths).

Other casts: 1804401 (5 x max HP on one player at 20%, after 1804400 and two 1804402: the
second tentacle phase, by the guides' threshold); 1804510, 1804580, 1804550, 1804540,
1804570 and 1804410, 1,700 to 2,200 a hit, hundreds of hits (the guides' charge and cone,
three lines, red eyes, cross and grab, and closing rings: not matched to IDs).

Mobs: Black Tentacle Lawa (2920861, 2920949, 2920953), Blatt's Tentacles (2920944: 7,209 a
hit on one player, the grasp that roots), Blatt's Crimson Tentacles (2920956).

### Terminator Bargott (2301208)

Seven pulls: wipes at 10%, 45%, 1.4%, 63%, 2.8% and 67%, then the kill in 430 s. 155 deaths.
244.9 M HP. **He enrages 484 s after the pull** (the game's own timer read 483.9 to 484.1 in
all seven; the game client says 8:00); three wipes ran past it, and after it 1803725 hits
for 5 x max HP.

The first 50 s are the same every pull: 1803705 at 0, the three circles (1803660 to
1803690) at 5 to 12 s, the leap (1803770) at 15, the rain (1803820) at 21, 1805720 at 27,
the slams (1803725) at 30, rolls (1803780) at 38, 1805720 at 49. After that the order holds
but the times drift, as phases come by HP.

| cast | what it does (seven pulls) and what the guides call it | cast time | when | confidence |
| --- | --- | --- | --- | --- |
| 1803660, then 1803670, 1803680, 1803690 | An instant cast, then three hits 2.3, 4.7 and 6.15 s later, 1,300 to 1,450 each, with a 4.5 s effect (18036604: the burn that stacks). **Three circles**: the first close, the second wider, the third far out with the safe ground close in (and far away). 1803700 or 1803705 comes about 6 s before | 1 s (670) | 5 s, then with each cycle | likely |
| 1803770 | **The leap to the centre**, with a red wave to jump. Helper 2920790's 1803855 hits 1 to 6 players for 22,000 to 24,000, 3.7 to 7.1 s after the cast starts (later the farther out): those the wave caught. 27 deaths | 2 s | from 15 s, then every 124 to 133 s | likely |
| 1803820 | 6.0 s after 1803770, every time. **The rain**: a puddle lands under each player (three each, the guides say) and stays; drop them away from the middle | 3 s | after the leap | likely |
| helper 2920790's 1803840 | 6,700 to 9,600 every half second on whoever stands there, one player at a time (five at once as the rain fell): **a puddle**. 28 deaths. 1803850 (2,700 to 4,800) is perhaps the cost of clearing one: three players get a red aura after the slams and can walk puddles away | | all fight | likely |
| 1803725 | 14.4 s after 1803770 (22 of 22 before the enrage). Three hits on 9 or 10 players, 3.8, 4.8 and 6.4 s after the cast starts, each smaller the more players take it (16,000 to 20,000 on 7 or 8; 8,000 to 12,000 on 9 or 10). **Three shared slams**: three red markers one after another, to his one side, the other, then the centre; as many players as possible in each. **60 of the 155 deaths** | 1.8 s | after the rain | confirmed |
| 1803780, then 1803790 and 1803801 | 1.5 s after it starts, hits of 1,300 that slow (1803790, effect 18037901) for 5.5 s, and 1803801 at +3.8 s. **The rolls**: two quick ones (at the farthest player, then the nearest), then a third | 1.4 s | every 30 to 50 s | likely |
| 1803860 | **The bombs.** Numbered marks on eight players (effects 12000600 to 12000607, 30 s) and eight bombs on the floor (ten the second time). 1803825 follows at +3.8 s and 1803780 at +6.85 s | 1.3 s | 82% and 27% HP | confirmed |
| 1803800 | Seven instant casts from 10.65 s after 1803860, 2.4 s apart (11 of 11); with 1803780's, eight rolls, one at each number in order. Stand so each roll runs him through a bomb. If a numbered player is dead he rolls at the nearest instead | none | after 1803860 | likely |
| 1803810, 1803815 | 28.4 s after 1803860, a hit on all ten: 8,000 to 14,400 (1803810, twice) or 16,000 to 29,000 (1803815, 4 times). In the other 5 of the 11 sequences nobody was hit: **bombs left standing blow up** | none | after the rolls | likely |
| 1803661, and the Hydraulic Press's 1999100 | From 38 to 41 s after the first 1803860, every 7.0 s for the rest of the fight: **the presses** (the guides' hammers) falling on tiles. 20,000 to 24,000 on whoever is under one, 5 deaths | none | after the first bombs | confirmed |
| 1803776, then 1805761 at +4.4 s, 1805710 from +7.3 s | **The platform**, at half health. He jumps off the arena and drags everyone to one side. A target with 8 HP appears and counts down to 0 over about 20 s: pick a bomb up, target him, throw it, eight times. 1805710 pulses 15 times, 1.4 s apart (his shots) | 2 s | 48% to 50% HP | confirmed |
| 1805700, then 1805707 | **The blinding flash**: his gauntlet glows blue, he jumps and sets off a bomb; turn your character away. 2.1 s after the cast starts about half the raid got a 4.8 s effect (18057053: the blind). At +3.2 s some 150 instant casts follow (1805707): the orbs to dodge | 1.5 s | every 150 to 230 s | likely |
| the Time Bombs' 1242865 (2921072) | 27,000 to 33,600 on all ten, 13.9 s after 1805700 starts (within 0.1 s) but after only 6 of 14 flashes | | | confirmed; what sets it off or prevents it: unknown |
| 1805730, then 1805750 at +4.85 s | **The spinning chains** ("Chain throwing time"): a 10 s effect (18057301) on 3 to 7 players, from helpers 2920979. Chained players run over the bombs on the floor and keep clear of everyone else. Helpers 2920980 and 2920981's 1805755 then hits 4 to 7 players with a 2 s stun (12000540): the collisions | 1 s | 5 a fight | likely |
| 1805740, then 1805741 at +3.15 s | Two casts that always come as a pair | 1.2 s | 4 a fight | confirmed; what it is: unknown |
| 1803730, then 1803740 or 1803750 at +3.1 s; 1803775; 1805713 | Not matched. The guides still have a laser (he taps his belly, fires ahead and turns: stand behind, or very close or far) and two black holes that pull and slow | 1.2 to 2 s | | unknown |
| 1000009 + 1001450 | His stagger gauge emptied | | 33% to 36% HP | confirmed |

19 deaths have no killer in the record, 8 of them with no damage at all (the whole raid
within 3 s, in two pulls): a reset, or a kill the game doesn't send as damage.

**In the data now** (`gamedata/boss-mechanics.json`): 28 labels, 1803725 among the casts
always warned of, and twelve cards (`cdf.`). Bargott: the leap and the slams (counted down
from 1803770), the numbered rolls and the blast for bombs left, the bomb phase, the flash,
the chains (yours, and everyone else's) and a puddle under you. Blatt: the colour phase's
two checks, the slimes step by step, and Fierce Toxic Aura Wave. Klawfly: Unstable Venom
Sphere and the blast to hide from.

**Open:** the Surveillance Device's 1243100; what sets off the Time Bombs' blast; Bargott's
laser and black holes, and the casts not matched; whether 12000600 is the number 1; the
deaths with no damage; whether Blatt's 1804568 and 1804420 open their phases every time
(one fight).

## When nine dungeon bosses cast what (Nest, Cradle, Temple)

The numbers in `gamedata/boss-scripts.json`, which the boss timers go by, and how they were
found (2027-01-02). Recordings of 2026-12-23 to 2026-12-27: 85 pulls of Dying Dramata's Nest and
49 of Cradle of Nihility, each in Conquest and Conquest [Hard], and 9 of one stage of Submerged
Life Temple. "First pick" = the first move the boss chose after its HP passed the mark, fixed
follow-ups aside.

**Four things hold for all nine.**

1. **A move has a fixed length.** The next move starts that long after the last one started, the
   same in both modes: within 1 s in 95 to 99 of 100 when lengths learnt from some pulls were
   held against the others. Nothing runs from the pull's start. Found as the middle value of the
   gaps between casts, staggers left out. Looser ones: Nasium's 1606200 (3.1 to 6.45 s), Durvati's
   1805110 (12.55 to 14.1), Valkan's 1804180 in hard mode (4.5 to 8.0), Pydeon's 1804840 (7.8 to
   9.5).
2. **The big casts come at HP marks, and none is ever skipped**, however fast the kill. The mark
   lies between the highest HP the cast was seen at and the lowest at which the boss was free and
   did something else (Nasium's 80%: cast at 79.99, something else at 80.18). The boss finishes
   its move and what always follows it first, so the cast itself can come well after the mark (16 s
   behind Durvati's longest pair of moves, 34 s behind Valkan's set piece).
3. **Other casts go by their own cooldown**, which the game sends with the cast (`0x3802`) and
   which runs on during a stagger. None came again sooner; how much later varies.
4. **A stagger cuts the move under way**, which isn't made again, and the boss's next move comes
   about 5.15 s after the break.

| boss (mob types) | at an HP mark | by a fixed time, or its cooldown |
| --- | --- | --- |
| Manager Nasium (2310507; hard 2300153) | 1606200 at 80%; 1606150 at 60% (no damage to anyone in 28 pulls); 1606200 again at 40%, and 61 s after the first: kills under about 85 s don't see it | A third 1606200 10.2 s after the second. The player copies' blow (1606235) 1.65 s after 1606230, so 6.6 s after 1606210 |
| Broodkeeper Nayatman (2310508; 2300154) | 1605370 at 80, 66 and 33%, the last two not at the first pick (12 of 32 in the pulls that tested it); 1605390 at 50%, and 10 s after the last 1605370 | 1605390 again from 17.5 s after the last, if 10 s have passed since a 1605370. 1605325, which always follows 1605320, is made twice in a row in 23 of 37 (Conquest) and 61 of 93 (hard) when 1605320 began under 70%, and never above it; what decides it isn't known. His helper's blow (1605395) 3.75 s after each |
| Decaying Durvati (2310509; 2300155) | 1805110 at 66%; 1604330 at 30%; at 15% 1805110 again, in hard mode 1805120 | 1604230 first 3.75 s after 1604140 (not in hard mode, where 1805125 or 1805126 mostly comes between) or 8.0 s after 1805125 or 1805126; again from 63.5 s after the last. The swamp's blow (1604300) 7.1 s after 1805110 or 1805120 |
| Multiverse Veltiras (2311302; 2321302) | 1802220 at 81%, 1802270 at 50%, 1802220 at 31%, each 0.75 s after an instant 1802350 | None in the file. The last blast (1802235) hits 11.3 s after 1802220 when it comes, which was after 11 of 31: in the others each helper's cast of it was stopped first |
| Afflicted Bakarma (2311301; 2321301) | 1804290 at 80%; 1804300 at 55% | 1804240 or 1804241 (one cast, two IDs) 2.0 s after 1804231 when 44 s have passed since the last, else 1804220 comes. It was never sooner than 54 s after the last, and up to 156 s in hard mode, so its timer only says "soon" until 1804231. Hard mode only: 1804350 2.0 s after 1804234, 1804235 or 1804236, first 7.6 s after the first 1804290, again from 45.5 s after the last |
| Solemn Valkan (2311303; 2321303) | 1804012 at 81%; 1804160 at 50.5% (cast at 50.3% once, and something else at 50.9%) | 1804061 4.5 s after 1804020. From 1804012 he is busy for 34.65 s (the second time, in hard mode, 42.4 s), and the pillars' blast (1804120) comes 34.8 s (42.5 s) after it, unless every pillar is broken: after the first in 11 of 11 in Conquest but 2 of 5 in hard mode, where it has no timer; after the second in the 2 that lasted so long |
| Submerged Emon (2300015) | 1803570 at 75%, 1803610 at 50%, 1803571 at 25%, each 3.95 s after 1803511 | After a stagger he makes one ordinary move before one that is due |
| Deep Sea Pydeon (2300016) | 1804890 to 1804893 (one cast, four IDs) at 80%; 1804880 at 70%; 1804860 at 50%, 4.7 s after 1804821; 1804850 at about 33% | 1804860 again from 60 s after the last, the 1804890 group from 45 s |
| Singing Ellyde (2300017) | 1804660 at 80%, 3.5 s after 1804671; 1804680 at 70% | 1804660 again from 46.5 s after the last |

Every mark but Nayatman's was the first pick in nearly every pull: Nasium's and Durvati's in 138
of 140, Veltiras' in 37 of 40, Bakarma's in 24 of 30.

**How sure.** The Nest's and Cradle's marks were read from some evenings and held on others. The
Temple's rest on three pulls of each boss and were tested on no others; its other stages have
other mob types and weren't recorded, so they have no script. All of it is from one player's
groups.

**Known misses**, left as they are: Nayatman's later 1605390 came 8.9 and 9.5 s after a 1605370
in 2 of 54; Bakarma's 1804231 brought 1804220 once though 61 s had passed (as his first move after a stagger, where it
is no longer counted down from; it held the other time); Nasium left
1606220 out of 1606210 > 1606220 > 1606230 in 5 of 51; Emon followed 1803650 with 1803510 in
place of 1803600 in 1 of 11.

**Not proven, so not in the file:** whether Veltiras' last blast comes, and in hard mode the one after Valkan's first pillars (both above), when Valkan's second 1804012 comes (30% was right in 2 of 6),
Bakarma's second 1804290 and his 1804250, and the order of any boss's ordinary moves.

### What kills at Nasium, Valkan and Pydeon

The three that had no warning, or theirs on the wrong casts: hardly any of their casts takes the
2.5 s the general rule asks for, and what hits comes later or from helper mobs. Seconds run from
the start of the cast named.

**Manager Nasium** (28 pulls, both modes, 92 deaths)

| what kills | deaths | when it hits | what warns of it |
| --- | --- | --- | --- |
| 1606200, blades | 35, in 66 casts | from about 1.7 s on, the last hit mostly 5 to 8 s in (14 at most) | its timer, and it is always warned of |
| 1606160 | 19, in 125 casts | 1.65, 2.65, 3.65 and 4.65 s | a quiet card, hit by hit |
| 1606235, the copies of players | 16 | 1.65 s after 1606230, about 3 players at once | its timer, 6.6 s ahead from 1606210 |
| 1606195, the ground 1606180 leaves | 11 | every second from 1.75 to 11.75 s (the first within 0.1 s of 1.75 in 76 of 79) | a quiet card, up to the first tick |
| 1606120 | 5 | 0.5 s, and it comes every 6 s | nothing: no time to |
| others | 6 | | |

1606160 and 1606180 come several times a minute, often with the blades about, which is why their
cards are quiet (behind every other warning, and silent).

**Solemn Valkan** (17 pulls, 47 deaths)

| what kills | deaths | when it hits | what warns of it |
| --- | --- | --- | --- |
| 1804061, the rift, and the swing with it (1804060) | 17 | 4.5 s after 1804020, and again at 6.05 s (32 of 33) | its timer |
| the blast that ends the pillars (1804120, 1804125) | 7: it leaves players low, and the next hit finishes them | 34.8 s after the first 1804012, 42.5 s after the second | its timer, but not for the first in hard mode |
| ordinary swings | 15 | 0.6 to 2.6 s | nothing: no time to |
| the rest of the pillars' phase | 4 | | the timer for 1804012, at 81% |
| others or unknown | 4 | | |

1804160, the pulse at 50%, hits each second and ended at his next stagger in 12 of 12; it killed
one player. It has a timer and no card, which would stand before everything else for 30 s.

**Deep Sea Pydeon** (3 pulls of one stage, 12 deaths: few)

| what kills | deaths | when it hits | what warns of it |
| --- | --- | --- | --- |
| 1804850, five slams (helpers' 1804851, then 1804852) | 6, in 3 casts | 1.8, 2.8, 3.8, 4.7 and 5.95 s, each again 1.2 s later: the same in 3 of 3 | its timer, always warned of, and a quiet card, slam by slam |
| 1804860 (helpers' 1804861, 1804871) | 3, in 4 casts | 1.9 and 7.9 s, the same in 4 of 4 | the same |
| 1804840, 1804880's stones, 1804891 | 1 each | | 1804880 and 1804891 have timers |

His 1804820 and 1804821, which had the timers because they mark ground, killed nobody.

**Not known:** the shape of any of these, so which way to go: the cards say when it hits and give
no advice. Nor what Nasium's 1606150 at 60% does.

## Seen in captures, still unidentified

| IDs | what would settle it |
| --- | --- |
| Ludra 1803090 / 1803100 | More casts: 4 hit positions in all (three in front of her, one off to a side) |
| Ludra 1803221 to 1803224 (in the Trial) | A Trial recorded with a screen recording beside the capture: they have no damage ID of their own to place |
| The guides' eye attack on Ludra (a large area on a marked player) | Settled 2026-11-28: it is the breath, 1803120 inside the block 1803240 opens, aimed at the eye's player (seen in the fight; above) |
| Ludra 1803230's safe place (inside or outside) | Settled 2026-11-28: outside the red circle, on the outer floor (seen in the fight; above) |
| Ludra 1803260, 1803270 to 1803273, 1803290, 1803350 / 1803370, 1803275 | A full capture of phase 2 (the saved fights have no helper casts, spawns or positions). One night that gets past the Trial a few times |
| Ketu 1801964 against 1801965: which orb is red | Likely settled (1801965 red). One look at the screen in a second Gaze would confirm it |
| Ketu 1801841 against 1801842: which half | Sides of his facing, but which is his left on screen needs one look at a recording |
| Ketu 1801932 against 1801933 | A night where the jump is deliberately not blocked once |
| Ketu 1801820, 1801961 | More casts: the 9 and 16 hit positions show no shape |
| Reactor 1802510, 1802515, 1802530, 1802550 (circle or cross), 1802540's 8 s effect, what brings the Auxiliary Reactors | More kills: one kill gives 1 to 11 hit positions a cast. The effect's icon in a screen recording |
| Rahu, everything | A recorded night in Group 1 |
| Ludra's last stages: the colours (1803400 to 1803407), 1803410 and 1803030, when the second Trial's blow lands | One look at the screen beside a recording; more pulls that get there |
| Ludra 1806496 | Seen in hard mode only: what it does |

## In the game data for these bosses, never seen in a capture

| IDs | name in our data | note |
| --- | --- | --- |
| 1801890 | Attack | Ketu's range; never cast |
| 1801973 | Eruption of Power | A second ID of Ketu's Eruption; only 1801970 is ever cast |
| 1802680, 1802720, 1802900, 1802980, 1802981 | Refracting Spear, Soul Strike, Wheel of Torment, Feeding Time (twice) | Rahu: no capture |
| 1803020 | Condensed Forcefield | Ludra, later phases |
| 1803570, 1803571 | Screaming Storm | Ludra, later phases; Submerged Emon (2300015) casts both (above) |
| 1803615 | Judgement of the Distorted Soul | Ludra, later phases |
| 1802000 to 1802160 (21 IDs) | Attack; 1802153 Blue Light of Destruction | Not this raid's: Ferocious Horn Nuakum's (2320910). The app's record has him casting 27 IDs in this range in one fight (2026-11-21; the capture `glass-cannon-test-20261120d\captures\20261121-000908` has it), three of them long: 1802131 (5.5 s, four times), 1802141 (5 s) and 1802154 (3 s). Ketu's mark borrows two of his effects: 18021302 and 18020008 on players, whose IDs point at his 1802130 and 1802000. What each of his casts does is not worked out |
| 1802220, 1802270 | Nebular Collapse, Supernova Explosion | Not this raid's: Multiverse Veltiras' (2311302; above) |
| 1802430 to 1802504 (18 IDs) | Rapid Slice, Sword Aura Blast, Smite Ground, Chain Blade Rampage, Greatsword Plunge, Whirling Rush, Backstep Slice, Shatter Ground | Another boss, not this raid's (the Reactor's casts are 1802510 to 1802580 and none of them is in our data) |

The other way round: 93 IDs between 1801800 and 1803999 were seen in captures and have
**no entry at all** in `skills.json` or `boss-skills.json` (every Reactor cast, every Ludra
cast but three, and 21 of Ketu's). Whether the game's own text has "Attack" for them was not
re-checked here.

## Other bosses in the captures

Short, because the test captures only brush them: two field bosses that never went below
85%, and three kills of a few seconds. Names are from the game data.

| boss | cast | name | cast time | what the capture shows |
| --- | --- | --- | --- | --- |
| Deceiver Trid (2400274), 6 fights | 1502770 | (none) | none | Basic attack, every 2 to 4 s |
| | 1502780 | (none) | 1.83 s | Every ~18 s |
| | 1502790 | Magic Bullet | 1.67 s | Every ~18 s |
| | 1502800 | Rooting Spell | 1.33 s | 7 casts |
| | 1502810 | Rapid Magic Bullet | 2 s | Four marked spots landing 0.75 to 1.05 s later; every ~15 s |
| | 1910170 | (none) | none | On itself every 15 s; unknown |
| Blood Warrior Lannar (2400223), 8 fights | 1218010 | Call Ally | none | Once, at the pull |
| | 1502300 | (none) | none | Basic attack, every 2 s |
| | 1502320 | Axe Throw | none | Every ~19 s |
| | 1502330 | (none) | 0.5 s | Hits for nothing; every ~10 s |
| | 1502340 | Overhead Slam | 0.67 s | Every ~19 s |
| | 1502350 | (none) | 1.5 s | Every ~33 s |
| | 1910255 | Spectral Blade | none | Every 10 s: three phantoms (2920317), each casting 1910256 Spectral Blade for 1.5 s (620 a hit, half avoided) |
| Predator Garsan (2400212) | 1235340; 1235380, 1235390, 1235400; 1910255 | (none); Spectral Blade | none; 0.7 to 0.8 s | Too short to say more |
| Grandios (2345107), a 15 s kill | 1600410; 1600440 with 1600441; 1600490 | Attack; Expansion; Absorb | none; 3.5 s; 2 s | One cast each |
| Oathbreaker Gartua (2920323) | 1600445, then 1600446 and 1600447 25 times each | Expansion | 0.5 s | One fight of seconds |

The app's own record (`boss-casts.json`) has the casts of 28 more boss types from earlier
weeks (Vakron Sky Island's, the Fire Temple's and Arkanis's among them), but no capture of
those is left on disk, so nothing beyond their cast times can be said here.

## What the meter gets wrong or leaves unnamed today (proposals only)

1. **Helper mobs' casts never reach the boss cast log.** A cast is logged only when its
   caster's mob type is a boss, and the helpers are not. So the meter never shows the
   Trial's 16 s wipe timer (1803011), the arena-wide attack's 4.2 s (1803236), the five
   4.5 s casts of Eruption of Power (1801971, Ketu's top killer), the colour orbs' 1.5 s
   (1801964, 1801965) or the laser line's 1 s (1801951). Proposal: a table of helper mob
   types per boss (the lists under "How the IDs are built"), so their casts count as the
   boss's. (Since 2027-01-01 a card counts to the laser line in Ludra's fight without that,
   from her own 1803390.)
2. **1000009, 1001450 and 9746 are logged as boss casts.** They mean "staggered" and "up
   again". Proposal: name them so, never warn or time them, and consider a "boss is down"
   card (5 s on Ketu; about 20 s on Ludra after the Trial).
3. **Labels in `boss-mechanics.json` that the capture now contradicts or sharpens:**

   | ID | label today | the capture says |
   | --- | --- | --- |
   | 1801840, 1801843 | weapon smash | The two wind-up hits of the scythe spin; the half-arena hits are 1801841 and 1801842 |
   | 1801950 | strike | A row of 14 blasts (laser line); the strike is 1801952 |
   | 1803120 | strike | The double hit (2.33 s, two impacts) over the half in front of her |
   | 1803130 | area blast | Two expanding rings (likely) |
   | 1803160 | heavy area blast | Sweeping breath in three bands |
   | 1803200 | raid-wide blast | Orb set: four blue and the red |
   | 1803210 | area blast | Orb set (two or three blue) and a blast around her (18 m) |
   | 1803250 | area pulses | A lightning strike on every player, three hits each, shared by those standing together |
   | 1803260 | marked ground | Right, but it is a phase 2 cast: five spots, 2 s |
   | 1803080, 1803110, 1803220, 1803225, 1803230 | tail swipe, heavy strike, marked ground (twice), raid-wide pulses | Agree |

   Done on 2026-11-20 ("label today" above is the label before): 1801840 and 1801843
   "strike, side hit next"; 1801841 and 1801842 "side hit" (new); 1801950 "line of beams";
   1801952 "strike" (new); 1803120 "frontal double hit"; 1803130 "two rings"; 1803160
   "sweeping blasts"; 1803200 "orbs: 4 blue + red"; 1803210 "orbs + blast around her";
   1803250 "lightning on every player". 1803260 and the five that agree are unchanged. The
   mechanic card `ludra.ketu.smash` still says "weapon smash" (item 5). Since 2027-01-01
   1803200 is "orbs: blue + red": hard mode has 6 and 2.

4. **Unnamed casts worth a label** (1803240 has one since 2026-11-28, 1803390 since
   2027-01-01)**:** 1803050 (cleave on the tank), 1803140 and 1803150
   (cleave and follow-up, blasts under two players), 1803170 (seven fields), 1803240
   (tornadoes from the centre), 1803390 (Zikel sequence), 1803280 (rings), 1803310 (blasts
   under players), 1801850 (the jump), 1801940 (falling orbs), 1801830 (scythes), 1801961
   (blast and colour orbs), 1801860, 1801870, and the Reactor's nine.
5. **Mechanic cards:**
   - `ludra.ketu.gaze` lists 1801966, which is the damage tick at the *end* of the Gaze
     (7 a Gaze), so the card comes up again as the Gaze finishes. The 20 s casts are 1801969
     and 1801962; the lead-in starts about 12 s earlier with 1801980. Done on 2027-01-01: the
     card opens on those two only and lasts through the pulses (at +22 to +28 s, 4 of 4).
   - `ludra.ketu.mark` (effect 18021302) says the blast lands 4.3 s on. From the mark it is
     2.2 to 2.3 s; 4.3 s is from 1801850 going off. Triggering on 1801850's cast would give
     6.3 s of notice.
   - `ludra.ketu.eruption` says "stagger them". Nothing in the capture shows a stagger
     there: the stones have 2 HP, the immunity is 3.5 s, and the damage is five 4.5 s casts.
   - `ludra.ketu.smash` says "dodge the dash, jump as it lands". The capture fits U4N's
     description better: two hits on opposite halves.
   - `ludra.ludra.trial` runs until 1803000, about 16 s after the Trial is already survived
     (1803440). The lethal blow lands about 20.7 s after the cast starts: a countdown is
     possible.
6. **Deaths paired to casts by rounding the ID down to a ten** works for most (1803155,
   1803165, 1803215, 1803235, 1801971, 1801951), but not for 1803185 (its cast is 1803170
   with 1803450), 1801964 and 1801965 (1801967 and 1801968), or the orbs that land after
   1803210 (they are 1803203, which rounds to 1803200).
7. **Warnings by deaths.** On 20 Nov the killers were, for Ludra: 1803250 (16), the Trial's
   blow 1803011 (15), 1803110 (13), 1803155 from 1803150 (13), 1803215 from 1803210 (12), the
   red orb 1803204 (12), 1803120 (11); for Ketu: 1801971 (20), 1801951 (12), 1801964 (10),
   1801881 (8), 1801841 (8). `warn_casts` had 1803200, 1803210, 1803160, 1803230 and 1803250
   for Ludra, and 1801870, which killed one player. Done on 2027-01-01: 1803110, 1803120 and
   1803380 are in it too; 1803140 is not. A mechanic's card goes before a cast's warning, so
   on the night of 2027-01-01, played back through the meter, 1803110's would have been in
   front for 1 of 23 casts (the other 22 came in the first Trial, under its card), 1803120's
   for 29 of 106 (the rest under the 37 s script's) and 1803380's for all 7 in a fight the
   meter had running.
   Showing the heavy strike in the Trial would take steps on that card: open.
8. **Phase 1 of Ludra is a fixed script**, so the boss timers could show what comes next
   from the pull, not only what has been cast before (the schedule is above the phase 1
   table).

## How this was done

`packet-lab export` on every session, then Python scripts over the JSON lines that read the
same message layouts as `meter-core` (`0x3802`, `0x3809`, `0x380c`, `0x3848`, `0x3804`,
`0x3805`, `0x3641`, `0x3642`, `0x8d00`, `0x8d04`, `0x8d21`, `0x382a`, `0xe005`): attempts
split by the boss's combat state, each cast joined to the hits, effects and spawns that
follow it, and helper mobs placed by their spawn positions against the boss's. Shapes: positions tracked as
`meter-core/src/positions.rs` does (keyframes and steps, and each hit notice `0x3803`'s
place of its target), then each hit player's place taken against the boss's place and the
facing in its cast message, beside the players who were not hit. This can mislead: a strike
on each player looks like a circle round the boss when the melee group stands there (it
did for 1803250). The check is hits per player: one area gives everyone the same count,
strikes on players give multiples by how many stand together. Of the attacks placed here,
only 1803250 shows that pattern; 1803130's 3 or 6 are its two waves. The scripts
and exports are scratch files and are not in the repository. No player names or character
IDs were kept.

Guides read: MMOPIXEL, "Aion 2 Global Ludra Mechanics Guide" (10 Nov 2026, the saved page);
[Mobalytics, Ludra boss guide](https://mobalytics.gg/gamebase/guides/aion-2-ludra-boss);
[U4N, Ketu raid guide](https://www.u4n.com/news/aion-2-ketu-raid-guide-master-every-boss-mechanic.html);
[U4N, Rahu boss guide](https://www.u4n.com/news/aion-2-rahu-boss-guide-master-the-ludra-raid.html);
[ExpCarry, Abyssal Forge: Ludra boss guide](https://expcarry.com/aion-2-ludra-boss-guide).
Their wording is not copied; only the mechanics' names and what to do.
