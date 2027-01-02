# Aion 2 protocol notes

Worked out from our own captures (test sessions of 2026-10-18), not from any other meter.
Every opcode seen so far, with what's known and what isn't: [opcodes.md](opcodes.md).

Confidence levels: **confirmed** = holds for every message in every capture so far;
**likely** = consistent but with few samples; **guess** = a hypothesis to test.

## Connection

- One TCP connection to the game server (port 13328 in our captures; the IP changes
  between logins). Other connections from `AION2.exe` are TLS on port 443 and can be
  ignored. `packet-lab` picks the game connection automatically by which stream frames
  cleanly.
- **Server → client is not encrypted** (confirmed). It's framed and partly
  LZ4-compressed, nothing more.
- **Client → server uses the same framing, but the bodies look encrypted** (likely).
  A meter doesn't need this direction.

## Framing (confirmed)

```text
message = varint L, then (L - 4) more bytes
        → the whole message, including the varint, is n + L - 4 bytes (n = varint size)
body    = u16 opcode (little-endian), payload
```

Varints are unsigned LEB128. Across 7 sessions (about 2.3 MB, 70k messages) every received
stream splits into messages with no leftover bytes.

**Joining part-way.** A capture that starts after the connection did, or drops a packet,
has to find a message boundary again. Most packets begin on one, so the framer tries
each packet's start until a message completes. Two things can go wrong, and both are
handled (`protocol.rs`, `game.rs`):

- Bytes from the middle of a message can read as a length of up to 1 MB, and waiting for
  that much stalls the stream. Of the 1.5 million messages in our recordings the longest
  is 20,369 bytes, so for the first 64 messages after a resync a length over 64 KB is
  taken for a wrong start.
- A connection is only trusted as the game's after 50 messages frame cleanly (the game
  process also holds TLS connections). Losing framing before that used to rule the
  connection out for good; now it starts again and needs 100 clean messages. Joining our
  recordings at about 1,200 different packets, every one recovers: within half a second
  for most, up to half a minute in a Force raid's traffic, where long runs of packets
  begin inside a message.

## Bundles: opcode `0xffff` (confirmed)

```text
payload = u32 decompressed size (LE), LZ4 block
```

The decompressed block is more messages in the same framing. Damage events are often
inside bundles, so always unpack them.

## Damage / effect event: opcode `0x3804`

One event per hit or effect tick, for **every entity you can see** (other players, mobs),
not just you.

```text
varint  target            entity ID (confirmed)
u16     flags             bitmask, see below (confirmed)
varint  attacker          entity ID (confirmed)
u32     skill             e.g. 18010340 (confirmed; same skill → same ID)
u8      cast_id           the attacker's cast; shared by all its hits (confirmed)
[0x01]  u32               (Questlog: parts ID; never set in 531,199 hits)
u8      result            hit type: 2 normal, 3 critical (confirmed); 1 evaded, 6 resisted
                          (a crowd-control effect: confirmed 2026-12-19), 4/5/7/8 immune,
                          9 reflected, 0 no effect (Questlog's names)
[0x02]  u8 special        0x02 parried, 0x04 perfect, 0x08 double strike (confirmed);
                          0x01 shield block on hits players take; others unknown
        varint            HP restored by blocking (0 but when it happens)
        u8 position       0 side, 1 back, 2 front (confirmed)
u32     unknown_a         (Questlog: effect ID)
u32     hit               1, 2, 3… within a multi-hit cast; some skills start at 2
varint  unknown_b         constant per attacker for a while (Questlog: attack speed)
[0x04]  varint damage     (confirmed against 10 noted in-game numbers)
[0x08]  u32               MP damage
[0x10, without 0x02] 1 byte
[0x20]  varint n, n × varint parts   a multi-hit's pieces when n ≥ 2 (confirmed)
[0x40]  varint n, n × u32 shields (barriers) it hit
[0x80]  u8
[0x100] varint n, n × u32 effects
u16     hit echo          same as `hit` (likely)
[0x200] varint            HP the attacker drained
[0x400] varint            HP the attacker recovered (confirmed: heals its attacker)
[0x800] u32, [0x1000] u8, [0x2000] u32
```

The fields from `0x08` on follow Questlog's SkillEffect: with them all but 308 of 197,103
hits in the 2026-10-23/24 captures read to the last byte (before: 1,205 partly read). HP
drained and recovered are healing for the attacker, as Questlog counts them: 6,635 hits
recovered 3.7M HP (Gladiator skills mostly). A hit with no damage and an evade, resist or
immune result is a miss (accuracy in the analysis window). The damage value doesn't
depend on the later fields: its position depends only on bits `0x01`, `0x02` and `0x04`.

- **No damage field** (bit `0x04` clear): buffs, ticks and effects, often with
  `target == attacker`.
- **Damage you take** shows up with `target` = your entity ID.
- **The `0x02` block is optional**: hits from the side with no perfect or double strike
  leave it out (and so have no `0x02` flag).

### Hit outcomes (confirmed 2026-10-20)

Worked out on the training dummy, one variable at a time, from our own captures:

| test (capture) | what changed | what moved |
|---|---|---|
| Onslaught ×10 in front (`20261020-184342`) | — | position byte 2 on every hit |
| Onslaught ×10 from behind (`…184550`) | position | position byte 1 on all 29 hits |
| Onslaught ×10 from the side (`…184817`) | position | position 0; block usually absent |
| any | — | `result` 3 ⇒ a crit (×1.3 to ×2.4, by player: see below); `special` 0x08 ⇒ 2× |

**How much a crit adds** (re-measured 2026-12-19, every fight of our recordings saved by
`packet-lab meter --fights`: 182 fights, from the analysis's hits). Against the average
plain hit of the same player, skill and hit count (`n`), a crit did a median ×1.88, a
perfect ×1.08 (the top of the damage roll), a double strike ×2.01, crit and double ×3.79,
crit and perfect ×2.06. So the outcomes multiply, and a double is ×2 on whatever the hit
was. The crit multiplier is the player's, not the game's: a player's median in a fight
ran from ×1.26 to ×2.44 (265 players' fights with enough hits; public stat guides put it
at 1.5 + the player's crit damage boost − the target's crit damage resistance, not
checked). In the raw hits of `20261023-221120`, one Chanter's held at ×1.94 to ×2.01 over
four targets while the crit rate ran from 34% to 65%: the rate depends on the target, the
multiplier barely. Hits close together crit together more often than separate rolls
would: split each player's direct hits in a fight (100 or more, 256 player-fights) in half
by time, and the second half's crit rate fell outside the first half's 95% Wilson range
39% of the time, where 17% is what separate rolls give; counting a cast's hits as one
sample, 35%; counting each 5 seconds of the fight as one, 18%. So the [crits] tab's range
is worked out on 5-second spans. A few skills land only 1 damage when they don't crit and thousands
when they do (Dark Crush `18100350`, Bittercold Wind `15280242`): hits of 1 damage don't
tell what a crit adds. Small hits barely do: the smaller a player's plain hits of a skill,
the bigger their crits look next to them (a median ×1.85 where the plain hits average
1,200 or more, ×2.0 at 200 to 300, ×2.6 at 100 to 150, ×4.5 under 50; 2,787 groups of 3
or more of each). Theostone procs show it best: `3000021` (plain hits about 800) and
`3000022` (about 300) crit at about ×2, while `3000020`, `3000023` and `3000024`, whose
plain hits average 7 to 260, run from ×0.8 to ×17 by player and fight. A crit
there isn't the crit multiplier at work, so the [crits] tab measures none on plain hits
averaging under 200. DoT ticks (`0x3805`) have no `result` and never crit. No skill turned
out crit-proof: each of the 11 skills that went a whole fight of 30 or more direct hits
without a crit (Clerics' skills, `17…`, all but one) crit in other fights. The `special`
bit `0x80`, seen on other players' hits (in the raw hits of the Season 2 party recording
`20261217-221754`), changes nothing (×0.998 plain, ×1.954 crit against ×1.931 without;
meaning unknown). The analysis window's [crits] tab works these out per fight.

`cast_id` groups hits: each Onslaught cast's two hits share one, each Resonance Crush
cast's five hits share one, and every cast seen in hits has a matching cast message
(`0x3802`, below) with the same caster, skill and ID (153 of 153 in the reference fight).
It counts up and wraps at 255. Count casts with it, not with `hit`: some skills' hits
never have `hit = 1`.

Then a normal 90-second rotation (`…190034`) recorded alongside another meter's
per-skill table for the same fight, used only as an answer key. Our numbers match it
exactly, in total and for every skill:

| | that meter | ours |
|---|---|---|
| damage / casts | 2.34M / 154 | 2,342,182 / 154 |
| crit / back / front | 46.0% / 37.7% / 25.7% | 46.0% / 37.7% / 25.7% |
| perfect / double | 19.2% / 4.9% | 19.2% (`0x04`) / 4.9% (`0x08`) |
| hits / multi-hit | 606 hits; Multi% per skill | 265 events, 606 counting parts; hits with ≥ 2 parts match its Multi% for all 10 skills |
| min / max per skill | e.g. 13.4K / 54.2K | 13,374 / 54,196 |

`special` 0x80 is common on hits players take and isn't identified yet.

### Parries, resisted crowd control and staggers (confirmed 2026-12-19)

From every recording to 2026-12-19 (119 game connections), counted with our own scripts
and `packet-lab holdup`:

- **`special` 0x02 is a parry.** Of 126,353 player hits with damage on bosses, 805 carry it:
  259 from the side, 546 from the front, **none from behind** (of 62,519 back hits); none
  of 96,266 on training dummies. A parried hit still lands, for about half: a median 0.45
  of the same player's same skill and result (416 hits; 0.31 to 0.55 for the middle 80%).
  It can be a crit. It sits beside 0x04, 0x08 and the unknown 0x80. Bosses hardly parry
  while staggered: on 2026-12-17's three bosses, 1 of 1,454 hits from the front or side
  inside a stagger against 156 of 7,159 outside. Hits players take carry 0x02 too (the
  player parried: 1,029, nearly all from the front) and 0x01, a shield block (426, never
  with 0x02). The effects "Parry Status" (1000) and "Shield Block Status" (1001) never
  show in a hit's effect list.
- **Parries depend on the player, not just the boss.** On 2026-12-17's hard Vakron one
  player had 74 of 207 hits from the front or side parried and another none of 437; magic
  classes are parried too. By the guides it is the player's Accuracy against the boss's
  Block, and no message we've decoded carries either, so the analysis window shows it per
  player and never as a figure for the boss.
- **`result` 6 with no damage is a crowd-control effect resisted**, not a missed hit. All
  1,308 on bosses carry an effect list (flag 0x100) whose effects are crowd control:
  Immobilized 100000201, Stun 100000301 and 100000311, Knock Back 100000411, Knockdown
  100000321, Blind 100000701, Seal 100000801, Root 152800031 and others, IDs never seen on
  an effect that landed. 1,245 of the 1,308 share their cast with a hit that landed.
  Dummies resist them too: 234 beside 42,288 hits in 2026-12-17's dummy fights. The accuracy column
  counts them as misses (as Questlog does), so a skill with a stun can read about 53%
  accurate with every hit landed (Divine Punishment: 554 resisted beside 632 hits); the
  [boss] tab counts them apart.
- **Evasion (`result` 1) never happened on a boss**: none of 184,016 player events there,
  32 in all.
- **A staggered boss is crit by nearly every hit**: 16,650 of 16,841 between `0xe005` state 3
  and its next `0xe005` with another state, against 32.3% outside. On 2026-12-17 the 11
  staggers lasted 5.0 to 5.2 s, each ended by a message (Ludra's last 10: see
  [Bosses' casts](#bosses-casts-checked-2027-01-02)). A hit in the same millisecond as
  the break or the gauge's return can't be placed on either side (those crit 28 of 52
  times on 2026-12-17, 52 of 101 in a Fire Temple run), so the [boss] tab leaves it out.
- **Some specialties make a skill crit on every hit**, but which can't be read from the
  skill data: in October Overhead Slam with its "Critical Hit on hit" specialty (11170450)
  crit on all 1,544 hits outside staggers, on 2026-12-17 on 49% of 722. Nor can it be read
  from one fight: a skill used a few times in it may not show it. The meter keeps each
  player's hits of each skill on bosses outside staggers since it started; a skill whose
  first 30 or more hits by one player (or by everyone together) all crit is left out of
  the [boss] tab's crit rates, for each player whose hits of it all crit too. Hits on
  other mobs don't count: one player's skill that crit on all 115 hits on bosses crit on
  72 of 85 on other mobs in the same recording.
- **The `0x02` block is left out exactly when it would be all zero**: in the 2026-10-23
  and 2026-12-17 sessions, of 48,150 player hits on bosses that carry it none has
  `special` 0 with position 0 (side); the 5,875 without it are side hits with nothing
  special, so a hit without it was not parried.

## Casts: opcode `0x3802` (confirmed)

```text
varint  caster
u8      flags             bits add fields after the target
u32     skill             mob skills are 6–7 digits, player skills 8
u8      cast_id           same as the cast's hits in 0x3804
u8      ?
varint  target
…
```

Sent for every cast in view, players' and mobs'.

**Only your own casts say their cooldown and charges now.** Up to the afternoon of 2026-12-30
every caster's did; since that evening another player's comes with cooldown 0 and without
flags 4 and 8, and is the same otherwise. Checked 2027-01-01 on one party recorded by two of
its players: of 299 casts in both recordings, 28 say a cooldown or charges to their caster and
none of those does to the other. Out of view no cast comes, as before.

So the party cooldowns count another player's **press** (an ID ending in 0, or a charged skill
let go; see [skill intervals](#presses-and-your-cooldowns-skill-intervals-checked-2026-12-18)),
and the game's data says how long it is. Replayed with the others' cooldowns taken out, all our
recordings gave all 2,400 of the party's uses of the skills the widget shows (797 without the
rule), none twice, and one more, a Shield of Protection whose cast had said none.

**How many uses, by the skill's ID** (checked 2027-01-01). Another player's cast doesn't say how
many uses are left, but its skill ID still names the specialties chosen, as anyone's does. A
skill's ID names every one (Recuperation 18120140 has the first and the fourth), a stigma's only
the highest, and those before it are on too: Focused Defense 18140020 has "+1 consecutive use",
its first. Of the skills the party cooldowns can show, seven can have more than one use:

| skill | uses |
| --- | --- |
| Focused Block 1111, Evasion Stance 1308, Focused Defense 1814 | 2 with any specialty |
| Shield of Protection 1211, a Brawler's Focused Block 1935 | 2 with any, 3 with the fourth (0040) |
| Recuperation 1812 | 2 with the first |
| Radiant Recovery 1712 | 2 with the second (its text, "+20% Skill Speed", doesn't say so) |

In 3,042 casts that said their uses or their cooldown (396 players and skills) no ID was wrong.
Uses come back one at a time, on one clock: the first use starts it, those after it leave it
alone, and when it ends with more still out it starts over at that moment. Where the next cast
could tell this from each use having a clock of its own, this gave the right number 752 times of
756 (the other 449); from all coming back together, 671 of 681. The effect such a skill puts on
its caster often has no specialty in its ID (181400001 beside 18140010, 18140020 and 18140030),
so a plain one says nothing of how many there are. A "-30s cooldown" specialty is in the ID too:
none of 3,369 Season 2 casts was longer than the game data's cooldown less those.

**How long another player's cooldown is** (checked 2027-01-01 on Season 2's recordings up to then,
on everyone whose casts still said theirs, and on your own since): the game data's first level,
less the "-Ns cooldown" specialties in the ID, and of what that leaves

- **the player's own part**, the same for every skill of theirs: 0 to 20.3 % over 172 players,
  10.8 % in the middle. It didn't change while anyone was in view (half of them for 3 minutes or
  less), nor for nine others through the raid of 2027-01-01; but of four players seen on two
  connections within an hour two had changed, 7.3 to 10.3 % and 3.7 to 0.7 %;
- **Power of the Storm's**, if it's on them as they cast: 20 % for the Chanter whose own it is
  (effect 1825xxx01), 10 % for anyone it's given to (1825xxx11). Another Chanter's over it is the
  same application with the other's effect ID, source and end, told by `0x382b`. A cast of
  Power of the Storm comes before its own effect, so it has none off for that.

Both are of the same whole and add up: 120 s × (1 - 0.128 - 0.2) is your Guardian Blessing's 80.6 s.
Of 4,821 casts of 44 skills 4,815 are that, to 0.6 %. A skill with one use keeps the cooldown it was
pressed with, whatever the storm does then: of 188 pairs of casts with one come in between, none was
nearer than the first said, and 50 came in the second after. A skill with several uses has the
running clock moved as it comes and goes, with the same part of it left (`0x3822`: 9.4 s turns into
7.3, and 6.5 into 8.4).

Nobody else's own part is told, but a press shows the most the cooldown can have been. The party
cooldowns take, of the skills shown to be steady (`STEADY` in `cooldowns.rs`), the most that two
different ones of a player's show, by their presses of the last half hour. From 8 % up, which a
Power of the Storm nobody saw could be behind, the two have to have been first pressed 20 s apart or
more (as long as one lasts): in a crowd some storms don't reach you, and all that's pressed under
one is as much shorter. With every caster's cooldowns taken
out of the recordings, that never took one of 170 players for more than 0.5 % shorter than their
casts said.

Some hits take time off a running cooldown of their caster's, and what does is a cast of its own:

| cast | takes off |
| --- | --- |
| 11400047, a critical hit in Lunge Stance | 1 s, Lunge Stance |
| 14310047, one in Vaizel's Authority | 1 s, Vaizel's Authority |
| 12010047, 12020047, 12030047, 12440457: Vicious, Decisive, Desperate Strike, Threatening Blow | 1 s, Warding Strike |
| 15050057, Blaze with its fifth specialty | 3 s, Wish of Concentration |
| 16750002, Spirit Revitalization | 1 s, Summon: Ancient Spirit (12 pairs only) |
| Wish of Concentration with its fifth specialty in the ID | 10 s, itself, Cold Storm, Fire Wall, Element Enhancement, Steel Barrier, Glacial Smite, Arctic Armor |

Taken off, none of the pairs of casts that said their cooldown is early any more, where half to
three quarters were. (Season 1 differed: Lunge Stance's second came off every skill, and Warding
Strike lost 2 s.)

16240047, Jointstrike: Destructive Attack landing with its fourth specialty (once a press), has
Jointstrike: Curse and Corrode ready at once: of 66 times one was still cooling then, 57 were
pressed again before its time was up. Doom Shield's third specialty resets it as an enemy falls,
which nothing says for others: it isn't among the steady ones, and its row can run on.

Each block also takes 0.1 s off Focused Block, Shield of Protection, Evasion Stance and Focused Defense
(the patch notes of 2026-12-16; yours shows it in `0x3822`), which isn't counted for others.

`0x3822` says it outright, for your own skills alone: u8 flags, u32 skill, [flag 1: u8 uses
there], [flag 2: varint ms until the next]; what's left out is 0. It comes as a use is back (1,041
times, always one more; of the 1,037 whose clock had been told, 1,006 within 50 ms of its end) and as the time changes
(Power of the Storm going on or off).

`0x9321` still says one cooldown: Summon Resurrection's. It is a u8 1, varint caster, u32 skill, varint
ms left. All 43 in our recordings name that skill: 41 within 2.06 s of its cast (what's left is
the cast's cooldown less the time since, to 0.07 s, in the 39 whose cast said one), and 2 with no
cast in view.

## Fall damage: opcode `0x3817` (confirmed)

```text
varint  entity           who fell
varint  amount
```

No hit (`0x3804`) comes with a fall, only the HP update. All 16 in our recordings (to
2026-12-18) are two varints exactly. For 10 of them the faller's HP is known before and
after: it fell by exactly the amount in 6, by the amount less one tick of regeneration in
1 (2,520 against 2,312), and a heal or another hit landed with the other 3. The meter
shows yours in the combat text's damage taken, named "Fall".

## Damage and heals over time: opcode `0x3805` (confirmed)

```text
varint  target
u8      flags            0x02 amount present; 0x01 heal (see below)
varint  attacker
varint  instance         the effect's instance ID (as in 0x382a/0x382c)
u32     unknown
[0x01]  varint left      what's left of the effect: healing or shield still to come
[0x02]  varint amount    this tick's damage, or healing when 0x01 is set
u32     skill            (absent on some self-effects with flags 0)
[0x40]  u32 reflect skill  a reflect's: the skill that reflected (see "Reflected damage")
```

**Heals**: Recuperation (an 8 s heal over time) ticked every ~2 s with flags `0x09` (first
tick, no amount) then `0x0b`, with 976, 651, 326, 1 left and 325 healed each time; the ticks
carry the buff's instance ID. (Until 2026-12-31 what's left was taken for the amount: in
38,677 ticks alone before an HP update the HP moved by the second number, in 1 by the first.)
Command: Proxy and Comrade in Arms, which redirect damage, tick with these flags too: what's
left counts down from 2^31 - 1 and HP *falls* by the amount. The meter reads those as none.
Damage ticks use `0x0a`/`0x08`; those two skills apart, flag `0x01` only appears on heals, so
the meter doesn't count those ticks as damage.

**The `u32` after the instance** is the effect and its level: 10 digits for a player's
effect, whose first digits are its skill's family (`1209002011` with skill `12090230`),
9 for a mob's (a 7-digit effect, `160466011` = effect 1604660, level 11). A damage tick
can name a player and their skill yet carry a mob's effect: Vakron's Thamon (2320811,
hard; 2300811, normal) heals from player hits while he glows red or purple, and each
heal comes as a `0x0a` "damage" tick of four times the hit, naming that hit's player and
skill, on him. His HP *rises* by it: across his fight on 2026-12-17, every HP change is
exactly minus the hits plus these ticks (4.1M of 29.4M; 1.6M in October's normal mode).
The meter drops a tick of a player's skill with a 9-digit effect; in two expeditions
every other such tick carried a 10-digit effect of its own skill's family.

The `attacker` of a heal tick is the entity the effect sits on, not always the healer.
Chanter skill `18730002` is a debuff on the mob that heals whoever hits it: its ticks
name the training dummy (37109) as attacker and the player as target. The meter credits a
heal to the `source` of the effect instance the tick carries (from `0x382a`), which in
`…185504` gives `18730002` to the Chanter (8355) who applied it. Heals on other players
are in our captures too (Elementalist `16190040`, Cleric `17090xxx` "Light of
Regeneration").

**Heals a player casts on themselves** come as a `0x3804` "hit" with `target ==
attacker` and an amount (flags `0x0004`), e.g. Cleric Healing Light `17100010`. In test D
the Cleric Testpal (15585) sat at 16,381 HP; a mob hit her for 745 (→ 15,636), then
Healing Light "for 1047" put her back to exactly 16,381 in the same millisecond: the
amount is the heal before the max-HP cap. Shields look the same (Sorcerer Steel Barrier
`15160007`, one event of exactly 30,000) but never raise HP. Across our captures, 13
self-targeted skills raised HP at least once (Healing Light, Radiant Recovery, Radiant
Benediction, Blood Absorption, Protection Armor…); the meter counts a self-heal only
when the player's next `0x8d00` (within 50 ms) shows a rise, and counts the rise.
`1010000` "Restore HP" is natural regeneration and isn't counted; mobs and summoned
spirits use `1699xxxx` creature skills on themselves. `packet-lab damage --self-target`
lists these events.

**Amounts are signed.** Under something that cuts healing, a heal can come below zero: -32,
-1,313 and others in open-world fights on 2026-12-31 (39 on someone else, 180 on oneself),
and natural regeneration's -42 in `20261023-221120`. Those on someone else were healing
skills', or a spirit's echo on its owner. A negative `0x3804` moves no HP: of 74 HP updates
after one, 48 are exactly the other hits' sum and none is that and the negative one as
damage. The meter reads such an amount as none.

**Heals cast on other players** come the same way, with the ally as `target`: in a
600055 run (2026-10-24), 1,016 of 1,850 player skills on other players were followed by
that player's HP rising by the amount (less when nearly full; 893 within 50 ms), e.g. a
Cleric's `17800001`. The meter counts them like self-heals, and never counts a player's
skill on another player as damage (player fights are the PvP tracker's).

**Damage taken**: mob hits on players are ordinary `0x3804` damage events with a player
as `target` (flags `0x0006`); test D has 71 of them across 6 players.

997 of 998 messages in our captures parse to the last byte. NOIA2's code reads the skill
before the damage; in the current client the damage comes first. These ticks used to be
missing from our totals.

### Verified against in-game numbers

| Test | Noted in game | Found |
|---|---|---|
| B (dummy, skill 18010340) | 3034, 2674, 1932, 2886, 3084 | all exact |
| C (dummy, skill 18040350) | 11096, 10380, 10336 | 11096, 10380 exact; 10338 (likely misread) |
| D (mobs hitting you) | 435, 490, 386, 286 | 435, 490, 386 exact; **286 not found** |

### Reflected damage (confirmed 2026-12-19)

A hit that bounces back on whoever landed it comes as two messages at the same moment,
from the reflector to the one whose hit bounced: a `0x3805` tick with flags `0x4a` (the
amount before shields; `skill` is the bounced hit's own skill, then a `u32` the reflecting
skill; the `u32` after the instance is the reflect's effect and level, `122705011` or
`1141004012`), then a `0x3804` hit with skill 0, cast 0 and result 9 (the damage after
shields; `unknown_a` is the bounced hit's). Flag `0x40` was on 50 of 128,970 ticks to
2026-12-18, each one of these, and every result-9 hit (50 of 865,374, all the hits with
skill 0) had its tick, always first.

The hit is the damage: the victim's HP falls once per pair, by the hit's amount (an
Elementalist's spirit 25,824 → 24,824 with a tick and a hit of 1,000 each; a player
15,955 → 15,756 with a tick of 1,000, a shield taking 801 and a hit of 199). The original
hit still lands in full on the reflector. Seen two ways: an Ancient Water Spirit (2345104)
casting Damage Reflection (`1227050`, effect `12270501`) on itself and reflecting players'
and spirits' hits (at most half of a hit, and at most 1,000; October 24, open world); and a Gladiator's
Wave Armor (`11410040`) reflecting a Melee Training Scarecrow's hits of 1 (December 17 and
18).

The meter counts the hit under the tick's reflecting skill and never the tick (counted
both, a spirit's Basic Attack bounced twice in damage taken, and the scarecrow's hit
showed as the Gladiator's damage under the scarecrow's skill). A reflect is no cast. A
hit with no tick keeps skill 0. A tick no hit follows within 200 ms is not counted (no
tick was ever the damage, and a tick alone is unrecorded); `packet-lab meter` says how many
there were, so a recording would show one. Not recorded yet: Lakshmi's reflect (effect
`16059101`, skill `1605910`, only "Attack" in the skill data, so the app names it after
the effect), a reflect that kills (what `0x8d04` names), and players' reflects on players.

## Entities

Entity IDs are per login (yours was 10397 in one login and 3199 in the next). The same ID
space is used by damage events, spawns and the self message.

### Self: opcode `0x364a` (likely)

```text
varint  your entity ID, then 9 bytes (mostly zero)
```

Your stats, sent as they change; it only ever names one entity: you. In the first captures
(7 sessions across 2 logins, October 2026, including while in a group) it came about once a
second, and a meter learned your ID from it within a second of starting, even mid-session.
That's not to be counted on: in December's it stayed away for minutes at times, 194 s from the
start of one begun in the middle of the game (2026-12-30). What's sure to name you is your
own appearance (`0x3633`, next).

### You appear: opcode `0x3633` (confirmed)

```text
varint  your entity ID
5 bytes unknown
u8      name length, then your character name (UTF-8)
...     about 2.3 KB more (your full character data)
```

Sent **at login and after every zone change**, always with the current entity ID. A
zone change keeps the same entity ID; a re-login gets a new one.

Inside it, the **effects already on you** (confirmed 2026-11-19: all 34 of these messages
in our captures have the list, read through to its last byte). No apply (`0x382a`) is sent
for a stance turned on before you logged in (a Chanter's mantras), so this is the only
place it shows:

```text
varint  count, then per effect:
u8      kind: 0x10, +1 with a source, +2 with a skill
varint  instance         (as in 0x382a/0x382c)
u32     effect
u64     time left, ms    (all ones: no end)
u64     when it ends     (ms since 1970; 2099-12-31 for no end)
[kind & 1] varint source
u8      level
[kind & 2] u32 skill
[the 1st, 9th, 17th... effect] u8: a flag bit for it and the seven after
3 × f32 where it was applied
```

Where the list starts isn't fixed; it's found by its shape (a count and that many effects
reading through). An apply's `count, entry` is the same layout with one effect. In a
login's list of 35: 32 with a source and no skill and no end (passive skills, gear,
Theostones), the two mantras with no source, and a 30-day effect with 26.9 days left.
A mantra turned on while playing is listed with its source and skill at the next zone.

### Another player appears: opcode `0x3645` (confirmed)

Same layout as `0x3633`: entity ID, 5 bytes, length-prefixed UTF-8 name, then 1–2 KB
more. Latin, Korean and Chinese names seen.

It's sent when a player **comes into view**, and for **everyone nearby right after a zone
change**. Players already nearby when the capture starts stay unnamed until one of those
happens.

Their gear is in it too (checked 2026-10-30, 7,150 of 8,000 sampled spawns parse to a
full 11-piece set, 86,553 of 86,575 items known to the item data): entries of a byte
(`0x0e`; for the weapon `0x10`, and `0x0f` before Season 2; for the helm see below), the item ID (u32), its
enhancement (u8) and its slot (u8: 1 weapon, 2 helm, 3 pauldrons, 4 chest, 5 legs, 6 gloves,
7 boots, 8 cloak, 9 necklace, 10 and 11 earrings, 17 the guard, seen since Season 2), slots
in order (`meter-core/src/gear.rs`).

Bytes before the entries can look like one in slot 1, and since Season 2 (2026-12-17) often
do. So an entry counts only when its item is of its slot's kind, by the first four digits of
its ID:

| slot | item IDs |
| --- | --- |
| 1 | 10, 11 or 15, then 01 to 09 (09: fists) |
| 2 to 8 | 20, 21 or 25, then 03, 04, 01, 02, 05, 06, 07 |
| 9 | 30 or 31, then 01 |
| 10 and 11 | 30 or 31, then 02 |
| 17 | 10, 11 or 15, then 50 (the guard) |

10, 20 and 30 are the starter set's. No other slot has been seen: what reads as an entry for
one (12 to 16 and 18 to 24, on 1 spawn in 400) has an item number no kind of gear has, so it isn't
taken. Over our recordings since Season 2 (37,374 spawns) that reads a weapon in all but 4
and never another item in its place; before, it was 7,074 of 7,075.

The first byte is probably packed flags: the helm's is any even number from `0x00` to `0x0e`,
a smaller one than `0x0e` on 21% of spawns since Season 2 (7% before). What its bits say isn't
worked out. Read so, the helm is there in all but 56 of the 37,374 (and all but 10 of the
7,075 before), and all eleven pieces in 95% of them, where it was 75%. From slot 3
on the byte is always `0x0e`. (Counted 2027-01-01.)

### Mob / NPC appears: opcode `0x3641` (likely)

```text
varint  entity ID
3 bytes unknown
u32     type ID, e.g. 2400009 (same kind of mob → same ID; 24xxxxx and 29xxxxx seen)
u8      flags             0x40, 0x08 seen; 0x08 adds 12 bytes (below)
u8      unknown (always 0x02)
f32 ×4  probably position (x, y, z) and heading
u16     unknown
[0x08]  12 bytes          probably a second position (where it's walking to?)
u8      1 alive, 0 a corpse
varint  hp                (confirmed, see 0x8d00)
varint  max hp            (confirmed, see 0x8d00)
...     about 100 bytes total
```

Arrives before the mob's first damage event. **There's no name in it**: the client looks
names up in its own data files, so a meter needs its own type-ID → name table built from
our observations. A few messages have a different layout (type field doesn't fit): named
NPCs have `1f 00 01`, a length-prefixed name, then the type.

HP and max HP read for 418 of the 437 spawns in our captures; the other 19 are named NPCs.
Every one of the 99 spawns later followed by `0x8d00` updates has all of them at or below
its max. Mobs in the open world were all 119,700 max; a mob that comes into view mid-fight
says so (test D, mob 17151: `e3 d6 04 94 a7 07` = 76,643 of 119,700), and corpses come
in as `00`, HP 0.

### Mobs made in a player's likeness (confirmed 2026-10-22)

Some `0x3641` spawns carry a party member's name:

```text
varint  entity ID
1c 00 01    (Season 2: 1c 00 00 00 01, in all 203 copies seen since 2026-12-17)
u8      length, then the player's name (UTF-8)
u32     mob type (2920364 Gluttonous Tiere, 2920371 Thamon, 2920360 / 2920663 Vakron's
        Thorn Root in Vakron Sky Island; 2920763 Eternal Ludra's, each of which strikes once)
...     a position, the summon mark below with its own ID, no owner
```

Bosses copy the party: in Vakron Sky Island Tiere made six of each member and Thamon
three, and the copies attack the party with mob skills (`1604521`, `1604531`). They're
mobs: your hits on them are damage dealt, theirs on you damage taken. Read as players they
made a party of five show as eleven.

### Summoned creatures and their owners (confirmed 2026-10-20)

Elementalist spirits, Cleric servants and Sorcerer summons arrive as mob spawns
(`0x3641`; spirits have types `2920xxx`) and attack in their own name, with their own
entity IDs. Before this, a spirit showed up as its own unnamed "#ID" Elementalist row, and
most of its damage was lost: its basic attacks use 6-digit skills (`100014` … `100055`),
which the meter took for mob skills.

Every spawn has, after eight `ff` bytes and the u64 `80 75 d5 2a bb 03 00 00` (ms since
the epoch: 2100-01-01 00:00 KST, i.e. "never"), a varint entity ID:

```text
ff ×8, u64 "never"
varint  who        the mob itself; for an Elementalist spirit, its owner
u8                 01 for mobs; 02..14 for spirits
u8      flags      02 on summons
12 bytes           probably a position (3 × f32)
summon tail:       07 02 06 u32 owner      (Cleric/Sorcerer summons, Elementalist spirits)
                or 07 02 01 u32 owner   (the same, beside siblings with 06)
                or 07 02 01 07 u8 len, name   (the owner by name, no ID: below)
                or 09 01 / 08 01 u32 owner   (other spirits)
```

The owner by name (all 45 such spawns in our recordings, 2026-12-19; `who` is the summon's
own ID and its flags `02`, as in the ID form):

```text
07 02 01 07
u8      length, then the owner's name (UTF-8)
6 bytes the 6 bytes after the name in the owner's own spawn (0x3645): the first is their
        class byte (0x1c a Sorcerer, 0x20 a Cleric, as in a spawn), then `00 00 00`, u8, u8
[legion] u32 legion ID, 00 00, u16 server, u8 length, the legion's name (19 of 45; none
        when the owner has no legion)
...     the rest of the spawn
```

- **The name is the owner's.** In 42 of the 45 a player with that name had been seen, exactly
  one each time, and the 6 bytes after the name were the same as right after the name in
  that player's own spawn (their class byte too: 34 Sorcerers, whose summons all had
  Sorcerer summon types, and 8 Clerics).
  In the other 3 the name came 0.6 to 1.5 s later, in a player's spawn.
- **The second name is the owner's legion**: the legion's ID, server and name come in the
  owner's own spawn the same way (19 of 19), and one legion name and ID was two owners'.
  So the server is the legion's. It was the owner's server where we could check (a party
  member's, by the party roster: 1 of 1). In a player's own spawn the legion's block comes
  92 to 120 bytes after the end of the name. Measured again over every recording
  (2026-12-19): in every spawn of a party member whose member updates (`0x921c`) named a
  legion (34 members, 187 spawns) the block with that legion's name came once, 92 to 120
  bytes on, with the member's own server; the 30 whose updates named none (158 spawns) had
  no block anywhere. Of 8,068 other players' spawns, 4,161 had one 90 to 120 bytes on and
  none 121 to 154 bytes on; 85 (1 %) had bytes further on (155 to 1,388 bytes) that only
  read as one, 53 of them nothing else. The meter reads a player's legion only 80 to 140
  bytes after the name. Your own spawn (`0x3633`) has such a block about 250 bytes on
  whatever your legion (all 89 of ours, 43 of them of characters in no legion): it isn't a
  legion's.
- **The u32 after the name isn't a character ID**: it's the class byte and three zero bytes.
  In the 4 whose owner was in your party, the owner's character ID (from the roster) isn't
  anywhere in the spawn.
- **Hits**: only one of these 45 summons hit anything in our recordings, a Sorcerer's Fire
  Wall (`…221120`, flow 125: 18 hits, 30,776 damage, in the 4 s before its spawn). Most
  came in passing: 34 within 5 s as a crowd came into view in the Force session, each gone
  within 10 s.

- **Spirits** (header `5f 10 00`, `1f 10 00`, `1d 10 00`): `who` is the owner, and the
  same ID comes again as a u32 within the next 24 bytes. 138 spawns in 16 captures; every
  one whose owner fought belongs to a player with Elementalist (16xxxxxx) skills, and in
  the `5f` form a server ID and the owner's name follow (`c7 09 06 "TESTER"`, owner 3826
  in test B). E.g. `20261020-184039`, spirits 49775, 25691, 38651 → 55; `…185747`, spirit
  21466 → 1802 (`8a 0e` … `07 02 06 0a 07 00 00`).
- **Other summons**: `who` is the summon itself, and `07 02 06 u32` after the position
  names the owner. 12 spawns: Cleric servants (skills 17150xxx) → Clerics (40634 →
  Testheal 14637 in `…184817`; 36037 → 6910 and 54599 → 3600 in test D), Sorcerer
  summons (15280xxx) 39405, 45749 → Sorcerer 14632 in `…190034`.
- Ordinary mobs have their own ID as `who`, or no mark at all (287 spawns, none with an owner).

A spirit that was summoned before the capture started has no spawn. Its owner shows in
its hits instead: these skills from a spirit land **only on its owner** — 16990002/3
after each basic attack (damage 20), 16107000, 16257000 and 16780002–16780006: 610 hits
by spirits with a known owner, every one on that owner. Spirits without a spawn use them
on exactly one entity each, always an Elementalist (12 spirits in 7 captures, e.g. 41727
→ 55 in `…184817`, 65 times). Owners also cast Spirit Communion (16770001) on their spirits.

The spirits' 6-digit hits are real damage: 101 of 108 that landed alone on a training
dummy between two `0x8d00` updates took 4.5 × the damage off its HP (see HP below).

The meter credits a summon's hits to its owner (the owner's skill list shows the
summon's skills), and leaves out hits between a player and their own summons (the echoes
and Spirit Communion). The hits of a spirit with no spawn before its first echo can't be
placed (it has no type, so they can't be told from a mob's): in `…184817` that's 1 hit of
38.

Checked again over every recording (2026-12-19):

- **`07 02 01`** sits where `07 02 06` does in 75 spawns. In 30 a u32 owner follows, as
  with `06` (Sorcerer Fire Walls and Cold Storms, and 3 of the named layout, one a Cleric's;
  e.g. Cold Storm 36251 → Sorcerer 9630 in `20261217-221754`, beside its `06` siblings).
  In the other 45 (Sorcerer Bittercold Winds, Fire Walls and Cold Storms, and 8 of the
  named layout) `07`, a length and a **name** follow instead (in the one we looked at
  closely, then a u32, a server ID and a second name). Read as a u32 that's `07`, the
  length and two letters, never an entity ID, so an owner whose top byte isn't 0 is no
  owner. The meter matches the name to a player (2026-12-19): see "the owner by name"
  above and the meter's rule below.
- **The owner by name, in the meter**: the summon is the player's (and what was kept under
  its ID moves to them, as when a spawn names an owner by ID) when exactly one player of
  that name seen on this map (a spawn, or a hit of theirs, since you entered it; you count,
  however your name became known) may be its owner, that player's latest spawn fits it,
  and they're in view (not seen leaving since). Against each player's latest spawn:
  - **not the owner** when the 6 bytes after the name differ (the class byte among them),
    or the summon's spawn names a legion whose block isn't in theirs;
  - **can't tell** when no spawn of theirs was seen, or the summon's spawn names no legion
    while theirs has a block that reads as one 80 to 140 bytes after the name (where a
    legion's sits; one further on is no legion's): they still count as one who may be it,
    but are never given it;
  - **fits** otherwise.
  You're matched by your class and server instead (your own spawn has no such bytes after
  your name). Started mid-map, the meter may know your name from a kill alone, not your
  server, nor the players around you: a stranger of your name would have been you. So you
  **fit** only when your class is known (your skill list, the skills you cast, your hits,
  else your own entry in a group's roster) and is the one the summon's class byte reads
  as, and, when it names a legion, your server is known (your spawn's, else your own entry
  in the roster) and is the legion's; you're **not the owner** when its class byte reads as
  another class, or when it names a legion on another server than yours (a name is one
  character's on a server, so it's a namesake's, and you don't stand in the way of the one
  whose own spawn carries that legion); and you **can't tell** otherwise (your class or
  that server not known yet, or a class byte that reads as none): you're counted once
  either way, and while you may be it a stranger of your name isn't the only one left. Your own entry in the roster is its one entry of
  your name: rosters carry names, not entity IDs, and the meter has no character ID of
  yours, so a roster listing two of your name (a group across servers) has none of yours
  till the next roster; nor is one on another server than your spawn's, or one of another
  class than yours once yours is known (a party-finder post's roster is taken as yours by
  your name alone).
  Two that may be it mean no owner. Then a server known for the one left (a party
  member's from the roster, only for a player the game sends party HP for, not a stranger
  of the same name) that isn't the legion's means no owner: for another player it only
  refuses, never picks one of two, since what makes a summon theirs is their own spawn.
  A summon whose spawn names **no legion** waits 2 s after its spawn before anyone is taken
  for its owner: the owner's own spawn came up to 1.5 s after their summon's, and till
  then another player of that name in view (another server's, the same class) would fit as
  well and keep it for good; once both are in view, two may be it and neither gets it. A
  legion's block is one player's (its ID, server and name, and the owner's name), so one
  naming a legion doesn't wait. When nobody fits yet, the summon waits for a player to come
  into view or be named (it's looked at again then, and on your spawn or stats, a kill or a
  roster); it stops waiting when it leaves view (before its 2 s are up too: it gets no owner
  then), spawns again, or you change maps (or log in again).
  Over our recordings 38 of the 45 found their owner, each the one player of that name,
  whose spawn fitted (42 of 42 owners' spawns fit; none of the 45 named you). The other 7,
  all naming no legion, left view first: 2 before
  their owner was in view (0.1 and 0.7 s after their spawn; the owner showed 0.6 and 1.1 s
  after it), 5 that named no legion before their 2 s were up (0.4 to 2.0 s). None of the 7
  hit anything. Its hits aren't checked against the owner's class: the ID form isn't
  either.
- **A spirit's echo further away**: 34 spirit spawns (Season 2 and October) carry a nested
  block after `who`, and the owner comes again only later, as `07 02 01` or `07 02 06` and
  the same u32 (spirits 19414, 37430 → 14188 in `20261217-221754`). Only the spirit form
  looks for that tail anywhere: in the summon form a search after the mark finds tag-like
  bytes in 479 mobs.
- **Entity IDs come back.** In `20261217-221754` an Ancient Spirit (23407) left view
  (`0x3642`) and 70 s later the same ID spawned as another player's Bittercold Wind. A
  summon's ID also spawns again with no owner we can read (a Divine Aura's 129 s later; a
  Bittercold Wind's 6 s later in the name form), which takes its owner away. So the meter
  decides whom a hit counts for **when it lands**, never later from the owner as it is then.
  Nor from an owner the ID had before it left view: in `20261023-221120` an Elementalist's
  Water Spirit's ID hit as a Sorcerer's Cold Storm 2 minutes after it left, for 8.7 s before
  the spawn that said so (and a Fire Wall's ID as another Sorcerer's, 7 s before). A summon's
  own ticks (and a spirit's hits) came up to 5.8 s after it left view; an ID came back as
  another player's summon 15.6 s after it left at the soonest. So more than 8 s after it
  left, and until it spawns again, a summon's ID has no owner: its hits wait for its spawn
  or echo. Unless the hit is plainly the old owner's summon back in view with no spawn: a
  skill of the owner's class while the owner is still in view (not seen leaving, or seen
  hitting since, and no map change since the summon left), as an Elementalist's Water
  Spirit was 41 s after it left in `20261024-010705`. Every hit in our recordings by an ID
  another player's summon had taken was of another class.
- **Hits before the spawn**: three spirits in `20261024-010705` hit up to 1.5 s before
  their spawn (which names the owner) came. Hits that can't be placed yet are kept under
  the summon's own ID, and move to the owner when the owner shows (its spawn or its first
  echo); not if the ID left view in between (`0x3642`, or `0x3647` for a player), since
  then they were something else's, nor across a map change (`0x4002`), which sends no
  `0x3642` for what was in view (157 mobs that had been hit, in our recordings) though
  IDs come back on the next map. A known mob is kept that way only if its type is a
  summon's (the spirits by name, the Sorcerer's seen with owners, or any type a spawn that
  named an owner gave since the meter started) and its skill is a class skill or a spirit's
  basic attack.
- No Brawler skill (19xxxxxx) was ever used by anything but the Brawler: 40.6M damage in
  Season 2, Phantom cast 524 times, no summon spawned after it.

### A death: opcode `0x8d04` (confirmed 2026-10-22)

```text
varint  the entity that died
u32     the skill that did it (0: none)
varint  who did it (0: nobody named)
u16     a player killer's server
u8      length, then a player killer's name (UTF-8; 0: none)
u8      length, then their legion
u16
varint  a mob killer's type
u32, u8, u8
```

Our notes had this as "a player engages a mob" (it names the player in open-world kills,
which is how it named you). Questlog's message list called it a death, and the Vakron
Sky Island capture agrees: all 101 arrive with the entity's HP at 0. In that dungeon
kills carry no player; a party member's death names the mob that did it.

A player's death comes in order (checked 2026-12-19 on the Vakron run of 2026-10-22 and
two sessions of 2026-10-23/24): the killing `0x3804`, `0x8d00` with their HP at 0, then
`0x8d04`, then `0x8d21` (out of combat), `0x921a` lines and one `0x382c` taking every
effect off them, most often all in the same bundle (16 of 20 deaths looked at; the
others 0.1 to 0.7 s after the killing hit). So the effects on them as they died are still
open when `0x8d04` comes, and are read then (`meter_core::deathfeed`): all 82 deaths of
you or your party in those recordings had some, 31 a mob's, such as a hold (Keen
Restraint 16043701, no end), a Slow 12000175 or a Burn 12000161 in the Vakron run. A
move's several hits land in one bundle (three at once, twice, in the Vakron run), so the
killing blow is all the hits on them at the killing hit's moment, against the HP before
the first. A death with skill 0 and no killer names nothing, and most often nothing hit
them at the end (a scripted kill, it seems): three party members at once in one session,
their last hits 2 s before; and yours in another with no `0x3804` at all, only `0x8d00`
taking the HP to 0. But not always: in the 2026-10-24 session (flow 008) a party member's
death with skill 0 came 48 ms after a damage-over-time tick took their last 603 HP. So
the meter takes a hit that came within the second before a skill-0 death and took all
the HP they had for its killing blow. A death right after a revive (`0x8d26`) is another
`0x8d04` (0.65 s after one, in one session). `packet-lab deaths <flow>` lists the deaths as the
death popup is told them.

### Combat state, NPCs leaving and the game's ping (confirmed 2026-10-22)

| opcode   | layout | what |
| -------- | ------ | ---- |
| `0x8d21` | varint entity, u8 flags, u8 state, flag 1: u64 berserk time (ms since 1970) | in combat (1) or out (0); a boss's carries when it goes berserk (Vakron's: 5 minutes after the pull) |
| `0x3642` | varint entity, u8 flags, u8 reason, flag 1: u32 | an NPC left view: reason 3 = it died (all 97 deaths in Vakron), 7 = the game took it away (of 641 bosses that left so over 60 recordings none came back), 1 = it only went out of view (78 bosses, 53 of them back later as the same mob) |
| `0x3603` | u16 result, u64 client time, u64 server time | the game's ping coming back, every 10 s |

The client time in a ping is the client's clock: milliseconds since the PC started (its
high-resolution counter) plus 2^24 seconds (16,777,216,000 ms). The game's ping is when
the reply arrives, on that clock, minus that time; the meter works it out the same way.
In the Vakron dungeon it came to 60-176 ms (median 123). On the world server the replies
came at a steady 310-320 ms in two sessions and 39 ms in another, which looks like the
server's own timing more than the network.

Fights end the way the game says: on the boss's death (`0x8d04` / `0x3642` reason 3),
when its HP is back to full after taking damage (a reset), when everyone in the party has
left combat (`0x8d21`), after 15 s without damage (90 s while a boss is alive and in
combat), or on a map change (`0x4002`).

A boss that leaves alive (checked 2027-01-02 over 60 recordings):

- **Taken away** (`0x3642` reason 7), or out of combat as it leaves: it reset, a wipe at
  once.
- **Out of view** (reason 1): the fight waits for it. It always came back by its spawn
  (`0x3641`), with the same ID and type, and nothing of it was sent in between. That
  spawn carries its HP: none that came back into the same fight had more than it left
  with, so one back with over 5% of its max more than it was last known to have reset
  meanwhile (Veltiras, out of view at 20% and back 53 s later at 77%): a wipe. So it is when
  it isn't back within 90 s, when you change map, when you or your party hit a boss the
  fight hasn't got, or when another of its type spawns (Silver Blade Rotan's next try has
  a new ID). Such a wipe counts as having been when the boss left, and what was hit after
  that, but for ticks still on the boss, is a fight of its own.
- With two bosses, one out of view counts as dead once the other, in the fight since
  before that and with a stagger gauge, is hit after it and dies.
- **A boss's copy or helper** (types 2,900,000 to 2,979,999 marked as bosses, with no stagger
  gauge, beside a boss that has one) neither ends a fight nor holds one up.

A mob the data doesn't know as a boss is one all the same once it shows a stagger gauge
(any `0xe005`), has a berserk time (`0x8d21` flag 1) or its type is named as a middle boss
killed (`0x572e`): 23, 8 and 10 types in our recordings, every one a boss in the data.
Training dummies have a gauge too, and are left out.

After a reset nothing more lands on the boss in our recordings (checked 2026-12-19: three
wipes, Atiel twice and Vakron hard once; the game ends damage over time with the reset).
Atiel leaves view (`0x3642` reason 7) and comes back as a new entity for the next try.
Vakron keeps its entity: out of combat, its HP back to full 50 ms later, and in combat
again (`0x8d21`) at the next pull, 30.1 s after the meter saw the wipe. All the same, the
meter leaves out a hit on the boss landing within 5 s of a wipe and damage over time within
30 s (a tick after a wipe on Ketu once made a second wipe), whether a fight is open on
something else or not, until the boss is back in combat at least 5 s after the wipe: that
is the next pull.

### A boss's enrage (confirmed 2026-12-19)

The berserk time in `0x8d21` is on the **server's** clock, and so is the server time in
the ping (`0x3603`'s second u64, bytes 10 to 18: `00 00 b8 0b 1d e8 03 00 00 00 9c 31 c4
62 a1 01 00 00` reads 1,792,658,387,356). The two clocks differ by more than a ping:
the server's was 0.3 to 2.8 s ahead of the maintainer's PC by session (drifting within a
night), 83.7 s ahead of a guild mate's on 2026-12-11 and 113 s on 2026-12-18. The meter
takes the server time of each ping less the PC's time it arrived, keeps the last six (a
minute), and the largest of them (the ping fastest on its way) is how far ahead the
server is. A berserk time less that is when the boss enrages on this PC; with no ping
yet it's taken as it is.

- **Only a dungeon's final boss gets one**, once a pull, in the into-combat message,
  never again mid-fight. Over 135 recorded game connections: Kromede's Desire (2300371, 9
  pulls), Atiel (2340601, 4), Vakron (2300812, 2), Season 2's Vakron [Hard] (2320812, 2)
  and Fortress Guardian Notun (2980177, 1). Twenty-one other boss types (middle bosses,
  Atiel's other forms, adds, scarecrows) went into combat with flags 0.
- **The limit**, the berserk time less the server's time at the message, was 299.83 to
  299.99 s for all of them but Vakron [Hard]'s 239.98 and 239.99 s. The message comes 6.3
  to 7.3 s after the first hit in 14 of 18 pulls, so the game's countdown starts then.
- **A wipe**: the boss leaves combat (`0x8d21` state 0), and pulled again it's sent a new
  time (Vakron [Hard]: out of combat at 691.69 s with its time at 708.48 s, pulled again at
  721.79 s with a new one at 961.78 s).
- **The enrage** is an effect the boss puts on itself: `10000008` Frenzy ("Frenzied
  Boss", icon BossEnrage), with no set length. Atiel's came 0.04 s after its berserk time,
  on the only pull of ours that ran past it (2026-10-24; a reset 23 s later). The effect
  table has `10000015` ("Frenzy after 10 minutes") and `10000016` with the same icon,
  never seen; the meter takes all three as the enrage (`meter_core::enrage`).
- `packet-lab enrage <flow>` follows each boss's enrage as the target frame shows it.

### Casts with a cast time, revivals, middle bosses and your skills (confirmed 2026-10-23)

Named in Questlog's message list, checked on our captures:

| opcode   | layout | what |
| -------- | ------ | ---- |
| `0x3809` | varint caster, u8 flags, u32 skill, u8 level, target block (as `0x3802`), varint cast time (ms), u8, [flags 1: varint], [flags 2: varint attack speed], … | a cast with a cast time starting, by players and mobs (bosses too) |
| `0x380c` | varint caster, u16 result, u32 skill, varint cooldown (ms) | that cast stopped before it went off (its cooldown starts). The result says why: `0x1808` a stagger, `0x1813` its target had just died, 0 the caster died or left combat; `0x1802` once, unknown |
| `0x3806` | varint caster, u32 skill, u8 cast ID (as its `0x3802`), result (u16 since December 2026, u8 in October) | a cast that had gone off is over, everybody's (one of the busiest messages; the meter keeps bosses' that ended early). The result says why: 0 by itself, 3 a stagger, 2 the caster died, `0x10` (`0x0f` in October) it left combat |
| `0x381c` | varint caster, u8 flags, u32 skill, u8 level, target block (as `0x3802`), f32 charge speed, u8 | a charged skill starting to charge, yours too (`0x3809` never carries your own casts). It goes off (`0x3802`) as the skill's ID plus the level reached in its last digit. To the top of its 3 levels takes 1.5 s over the speed, and 0.7 of that with the skill's "+30% Skill Speed" specialty (1,220 charges checked, 2026-11-19). Summon Resurrection starts this way too, as a 2 s cast at any speed |
| `0x3821` | as `0x380c` | another player's charge let go (its cooldown starts) |
| `0x381b`, `0x381e` | u16, u32 skill / u8, u16, u32 skill, u32 level reached, u32 the skill cast | your own charge starting (with its `0x381c`) / let go (with its `0x3802`) |
| `0x3848` | varint caster, u32 skill, u8 cast ID, u32, u16, f32 × 3 position, f32 facing, u16 time until it lands (ms) | where a cast will land, one per area, with the cast's `0x3802` |
| `0x8d52` | varint entity | a mob took aggro for the first time (a boss's pull) |
| `0x8d26` | varint entity | a player came back to life |
| `0x572e` | u32 mob type | a dungeon's middle boss was killed |
| `0x5100` | u8 count, entries of a tag, u32 id and more by kind | your skills, at login, on entering a dungeon (just before `0x3633`) and when you switch skill loadouts: the loadout's, so of the stigmas only those equipped |
| `0x3900` | varint count, then each: u32 base skill id, varint count, then each slot: u8 type, u32 part (0 empty) | your specialised skills, at login only (not sent again on a loadout switch, so the meter goes by `0x5100`) |
| `0x3907` | u32 base skill id, then its levels: u8 level, u32 id (0 past the last) | you specced a skill in the skill window: for a stigma, that puts it on (the meter adds it to `0x5100`'s list, which isn't sent again; confirmed 2026-11-18) |
| `0x3844` | `00 00 02`, u32 base skill id, `01`, the id again, `00 01 02 0f 00` | you reset or unspecced a skill: for a stigma, that takes it off (the meter drops it from the list; confirmed 2026-11-18) |
| `0x5608` | e.g. `00 00 00 01 03`, u32 skill (0 when emptied), `01`; longer when two slots swap (not fully read) | you changed your hotbar: a skill dragged to, off or between its slots (not read by the meter) |

Of the 184 cast starts followed by the caster's `0x3802` of the same skill, all went off
within 20 % (or 300 ms) of their cast time; the times are round (1,000, 1,500, 2,000,
10,000 ms). All 23 `0x380c` stop the caster's open cast of that skill. In Vakron Sky Island
the 4 revivals each follow that player's death by 4–8 s, and `0x572e` came the moment Tiere
(2300810) and Thamon (2300811) died; the last boss ends the dungeon with `0x6101` instead.
Nazmun's (2340615) casts show the pattern the meter's boss cast line follows: a cast time
(`0x3809`, 1,030 ms), the cast going off on time (`0x3802`), and with it its areas
(`0x3848`, six at once landing 1.9-2.7 s later). Boss timelines run from the boss's pull
(its `0x8d21` in combat, or `0x8d52`), so they line up from one fight to the next (see
[Bosses' casts](#bosses-casts-checked-2027-01-02)).
The target block of a cast (`0x3802`, `0x3809`) is a u8 of flags, the varint target,
[flags 1: a u32 part], the f32 facing of the caster (degrees), and [flags 2: 3 × f32, a
position in cm]. The position is the target's, not the caster's (2026-11-21, one night's
capture): where a mob cast twice within 3 s, it was the same to the centimetre for the same
target (median of 1,811 pairs) and a median 9 m apart for another target (79 pairs). Of
the 4,624 mob `0x3802` there, 2,409 carried it; all 463 mob `0x3809` did. A boss cast
brings no more than this (no byte was left after these fields in any of them): the
caster, the skill, a cast ID, the target and where it stands, the facing, an attack speed
(10,000 on 3,400 of the 4,624), a u8 that is 1 or 2, the cooldown, and, with a cast time,
the time; its areas come apart, in `0x3848` (whose u32 and u16 look like a wave and
the area's number in the cast: 1,1,1,1,2,2,2,2 and 1 to 8 on one cast of 1236530; not
checked further).
The skill list's entries vary in length, and not all are skills; its 30 base skill ids
(`xxyy0000`) are all of the character's class. The meter uses them for the target frame's
cast bar, revivals in the deaths tab (and to stop counting a revived player as dead), a
second sign that a middle boss died, and your long cooldowns in the party cooldowns window
before you've used them.

### Presses and your cooldowns: skill intervals (checked 2026-12-18)

The analysis window's skill intervals count a player's **presses**: their casts
(`0x3802`) of a class skill, by the ID's last digit. Most buttons go off as an ID ending in
0. Some go off as one ending in 1 that carries the cooldown, with no cast ending in 0 at
all: a Gladiator's Mocking Blade (11290011, 11290151, about 19 s, then its hit 11290006),
a Templar's Poach (12130131), an Assassin's Shadow Fall (13220031) and a Chanter's Wave
Blow (18080001, 18080241, 12.8-19 s, beside its proc 18080038), so an ID ending in 1 is a
press when its cast started a cooldown or used a charge. With none it's a passive's tick
(18730001, 18190041). IDs ending in 2 to 6 with a cooldown are a summoned object's ticks:
a Sorcerer's Cold Storm casts 15200011 then 15200012/15200013 every 0.25 s, Bittercold
Wind 15280251 then 15280252 (0.15 s), each from an object of its own after the player's
press ending in 0; objects aren't a fight's players, but one the meter shows as a player
then keeps only its first cast. A triggered extra hit ends in 7 or 8 or has a digit above
5 where the specialties go (18290007, 13350008, 18080038), a summon's attacks are parts of
their own (Phantom's 19330001-5), and a Theostone's cast (3001009) isn't a class skill:
none of those is a press. A charged skill goes off as its ID plus the level reached, so a
cast with another last digit is a press when its caster was charging that skill
(`0x381c`) or when your `0x381e` named it (it comes with the cast, same time stamp; a
Brawler's named both 19160240 and 19160243). A class's `xx00xxxx` IDs (basic attacks) are
pressed too but count only as activity. In a Chanter's, a Brawler's and an Assassin's
dummy fights, every first hit of a button had its press in the 3 s before it (2,956 of
2,956), and in a raid recording 8,466 of 8,481 of the other players' did: their casts come
too, and few go missing. That check can't see a button whose every press is dropped (its
hits have no press to miss): the presses ending in 1 were found from casts with
cooldowns instead, 516 of other players' over 62 recorded game flows (4 of them an
object's first cast, where the meter showed the object as a player), none of them yours
and none within 1.5 s of another press of its button. Only Chanters, Brawlers and
Assassins were checked as you; the other classes only through other players' casts.
Buff skills, which hit nothing, are seen only this way. Presses outnumber the casts counted from first hits
where a press hit nothing counted (it missed, or hit another target) and fall short of
them where one press lands as several parts with their own cast IDs (an Assassin's
13720010 lands as 13720005-9).

Cooling is replayed from your own messages as the cooldown window follows them: the
cooldown a cast starts, a stopped cast's or charge's (`0x380c`, `0x3821`), and the
game's changes (`0x3847`), which come for you alone. The game's cooldown is often not
the skill data's (Spinning Strike 22 s against 30 s, Guardian Blessing 105.6 s against
120 s, Dark Crush none against 5 s), and its changes cut it as you fight: Spinning Strike
was pressed every 7-11 s. Over 44 fights (3,297 of your presses) no button was pressed
while the replay had it cooling. A Brawler's skill and its Rampage form share one
cooldown: Ascending Blow pressed (19160240), a change keyed by the Rampage family
(`19150000 -> 0`) 1.4 s later, and pressed again 0.7 s after that; kept apart, 5 of 10
fights had presses "while cooling". A skill with charges says at each cast how many are
left and how long until they're **all** back (an Assassin's Heart Gore 13350250:
(4, 4.6 s), (3, 4.05 s), (2, 3.5 s), (1, 2.9 s), (0, 2.35 s), then (4, 4.6 s) again 2.44 s
later), and sends no `0x3847`: it's cooling while none are left. (Most others, such as
Recuperation, come back one at a time: see
[casts](#casts-opcode-0x3802-confirmed).)

A button pressed before the fight is often still cooling at its first hit: a buff before
the pull (a Chanter's Guardian Blessing 2 s before, its cooldown 105.6 s; 33 of 166
recorded fights of yours had one, 1.4 s to 95 s before). The fight keeps your last press of
each such button, before its presses and outside their count and gaps, so its row says
"before" with the game's cooldown from that press rather than "never" with the skill
data's.

### Dungeon stages, content tickets, the Abyss artifacts and the Force

| opcode   | layout | what |
| -------- | ------ | ---- |
| `0x922e` | u32 event ID, u8 length, its name, u8 state, varint stage, varint step, … | joining a map event (a dungeon's objectives). In a dungeon the name says which one and its level: `ReforgedAbyss_Hard_Ketu_MapEvent`, `SunkenTemple_G_03_BossRoom_MapEvent` (see below) |
| `0x922d` | u32 event ID, u8 state (2 running, 3 done), varint stage, varint step, u8 count, that many objective flags, … | its progress (confirmed 2026-10-23; Vakron's stage goes up after each middle boss, Fire Temple's stays 1 and its step goes up, so stages are split at `0x572e`) |
| `0x922f` | u32 event ID | leaving it |
| `0x610b` | varint count, then tickets | every content ticket (confirmed: 73, every byte read) |
| `0x610c` | u8 flags, a ticket, u8 reason, flag 1: i32 | one ticket changed (confirmed) |
| `0xe307` | u16 0, u8 wars, wars, u8 artifacts, artifacts | the Abyss map: who holds each artifact (confirmed 2026-10-23: 144 bytes, 2 wars, 6 artifacts) |
| `0xe305` | a war, u8 artifacts, artifacts | entering the Abyss: that layer's (same) |
| `0x9602`, `0x960a`, `0x961b`, `0x961d`, `0x961e` | members as in a party roster: u32 character ID, `00 00`, u16 server, u8 length, name | the Force's roster and members (confirmed 2026-10-23: a 20-member roster) |
| `0x9622` | u64 member (u32 character ID, `00 00`, u16 server), u64 party, u8 reason | a member left the Force (confirmed) |

A ticket is u8 flags, u32 ID, then by flag 1 an i64 time left (ms), 2 an i64 extra time
(ms), 4 a varint count, 8 a varint charged count; flags `0xf0` never came. Every list (43
of them, 73 tickets each until Season 2, 77 since) and every update (151) in our recordings
reads to its last byte. A field the game leaves out is 0: after Odyle energy's last 80
basic was spent (2026-10-23), the update had only the charged count, and later lists left
the count out until a +15 came. Odyle energy is ticket 60000001 (count basic, charged
charged): it fell by 80 as each dungeon was completed, and +15 came at 13:00 and 16:00 UTC
(2026-10-23) and 13:00 UTC (2026-12-17), every 3 hours from 07:00 UTC. The time tickets
(3, 9, 13, 201-206) had up to 7 h left (25,200,000 ms); in Season 2 tickets 3, 9 and 13
came with 1 h, which nothing explains yet.

An update's reason: 3 an entry spent (every fall), 2 a refill or a resync (the +15, a
login's catch-up just before its list, tickets 10 and 12 sent again unchanged about every
10 minutes), 1 an item used (once: ticket 4 got a charged entry, flag 1 and an amount of 1).
No message says a ticket's maximum or its next refill.

Whose tickets a list is: the game sends the list at login and on every connection to a map
server (each zone change), about 7.5 s before the self spawn (`0x3633`) of the character
it belongs to, so on a character switch it comes while the meter still knows you as the
character before (2026-10-24, twice). The meter keeps a list, and the updates within 2 s
before it, until the next self spawn, and files them under whoever spawned; a list no spawn
follows within 5 minutes is dropped, never given to whoever the meter knew you as.
Each update is logged with the map event joined last and not left (`0x922e`, `0x922f`; a
move to another map ends them): ticket 1 fell inside `FE_JumpJump_S2_D_MapEvent` (twice),
8 inside `IN_SpiritAttack_01_D_MapEvent` (twice), 80000001 as
`Dungeon_Awaken_001_03_Sub_MapEvent` was joined (twice), 4 inside `BossChallenge_MapEvent`,
and Odyle energy inside each dungeon's own (`Fire_Temple_Normal_MapEvent`,
`DeusCenter_G_03_MapEvent`, `BakronIsland_Hard_MapEvent`). What each ticket is, and how sure,
is in `gamedata/tickets.json`.

A dungeon's map event is named `<dungeon>_<level>_…MapEvent` (Horn Den writes `_Mapevent`),
6 to 30 s after you enter, and again for its parts (`_BossRoom_`, `_Ketu_`). The level is
`Easy`, `Normal` or `Hard` (Exploration, Conquest and Conquest [Hard] in the app), or
`G_nn` in a dungeon with stages: `G_03` is Stage 2 and `G_09` Stage 4; `G_01` and `G_06`
haven't been seen yet, so they aren't named. Solo and open-world events name no level. The
meter keeps the first such name of each stay with its fights (`map_event`), so a dungeon is
known by the game's own word before our data has its map or its mobs.

In both Vakron Sky Island runs the main map event (`BakronIsland_Normal_MapEvent`) went to
stage 2 just after Tiere died and stage 3 about 20 s after Thamon. Fire Temple's
(`Fire_Temple_Normal_MapEvent`, six runs on 2026-10-23) stays at stage 1, its step going
1 -> 2 as Red Spark Ignus dies and 2 -> 3 about 30 s after Black Smoke Murute. So the meter
starts each stage at the dungeon's start (`0x6100` step 2) and each middle boss's death
(`0x572e`), and the history shows each stage's time.

A war is u8 (1: an "until" follows), u32 AbyssArtifactEvent (1001 the first layer, 2001 the
second), u8, u8, u64 since (ms), then the u64 until; an artifact is u32 ID (1001-1003, 2001-2003), u32, u8 owner
(1 Elyos, 2 Asmodians, 0 nobody), 8 bytes. A message is only read when every byte fits.
In our recordings (14 maps, 144 bytes each, all on one server; the wars in either order)
the "until" is when a layer's holding ends: on 2026-10-23 one faction held the first
layer's three from Thursday 12:28 until Saturday 12:10 UTC, and at Season 2's first login
(2026-12-17 11:05 UTC, before that day's siege) nobody held any, the first layer's war
still with an "until" (Thursday 12:10 UTC). A server's faction is its
thousands (1xxx Elyos, 2xxx Asmodian, as the official character index has them), so the
world timers count the artifacts your faction holds by your own spawn's server. Neither
message names a server, so the app notes the server you were on when each layer came (an
`0xe305` carries one layer), and counts a layer as yours only on that server.

The meter reads the Force's members where they read as roster entries (server 1000-2999, a
name of 2-24 letters and digits), drops one at `0x9622` and all of them at `0x961a` or
`0x962e`: a player whose name is a member's counts as your party. In the 2026-10-23 capture
the Force's 20 members churned (many `0x9622`), and in its open-world fights most of the
dozen players nearby weren't in it.

### Bosses' casts (checked 2027-01-02)

Bosses' casts (`0x3802`, and `0x3809` / `0x380c` for those with a cast time) are kept per
fight for the boss casts window, each with the boss's HP as it began (only when its spawn
said its max: against the highest HP seen it would be points off), its own cooldown and, when
it ended early, why and when. Atiel and the Talisra of Stage 4 (2356709) spawn with one max and have
115% of it about 0.15 s later (17,544,000, then 20,175,600), which is what they're fought with:
so the max is the spawn's, or the highest HP seen since it when that's more.

- **Why a cast ended early** is the result of `0x380c` (before it went off) or `0x3806`
  (after). Over 484 boss fights of our recordings: a stagger's `0x1808` came 115 times and 3
  came 317 times, all but two within 0.14 s after the gauge broke (`0xe005` state 3). Of those
  two, one boss's gauge was never sent (an open-world one, 2400800), and one is Atiel's
  1801530 (2026-10-24), with no break at all. 2 came 219 times, each as the boss died;
  `0x10` 31 times and `0x0f` once, each as it left combat; 0 in `0x380c` 184 times, one or
  the other; `0x1813` 11 times. What the cast leaves behind can go on after a cut
  (Nayatman's 1605370 in 4 of 5).
- **A stagger** is kept from the break to the gauge's next other state. The boss's next
  cast comes in the same bundle as that state or just after it, and before it in the bundle:
  so a cast begun in a stagger's last half second isn't one made from inside it. (Casts made
  from inside: 1000009 and 1001450 at every break, Bakarma's 1804361 at 0.2 and 3.3 s,
  Siliator's 1606116, and the side casts that run on through it.) On the six bosses of the
  Nest and the Cradle the next cast came 4.9 to 5.3 s after the break in 207 of 211, and 5.8
  to 6.5 s in Valkan's other four.
- **How long a stagger lasts** is said by an effect ("Stagger") the boss puts on itself
  (`0x382a`) with the break, 0 to 0.13 s after that `0xe005`: `10000002`, or `10000052` at
  Eternal Ludra's second in normal mode. It came with all 502 breaks of our recordings, and was
  5,000 ms on every other boss (the gauge was back 5.07 to 5.22 s after the break, 401 times)
  and 10,000 ms on Ludra, in both modes (10.09 to 10.20 s, 11 times): the meter adds 0.1 s. In
  the other 90 the fight ended first.
- **What a stagger cuts goes off the screen with the cut's message** (its line, its countdown,
  its card), not with the break. Nothing came later of 122 casts cut before they went off. Of
  those cut after, some go on regardless: they are in `gamedata/boss-mechanics.json`
  (`lasting_casts`), with what Ludra casts after her first stagger (`after_stagger`: 1803000
  10.6 to 10.7 s and 1803275 20.65 to 20.75 s after the break, 9 of 9).
- **The clock** of a fight's boss times starts at the boss's own pull, if that was at most
  120 s before the first hit on it, else at that hit: whatever else was hit before doesn't
  count, nor does a boss's copy. In 63 of the 484 fights it had started on trash, or at a
  pull that came to nothing, by up to 81 s. In combat again while the fight goes on, the pull
  stays what it was; out of combat before anyone hit it, that pull is forgotten. With two
  bosses it is the first one's.
- **The boss's HP as the fight began** is the higher of its last HP before then and its first
  after: a boss that reset can be pulled again before its healing was sent. Under 99%, you
  joined late (19 of the 484).

### Hidden cubes and where you are (confirmed 2026-10-24)

| opcode   | layout | what |
| -------- | ------ | ---- |
| `0x3634` | varint entity, u8 flags, u8 desc flags, [desc 1: varint length, string], u32 object type, [2: u8], [4: u8], [8: u8, u32], [16: u8], f32 × 3 position, … | a world object came into view (Questlog's EnvObjSpawn) |
| `0x3635` | varint entity, u8 state, u8 reason, varint | it left view; reason 3 (the game's "Dead") when it was used up |

**Your keys** (confirmed 2026-11-19, a capture of logging in with 10 and opening a cube):

| opcode   | layout | what |
| -------- | ------ | ---- |
| `0x5611` | `10 02`, varint count, then an entry an item (of lengths that vary by kind); a stack's: u32 handle (new each login), `00`, 3 bytes, u32 item, u64 count, … | your bag, once as you log in |
| `0x561b` | u8 count, then per item: u8 (0 new, 1 its count changed, 2 gone), `00`, its entry as in the bag (the count the new one), 15 bytes, 2 more; a last byte | items in your bag changing |
| `0x3638`, `0x363a` | varint object, varint who, u8 / the same, 3 zero bytes, u32 the item it took | a world object being used, and used |

A hidden cube takes item 630900003 ("Key: Hidden Cube"): the item `0x363a` names in all 3
openings in our captures (two by other players), and the only one of its family in any
bag. Opening one sends the key's stack one fewer (`0x561b`, 10 to 9) 50 ms before the
cube's `0x363a`. The keys are found in both by the item's ID (with a stack's bytes around
it) and the count after it: 7 of our 17 logins have keys in the bag (10 to 15), the others
none.

Hidden cubes are objects of 19 types (Questlog's list, gold and red); a red one (1301199)
is in the Force session, 28 m from you and 66 m up. Coordinates are centimetres.

The game never sends your own movement: every `0x371a`-`0x371c` in our captures is
another player's or a mob's (and `0x371d` and the knockbacks `0x3814` too, checked 2026-10-25 against
a capture with your entity known), and party updates (`0x921c`) leave you out. What your
game sends is no help either: its messages' opcodes are spread over thousands of values a
few times each (34,905 messages in one capture), so it's encrypted. Your position is in your
`0x3633`, 164 bytes after your name, after a u16 of flags starting `0x92` (37 of 40 in our
captures; the other three have none there), so it's known only after you log in, teleport
or change zone. As Questlog does, the meter trusts it for 60 s for a cube's distance and
direction, taking north as -y.

### Other players and mobs moving (confirmed 2026-10-25)

The server sends where every player and mob in range is, never you: keyframes with a
position and deltas (about 10 a second) between them. Leads from SkeeveAN's Aion DPS
Meter notes (see [opcodes.md](opcodes.md#sources)), checked on all 25 recordings
(5.3 million messages) with our own code. Each message is: varint entity, then a flag
byte (except `0x3730`) whose bits say which optional bytes follow. Positions are
3 × f32 in cm, the world coordinates of `0x3634` and `0x3633`; velocities 3 × f32 in
cm/s; a heading is a u16 (65536 = 360°, 0 = +x, growing towards +y).

| opcode | after the flag byte | rule (bytes after the entity) |
| --- | --- | --- |
| `0x3729` | [S if f & 1], x y z, velocity, heading, [S if not f & 1] | 28 |
| `0x3728` | as `0x3729`, a byte more if f & 2 | 28 + (f >> 1 & 1) |
| `0x371e` | [byte if f & 1], x y z, heading, velocity, [byte if f & 0x14] | 27 + (f & 1) + (f & 0x14 ? 1 : 0) |
| `0x371f` | x y z, heading, velocity, [01 if f & 2] | 27 + (f >> 1 & 1) |
| `0x3724` | x y z, heading, velocity, [byte if f & 1] | 27 + (f & 1) |
| `0x372f` | x y z, direction (unit vector, 3 × f32), facing (f32), [01 if f & 2] | 29 + (f >> 1 & 1) |
| `0x371a` | a byte, [byte if f & 1], x y z, heading | |
| `0x371b`, `0x371c` | [byte if f & 1], x y z, heading, facing (u16), … | |
| `0x3730` | no flag byte: x y z, heading, facing, a byte | |
| `0x371d` | [S if f & 1], [dx if f & 2], [dy if f & 4], [dz if f & 8], heading, facing, … | |
| `0x3720` | [dx if f & 1], [dy if f & 2], dz, heading, velocity, [01 if f & 8] | 16 + (f & 1) + (f >> 1 & 1) + (f >> 3 & 1) |
| `0x3725` | [dx if f & 1], [dy if f & 2], [dz if f & 4], heading, velocity, [byte if f & 8] | 15 + bits(f & 0xf) |
| `0x372a` | [S if f & 1], [dx if f & 2], [dy if f & 4], [dz if f & 8], velocity, heading, [S] | 15 + bits(f & 0xe) + (f & 0x11 ? 1 : 0) |
| `0x372d` | [dx if f & 1], [dy if f & 2], [dz if f & 4], heading, facing (f32) | 7 + bits(f & 7) |
| `0x3732` | [dx if f & 1], [dy if f & 2], [dz if f & 4], heading, facing, [byte if f & 8] | 5 + bits(f & 0xf) |

dx, dy and dz are signed bytes in cm since the entity's last position. What fits:

- Every message of the opcodes with a rule has exactly that length (15,327 of 15,343
  for `0x371e`, all of the others).
- Keyframes are continuous: 99.99 % are within 30 m of the same entity's last position
  (all 111,435 `0x371c`, all 66,422 `0x3729` with an earlier one).
- `0x3729`'s velocity is real: the speed worked out from its positions over the reported
  speed is 1.00 (median of 66,272), and its heading is the velocity's direction (0.0°).
- The deltas between two keyframes add up to the move: within 18 cm for `0x371d`
  (median, moves of 180 cm), 28 cm for `0x3720`, 36 cm for `0x372a`.
- `0x3723` (flags, x y z, …) is a keyframe too (845 of 846 near the last position), though
  no project names it.

`0x372e` is where a skill was used: flags, skill u32, 01, x y z, direction, facing (f32),
caster u32 (the entity in 7,614 of 8,000), …, basic attacks and dodge rolls included.

### Pet souls (confirmed 2026-10-24)

| opcode   | layout | what |
| -------- | ------ | ---- |
| `0x9000` | u32, varint n, n × (u32 key, u32 pet, u32 level), varint n, n × (u32 pet, u32 souls), … | your pets and their souls toward the next level: at login, entering or leaving a dungeon and with some other moves (one came with a respawn), not on every zone change |
| `0x9009` | varint entity, u32 pet, u32 level, … | a pet summoned |
| `0x900d` | varint n, n × (u32 pet, u32 souls) | souls gained: 1 a kill (23 in our captures) |
| `0x900e` | the same | souls spent: 5 to summon a pet (with its `0x9009`) |

Names are Questlog's (RideInitData, CharRideAcquire, RideSoulPointIncrease/Decrease). A
pet's ID is the mob it comes from's kind (1091, Red Spark Ignus, from Fire Temple's first
boss). It takes 5 souls to summon, then 25 and 75 for its next two levels (Questlog's table;
the scraped pet data says "Souls to summon: 5").

### Your inventory, currencies and Abyss Points (confirmed 2026-11-28)

Worked out on our own captures (an Abyss farming run of 418 kills and an hour in town with
market trades); no other tool's notes had these. Currencies are items: Kina (Bound) is
930100001, Abyss Points 930100003, Kina 930100031, and the rest of the 9301000xx range.

| opcode | payload | what |
| --- | --- | --- |
| `0x5611` | 5 bytes (`10 02`, then a varint near the stack count, `00`), then stacks | everything you carry, at login and with each new game server (215 stacks) |
| `0x561b` | u8 n, n × (u8 what, u8 has details, a stack, details…) | stacks that changed. What: 0 added, 1 its count changed, 2 removed |
| `0xffab` | u64 points, u64 4,500,000 | your Abyss Points this week and the weekly cap, at login and with each gain (our reading of the second number) |
| `0xe273` | u8 0, u64 | a second counter, rising by twice the Abyss Points of each kill (842,439 at the start): not identified |

A stack is u64 ID (its own, kept as its count changes; its fifth and eighth bytes are 0),
u32 item, u64 count, u8, u8 (a bag and a slot, by the look of them), three zero bytes,
then a name's length and the name (a crafted piece's maker) and more by the kind of item
(a piece of gear brings its stats; a timed item its end time, u64 ms). Near the end of a
plain entry are two bytes that say why it changed, one for a gain and one for a loss
(a kill's reward 0x0b; loot 0x05; a Power Shard used 0x16; a soul used 0x26; at the trade
broker 0x1a a listing, 0x1b Kina paid, 0x1c a sale's Kina collected, 0x1d a bought item):
seen, and relied on only for the broker's trades (below). A plain entry's tail after the
stack is 12 to 14 bytes, all zero but that reason. A timed item's tail is as short but
holds its end time (a varint) before the reason, so 6 to 8 of its bytes are not zero; one
with more details (gear) is longer, and where its reason sits isn't settled. Nor is a lone
nonzero byte always a reason: long lists (20 entries and more) have tails holding only
0x10, 0x40, 0x80, 0xa0, 0x1f or 0x3f, flags of some kind. The meter reads a reason only
from a tail of 16 bytes or fewer with one nonzero byte, so a bag change of one timed item
or one piece of gear has no reason it reads.

What follows a stack varies in length and isn't read: stacks are found by shape (the ID's
two zero bytes, a nine-digit item, a count under 2^40, the three zeros). That finds
exactly the n stacks each of 2,961 `0x561b` messages says it has, gear and crafted
pieces among them.

Checked three ways. Over the Abyss run the Abyss Points stack rose by 36,485, and so
did `0xffab`, kill for kill. A kill sends, in order: `0xe273`, `0xffab`, the Kina (Bound)
stack, the Abyss Points stack, then any loot (a soul is added and removed a tenth of a
second later, as it goes to the pet). And the counts the town capture ends with are the
ones the Abyss capture's `0x5611` opens with (Abyss Points 1,541; Kina (Bound)
3,140,602; Kina 11,522,489).

Each attack also takes one Power Shard (533460001) off its stack while shards are on.

### Your trades at the trade broker (confirmed 2026-12-19)

The game's connection carries your own broker trades, and nothing else of the broker: no
message in any of our recordings holds a list of other players' items with prices (every
message was searched for item IDs), and the broker browsed in the 2026-10-24 recording
brought nothing new to it; its searches and prices most likely ride the game's HTTPS
connections, which can't be read. Worked out on that recording
(an hour in town, game connections 095, 292 and 373: ten listings, six sales, six
collections, two purchases, all by one character):

| opcode | payload | what |
| --- | --- | --- |
| `0xe265` | u16 0, u8 36, ID (36 bytes), 41 zero bytes, u16 where | a listing registered (82 bytes, 10; 12 with December's) |
| `0xe26e` | u8 36, ID, u32 item, u64 count, u16 | one of your listings sold, sent when it happens (51 bytes, 6) |
| `0xe270` | u16 0, u8 36, ID, u16 where | a sale's Kina collected (41 bytes, 6; 8 with December's) |
| `0xe26d` | u16 0, u8 36, ID, 12 zero bytes, u16 | you bought a listing (53 bytes, 2) |
| `0xe262` | u8 7, u8 n (4), n × (u8 a, u8 a, i64 0, i64 limit, i64 ms), i64 ms, u32 5 | a status block, at every login and with broker use (118 bytes, 89) |
| `0xe261` | u16 0 | right after some `0xe262` (30) |

Sure: every ID is a GUID as uppercase text (8-4-4-4-12 hex digits, version 4); a sale's
ID is its listing's (6 of 6), with the item and count the listing took from the bag (6 of
6); every message of the four reads to its last byte in these shapes. Not known: the 41
and 12 zero bytes. The last u16 was 0x30d7 (12503) in all 24, and recordings of
2026-12-20 and 21 (Season 2, the same server, Triniel: 2503) show what it is in a listing
and a collection: 12503 for one on the server's own market, 70 for one on the new World
Market. So a listing's is where it went: 12503 for server 2503's own market (11 of 11, all
on that one server), 70 for the World Market (1 of 1); and a collection's is the market it
paid out on, the same values: on 2026-12-21 the World Market's sale was collected with 70
and the server market's, 17 s later, with 12503 (each paying that market's share, below),
and October's six end 12503. That 12503 is 10,000 and the server's ID is a guess until
another server's is recorded; the meter reads any 11,000 to 19,999 so, and the window
marks another server's as a guess. With no World Market sale or purchase recorded (all 8
of theirs end 12503, on the server's market), a sale's and a purchase's last u16 isn't
read. The leading u16 is 0 in all 22 replies (`0xe265`, `0xe270` and `0xe26d`; a sale has
none): a refusal may set it, so the meter reads only 0.

None carries a price. The Kina is in the bag change (`0x561b`) beside each, told by its
reason byte:

- a listing: one bag change 0 to 104 ms before the `0xe265` removes the whole stack and
  takes the fee, both entries reason 0x1a (12 of 12; fees 79 to 84,000). In October the
  fee came from Kina (930100031, 10 of 10), but no bound Kina was carried at any of
  them (nor at the two purchases), so October says nothing about which kind the game
  spends first; in December from bound Kina (930100001, 2 of 2), with tradeable Kina
  carried and untouched (the game's top bar shows tradeable Kina and a total with bound
  Kina, and the total fell by the 79 fee). The meter counts both as Kina, summing their
  changes. A broker fee bigger than the bound Kina hasn't been recorded; three other
  October payments (reasons 0x48 and 0x4e) that were bigger used up the bound Kina and
  took the rest from Kina in the one bag change, both entries the same reason: the shape
  the sum reads;
- a sale: no bag change;
- a collection: each `0xe270` is followed 46 to 104 ms later by Kina rising, reason 0x1c,
  before the next `0xe270` (8 of 8; four collected in one go 0.3 s apart in October; on
  2026-12-21 48 and 50 ms after, tradeable Kina, 930100031);
- a purchase: Kina falls (0x1b) 95 to 98 ms before the `0xe26d`, and the item is added
  (0x1d) 50 to 54 ms after it (2 of 2: one Superior Soulstone for 720,000, another for
  749,998).

No other bag change in any recording has reasons 0x1a to 0x1d. A collection's ID is no
listing's or sale's (0 of 8), and four sales were collected in one go, newest first, so
which sale a collection's Kina is for isn't in the messages. Nor need its sale have come
as a message: December's two listings sold while the game was closed (the game's
Settlement screen gave their sale times as 12/21 00:15 and 03:03), and no `0xe26e` came
at the next login or after, up to their collection. It can be worked out: every sold
listing's fee in October (6 of 6) is 2 % of a price, rounded down, whose 90 % is one
collection's Kina (a 10 % cut on sales), rounded down or rounded up alike (each of the six
fits either, so how the payout rounds isn't shown), each fee fitting exactly one
collection of the six; the four unsold listings' fees (1,162 to 14,392) have no
collection, and fit none of the six. A 4,200,000 listing, for one, cost 84,000 and
brought 3,780,000. December shows it per market: the game's Settlement screens, just
before collecting, gave the sale price and the settlement amount, 3,990 and 3,591 on the
server's own market (exactly 90 %, "Current Tax Rate 10%"), 7,490 and 5,992 on the World
Market (exactly 80 %, "Current Tax Rate 20%"); both fees were 2 % of the price, rounded
down (79 and 149). So a collection's Kina is the price less its market's tax: 10 % on a
server's own market (7 of 7), 20 % on the World Market (1 of 1). How either market rounds
the payout isn't shown (December's two were exact, October's six fit rounding down or up),
so the prices worked back take both (`trades::sale_prices`: 3,989 to 3,991 for December's
3,591, 7,489 to 7,491 for its 5,992), and the game calls the rate the current one, so it
may change. That is our reading, not the game's word. The market window uses it to guess
which listing a collection is for (only on the collection's own market, by its share, and
only when nothing it can't check could be the one: see the guide) and the price that works
out to; the meter itself never pairs them.

The status block's four i64 values were 0 in all 89 blocks (nine recordings, October to
December), before and after the listings and sales; the first entry's limit is 500,000,000
and the others' -1; the last time is a day or more before the entries'. The entries'
times are not fixed: in the 2026-10-24 recording all four hold the same time, one per game
connection (about when it began), until the first purchase; from then on entry 3's stays
at the time it had when you bought, while entries 2 and 5 move on with each connection,
and from the first listing on, entry 4's stays at the time it had then (50 of its 64
blocks have entries' times that differ). So two of its times follow your trades (per-kind
start times of some kind, by the look of it), but it holds no count of them. This is
unexplained: read nothing from it. `packet-lab trades` counts the blocks whose entries'
times differ.

Not seen: a listing cancelled or running out (the four unsold listings' items never came
back during the recording), a refused request, a sale or purchase on the World Market,
and in Season 2 a sale message or a purchase (its status block is laid out as in
October); a payout that shows how it rounds on either market, and a tax rate other than
10 % and 20 %. Searching both markets in the December recording brought no message
of a new type and no price in over the game's connection (what the game sends is
encrypted, so its side can't be checked). Nor whether a sale reaches you on another
character than the one that listed it.

The meter puts them together (`meter_core::trades`): a broker message takes a bag change
waiting for it only when exactly one is, within a second; with none, or two at once, its
event comes without the item, count or Kina it would have given, never with a guess. Nor
does it pair one within a second of another of its kind going without its partner (it
waited too long, or wasn't alone): the bag change could be that one's, come late.
`packet-lab trades <recording>...` lists every trade as the meter reads it (where each
listing went and each collection paid out, which listings' fees a collection fits on its
market, and the price that works out to; several recordings are read as one run), and
counts the status blocks.

### The Duty Mission board and the daily reset (confirmed 2026-12-19)

`0x8d1c` is a character's Duty Mission board (Journal > Duty), sent at login and on every
connection to a map server (each zone change), 3.8 to 8.7 s before the self spawn
(`0x3633`) of the character it belongs to:

| part | layout | what |
| --- | --- | --- |
| head | u32, u32 | 0, 0 in 42 boards; 4, 5 in one: not known |
| | varint n | missions on the board (15, or 19) |
| mission | u32 slot, u32 mission, u64 seq, u8 state, u8 k | slot: the board's numbering, rising per character; mission 2302011-2302166 (no names in our data); state 1, or 4 with a nonzero seq |
| reward (k of them, always 5) | u32 item, varint count, u8 0, u64 weight | items named in `gamedata/items.json` (Kina (Bound), Key: Hidden Cube (Bound), …); weights always 100, 50, 33, 25 and 10 million, in that order (a chance or a tier) |
| tail | u64 ms, u8 0, u64 ms | the same time twice: when the game drew the board's offers |

All 43 boards in our recordings (nine sessions, 649 missions) read to their last byte this
way, and every stamp is exactly 07:00:00.000 UTC (2026-10-04, 10-06, 10-18 and 12-11):
the game's daily reset is 07:00 UTC (16:00 in Korea). The hunting Kina counter below fell
from 1,457 to 11 between 06:41 and 12:04 UTC on 2026-10-23, the same reset. A board keeps
its stamp until the game draws new offers: one character's kept the same 15 offers and the
2026-10-18 stamp in every login up to 2026-12-18. The board with head 4, 5 had five missions
in state 4, the five that login's quest log (`0x8d09`) held, so state 4 may be "taken"
rather than "done"; no recording has a mission done, and no message after login carries
the board's slots or missions again. So the meter reads a board only when every byte of it
fits and both stamps agree, keeps the head raw, and counts nothing done from it: the
checklist's Duty Missions are ticked by hand, and it shows when each character's board
was last drawn. Like the ticket list, the board waits for the next self spawn and goes to
whoever spawned (a character switch on 2026-10-24 gave the alt its own board, stamped
10-04, while the main's kept 10-18). `packet-lab duty <recordings>` lists each board,
whether it read, its stamp and whose it went to.

The `0xffXX` counters near it move with patches and aren't read: in October `0xffa5` (at
login and each zone change) and `0xffa6` (as it rose) carried u64 Kina from hunting today
and u64 the server's time, each rise the Kina (item 930100031) of the next `0x561b`, 11 of
11, raid and quest Kina not counted; in Season 2 the same counter is `0xffa6`, always 0,
and the weekly Abyss Points are `0xffac` (cap 6,000,000).

### World events: the Dimensional Invasion (confirmed 2026-12-19)

`0x6001` is one world event changing: its entry opening, its fight starting, or it being
over. `0x6000` is every event on now, sent on each new connection (world and instance
servers alike). Times are ms since 1970 on the server's clock:

| message | layout | what |
| --- | --- | --- |
| `0x6001` on | u8 3, varint event, u8 state, u64 cycle, u64 from, u64 to | state 1 while its entry is open, 2 while it runs; when this time round began (its entry opening), and the state's start and end |
| `0x6001` over | u8 0, varint event, u8 0, u64 4102412400000 | the time is 2100-01-01 00:00 in Korea: never |
| `0x6000` | u8 n, n × the "on" shape above | `00` when none is on |

Every one of the 326 `0x6001` (221 on, 105 over) and 43 `0x6000` in our recordings (29
sessions, all their game connections, 2026-10-18 to 2026-12-18) reads to its last byte in
these shapes, and so do the 2 `0x6000` and 2 `0x6001` of the two rebuilt sessions of
2026-10-22 (an invasion's entry and fight at 10:30 UTC).

The invasions are events 220101, 220201 and 220301. Their entry (state 1) arrives at
hh:29:59 to hh:30:01 by the PC's clock, from hh:30:01 to hh:30:02 by the server's (about
2 s ahead), and lasts exactly 180 s; the fight (state 2) lasts 600 s, and "over" comes at
hh:43, as the guides have it (every hour at :30, three minutes to enter, ten to fight).
220301 is Incursion of the Spirits: twice during it (2026-10-23 15:30 and 18:30 UTC) the
player went to its map (510028) and fought its spirits and its boss, Grandios. Which of
220101 and 220201 is Beritra Air Raid and which Accursed Sword isn't known: nobody entered
either in a recording. An invasion came in 6 of the 10 hours at :30 those 29 sessions
cover; the other 4 had none (three times out in the open world, one of them in Season 2,
and once in a dungeon), and whether none opened then or the game didn't say isn't known.
Nothing about the coming invasion arrives before hh:29:59, and no message has its name in
text.

The other events: 210101 to 210901 in October and 211001 and 211301 in Season 2 at the top
of the hour (state 1 for 180 s, state 2 for 150 to 312 s), most likely the Shugo
Festival's kinds; and 300002 at :10 and :40 since Season 2 (180 s, then 1200 s). Neither
is named. Joining an event has messages of its own, not read: `0x6008` (`00 00` and the
event), `0x6004` (the participants), `0x6005` (one joining) and `0x6006` (one leaving).

The meter keeps the events on (`meter_core::worldevents`): a `0x6000` replaces them, a
`0x6001` adds, changes or ends one. The overlay's invasion alert as it starts waits for
the game's state 1 (settings → invasions from the game), and the timer pins and world
timers show the entry's time from it. `packet-lab events <recordings>` lists every event
message, whether it read, and what the meter holds after it.

### Classes (confirmed)

The first two digits of a player's skill IDs give the class: 11 Gladiator, 12 Templar,
13 Assassin, 14 Ranger, 15 Sorcerer, 16 Elementalist, 17 Cleric, 18 Chanter, 19 Brawler (Season 2; "Fighter" in the Korean data).
(30xxxxxx are Theostone item effects, not a class.)

### Other messages (from NOIA2, not yet used)

- `0x3656`: your combat power (u32 after the opcode).
- `0x9101`: field boss timers. Sent about every 1.2 s while the world map is open, and not once it's closed (runs of 2 to 40 s in our captures), so it also says when the map is open (checked 2026-10-25). `0x910c` comes with it at the same pace. No other menu sends anything while it's open: a recording opening the inventory, character, skills, Daevanion, journal, shop, settings, pets, wings, enhancement and crafting in turn (2026-10-25) has no message tied to any of them.
- `0x3822`: your uses of a skill that has several (read now: see the casts, `0x3802`).

### Permanent character ID (guess)

`58 de 03 00` (u32 253528) followed by `00 00 00 c7 09` sits right before
"Testmainchar" in several messages (`0x8a05`, `0x8d57`, party lists). It looks like a
character ID that survives logins, and `c7 09` may be a server ID.

The training dummy was 37109 in these sessions; it was already loaded before every
capture, so its spawn message hasn't been seen.

### Not entity data

- `0x9701`: party-finder listings (post titles, leader names). No entity IDs.

### Party and group rosters

Used for the meter's *party* scope. Members are listed by name and a longer-lived
character ID (u32), not by entity ID, so the meter matches them to rows by name.

| opcode   | what                                                  |
| -------- | ----------------------------------------------------- |
| `0x9200` | your party's full roster, resent on most joins/leaves |
| `0x920d` | one member joining your party: a party roster entry (Questlog's PartyAddMember; confirmed 2026-10-24, two joined this way with no new roster) |
| `0x9222` | a party member back online: the same (Questlog's PartyReconnectMember) |
| `0x9213` | you left the party: u16 result (only 0 means you left; Questlog's PartyLeave) |
| `0x9702` | a cross-server group's full roster (expeditions)      |
| `0x970b` | one member joining that group                         |
| `0x972d` | the group's leader moved a member to another slot: u8 2, then the two slots that changed (2026-11-20, below) |
| `0x971d` | you left the group: u16 result (the same)             |
| `0x971e` | a member left the group: u32 character ID, `00 00`, u16 server |
| `0x9221` | a member left the party (same layout)                 |
| `0x9716` | a group member readied up or stopped: character ID, `00 00`, server, u8 ready |
| `0x9715` | you readied up or stopped: `00 00`, u8 ready          |
| `0x9211` | the party's leader changed: character ID, `00 00`, server (Vakron: to us near the end) |
| `0x921f` | the party broke up: u8 reason (Vakron's end: 8)       |
| `0x972a` | the party finder group removed you: u8 reason (the expedition capture) |
| `0x9219` | you were kicked from the party: u8 by vote (Questlog's list; not captured yet) |
| `0x931f` | you left the party: u64 party, u8 reason (3 leaving after an expedition's run, with `0x971d`; confirmed 2026-10-23) |
| `0x961a`, `0x962e` | the Force (a 20-player raid group) broke up; you left it (Questlog's list; not captured yet). No `0x96xx` Force message is in any capture yet: we haven't been in a Force, and expeditions are the party finder's `0x97xx` groups |

Each member entry: `u32 character ID`, `00 00`, `u16 server ID` (1501..2507 seen), `u8
length`, UTF-8 name, then level, class, legion name and other fields. In group rosters
(`0x9702`, `0x970b`) two bytes come first: flags (`0x0c` always, `0x02` ready, `0x10`
inside the dungeon) and the slot (1 = the leader, who starts rather than readies).
A group roster's header (2026-11-20): u32 group ID, u8 length and the room's title, **u8
slots** (5 for an expedition's group, 10 for a Sanctuary's room: two parties, slots 1 to 5
and 6 to 10), u32 map, 2 bytes, the leader's ID and server, 3 bytes, u8 entries. Every
slot has an entry: an empty one is 36 bytes with `00` for its flags. So a room is known
from its first roster, with only its first party's slots taken too.

The leader moving a member (`0x972d`, a Ludra room, 2026-11-20: eight moves) sends the
two slots that changed, as roster entries: the member with their new slot and the empty
slot they left, or both members of a swap. **No roster follows** (the next came 62 s
later, and agreed): without it the meter kept everyone in their old slot, six in a party
of five. In the same capture `0x9719` (character ID, server, u8 1) came just before a
roster with a new leader in slot 1, twice: the group's leader changing (not used: the
roster says it).

Your own party's messages keep coming while you're in a party-finder group (`0x9200`, and
`0x9222` as a party member changes maps): a member of your party isn't in the group for
that, so `0x920d` and `0x9222` are left out while the list is a group's.

Seen in the Vakron capture's party finder: vexo07, MIRO and Sandrel readied (MIRO
unreadied and readied again) by `0x9716`, ours by `0x9715`, and vexo07 leaving at the end
by `0x971e` and `0x9221` together. A kick hasn't been captured; the meter takes
`0x9219` and `0x972a`, and `0x9221`/`0x971e` with your own character ID, as you being removed. Entries aren't at
fixed offsets, so the meter scans for that shape (`entities::parse_roster`).

After the name, **group** rosters (`0x9702`) have: u32 (not the class), u32 level, u32
**gear score**, the server again (one entry had an extra byte first), 3 bytes, u32 **combat
power**. **Party** rosters (`0x9200`) have HP, MP, the map, a position and the legion name
first, then u32 level, u32 0, u32 gear score, u32 combat power (one entry of five had 8
more bytes before combat power). Checked against the game for our character (gear score
2,023, combat power 88.27K) in the Vakron Sky Island capture.

`0x921c` (**a member's update**, resent every few seconds, never for you):

```text
u32     character ID
00 00
u16     server
u32     (not the class)
12 B    zeros
12 B    position (3 floats)
u32     level
u32
u32     gear score
u8      length, then the legion name (0: none)
u32     (0 or 1)
u8
u32     combat power
```

All 1,333 in the Vakron capture parse this way and match the roster's numbers. Seen in the
"joining a party and leaving a party" capture (5 → 4 members, leave, rejoin with a new
member, leave) and in the expedition capture (several groups joined and left). A `0x9702`
without your own name is someone else's group and is ignored.

## Combat power in spawns (confirmed)

- **`0x3645`** (a player comes into view): their combat power is a u64 just before the
  end, then a byte (how they died) and maybe one more. Its last flag is a bit in an
  earlier flag byte when one has a bit free, else a byte of its own, so the u64 is 9 or
  10 bytes from the end. On our captures (2026-11-07, the Abyss; 2026-11-13, the Ludra
  raid; 46,526 spawns): one of the two reads is a combat power in all but 2; both are in
  279, each the other shifted a byte, and the one between 40,000 and 2,000,000 is right
  (the party roster agrees).
- **`0x3633`** (you): your combat power is a u64 81 bytes from the end, then your highest
  (a u64, never lower): 115 of 118; the other 3 read as nothing.

The field's place came from Questlog (its CharAppear_NT and MyCharAppear_NT); the offsets
and checks are ours.

## HP: opcode `0x8d00` (confirmed)

NOIA2's notes call this "remaining HP of an entity". Worked out again from our captures:

```text
varint  entity
u8      mask
[0x01]  u8 n, n × (u8 stat, u32 value)     on you: each value's max is its stat + 7:
                                           1 MP (max 8); 3 stamina (max 10); 6 flight power
                                           (max 13), both in hundredths of what's shown;
                                           4 (max 11) and 5 (max 12) unknown (2026-11-08).
                                           Only changes are sent: entering a zone sends
                                           the maxes but not a full stamina or flight
                                           power (the Abyss, 2026-11-07: the first values
                                           after are drops from the max)
[0x02]  u8 n, n × (u8 stat, u64 value)     stat 0 = current HP; stat 7 = your max HP
```

All 11,377 messages in the 19 captures parse to the last byte with this layout (mask
`0x02` 10,329, `0x01` 1,019, `0x03` 29). Sent for every entity in view whose stats change:
mobs, training dummies, other players and you. `packet-lab hp <session>` walks a capture
and compares each entity's HP drops with the damage (`0x3804` and `0x3805`, heals left
out) that landed on it in between; `--on <entity>` lists them.

- **Players** lose exactly the damage dealt: 97 drops in the captures match the hits
  1:1 (e.g. you in test D, hit for 435, 490, 386 by mobs).
- **Mobs and dummies** lose **4.5 HP per point of damage shown**. Test D, mob 47144:

  | hit | HP before → after | fell |
  |---|---|---|
  | 402 | 115,448 → 113,639 | 1,809 = 4.5 × 402 |
  | 2,626 | 113,639 → 101,818 | 11,821 (4.5 × 2,626 = 11,817) |
  | 3,130 | 101,818 → 87,733 | 14,085 = 4.5 × 3,130 |
  | 1,400 | 68,505 → 62,205 | 6,300 = 4.5 × 1,400 |
  | 2,752 (the kill) | 2,899 → 0 | 2,899 (overkill) |

  Across the 84 mobs that died in our captures, 749 of their 895 HP drops are 4.5× the
  damage within 0.5%, and 84 more are the killing blow (overkill). The other 62 haven't
  been looked at one by one. Damage values themselves match the game's numbers (see
  above), so it's HP that's in other units; the meter only shows the fraction of max HP.
- **HP reaches 0 when a mob dies**: 88 entities in our captures: 85 mobs in test D, test E
  and the zone change capture, and 3 small objects with 6 HP in the party capture (hit for
  1 each, and their HP fell 1 at a time to 0).
- **Training dummies** have 119,700 max, never go below 1, and jump back to 119,700 soon
  after reaching it, so their HP line is a sawtooth.
- **Max HP** isn't in this message. It's in the mob's spawn (`0x3641`, above): mob 31865
  spawned at 119,700 of 119,700, and its first `0x8d00`, after a 556 hit, said 117,198
  = 119,700 − 4.5 × 556. For anything without a spawn, the meter uses the highest HP seen.
- **A Brawler's Rage** (Season 2) is your u32 stat 2, sent for you alone and only as it
  changes (two Brawlers' recordings of 2026-12-18: 509 and 338 values; it never moves for
  the class 13, 14 and 18 players recorded, and one Chanter had it at 0 a few times, always
  with stat 4 at 0 and stat 5 at 100,000). Out of a fight it comes back 100 every 3 s up to
  a cap, 1,250 for one Brawler and 1,275 for the other (likely a passive adding 25), the
  last step short. In Rampage it drains about 90 a second, 12 back a hit, and reaches 0 as
  the Rampage effects on you (family 1913: 191301301, 191301501, 191300003, with no set
  length) end; Rampage can start below full (659 → 559 → 759), and at full the cast takes
  100 and gives it back (1,250 → 1,150 → 1,250 within 50 ms). Full Force halves it (1,249 →
  625), Ferocity fills it to the cap (643 → 1,250). Its max should be stat 9 (the
  stat-plus-7 rule) but is inferred: no recording has a Brawler entering a zone, when the
  maxes are sent, and no message carries 1,250 or 1,275 as a max. Until it comes, the
  vitals arcs' Rage arc fills by the highest Rage seen, never less than 1,250. A stat 9 is
  taken for the max only from 1,000 to 2,000 and not under a Rage seen, and the arc shows
  no max either way (`meter_core::rage`).

## Buffs and debuffs: opcodes `0x382a` / `0x382b` / `0x382c` (confirmed)

```text
entry:  u8 kind          0x13 (has a skill) or 0x11 (no skill: system effects)
        varint instance  one application on one target
        u32 effect       9 digits starting with the skill family (Recuperation 181200101)
        u64 duration_ms
        u64 ends_ms      when it ends by the server's clock, ms since the Unix epoch
        varint source    who applied it
        u8
        [0x13] u32 skill
        …                tail of varying length

0x382a  apply:        varint target, varint count (always 1 so far), entry
0x382b  still active: varint target, entry      (about once a second per long effect)
0x382c  removed:      varint target, varint count, then per effect
                      00 varint instance u8 reason
                   or 07 varint instance u8 reason varint remover u32 skill u32
```

Evidence from the live tests (`packet-lab buffs <session> --on <entity>`):

- Recuperation (8 s, self) ×3 (`…185504`): each apply has `duration 8000`, and a remove
  for the same instance arrives 8.0–8.1 s later. Each cast also applies a 200 ms effect.
- Earth's Promise (5 s debuff on the dummy, `…185747`): spans of 4.9–5.1 s, `duration
  5000`. Another Chanter was hitting the same dummy: their applications show their
  entity as `source`, and yours didn't land while theirs was up (same debuff, one at a
  time).
- A buff cast again while it's on is told by a still-active message for the same
  instance with a later `ends_ms`. Its `duration_ms` is counted from when the effect was
  first applied (a 30 s buff recast 13.6 s in: `43600`) or from the message itself (a
  Ranger's 15 s buff recast 9.65 s in: `15000`, removed 15.0 s later), and one effect is
  told both ways. So the meter goes by the end: the effect lasts longer by as much as
  `ends_ms` moved. In an apply, `ends_ms − duration_ms` is the server's time: it differs
  from the capture's by the same amount, to a tenth of a second, through a recording.

### Effect IDs and names

An effect ID is the ID of the skill behind it with one more digit: Recuperation's
`18120010` gives `181200101`; Theostone skill `3001015` gives `30010151`. That's how
effects without a skill (kind `0x11`, e.g. `183300071`, family 1833 Marchutan's Wrath)
get a name. Theostone skills arrive as 7 digits (`3001013`, `3001015`, `3001016` seen in
our captures), but the game data lists them by their effect ID (`30010151` "Theostone:
Santras's Secret"): in `…190034`, skill `3001015` applied effect `30010151` on 20644.
Short IDs like `231` are system effects with no name.

**One buff, several IDs.** A player's effect's tens and hundreds digits (its skill's last
two) change with the caster's build: two Clerics' Light of Regeneration came as
`170901201` and `170901401` in one fight, and Undefeated Mantra as `181900401` on the
Chanter and `181900411` on the others. The same digits also tell a skill's parts apart:
Protection Circle puts up `187300011` (the circle), `187300021` (Divine Barrier) and
`187300031` (Noble Protective Shield), which the game data names apart, and an endless
`187300001` with no skill and no name on its caster. So the buff uptime counts effects as
one buff only when they differ in those digits alone and are named alike (their own name,
else the skill they came with). The last digit is a skill's part, but not always: a
second Fury cast in one fight came as `127800012` after `127800011`, from the same skill
`12780001`, named alike and 20 s both times (Insulting Roar's `127700071` and `…072`
likewise, 5 s), while Rage Burst's `113900071` (10 s) and `113900072` (0.5 s) are one
skill's two parts. So IDs that differ only in the last digit count as one when they came
with the same skill, are named alike and usually last about as long (within twice: a
renewal stretches a span); with no length to go by they stay apart.

**Buffs at death.** Most buffs end at a death: in a Season 2 fight, every Undefeated
Mantra span on a player who died four times ended at a death, to the millisecond, and a
new one began after the revive. Not all: Experienced Counterstrike (`117800071`, 20 s,
party-wide) stayed on a Gladiator through two deaths of 4.8 and 5.9 s and ran its length.
So a buff's share of a player's time alive leaves the time dead out of both.

**Back without a revive.** Not every way back from a death sends a revive: in Season 2
recordings, players who went back to the start came back with effects on themselves
(`10002`, 5 s, then the endless `19000001` "Still Air" and `19000075`) or were seen to
Dodge (`200`), and no revive came. Every revive came with an effect of the player's own,
`10003` (3 s), at that moment. So a death lasts until the revive, the first effect the
player puts on themselves more than a second after it (one that goes off as they fall
comes 50 to 100 ms after), or their next death, whichever is first.

### Stacks: an Assassin's Insignia (confirmed 2026-12-19)

Insignia (`130000011`) stacks to 5, and each stack is an instance of its own: every hit
that engraves one is an apply with a new instance, and in the same instant a
still-active message for every instance already on, with the same new `ends_ms`, so the
stacks always end together. At 5 a hit adds no instance: all five are told again.
Insignia Explosion (hits of skill `1313xxxx`, its last digits by the specialties picked)
is followed by a remove of all five, or of three with the specialty that keeps two
(`13130030`). Left alone they are removed about 0.05 s after their end. The `u8` after
the source is not a count: it is 1 on every Insignia, so the stacks are the instances
still on.

In Season 2 (December's recordings) the stacks are on the Assassin, from the Assassin,
for 15 s: all 536 instances in a party session and a guild mate's own recording (4
Assassins in each). In Season 1 (October's) they were on the target, for 10 s, and a boss could
carry two Assassins' at once. Bloodlust (`130000021`, a 7 s buff, often two or three at
once) and an endless effect without a skill (`130000001`) share Insignia's first eight
digits; they are other effects, and an action bar keeps the three apart.

An action bar counts your stacks as your instances still on that were last told with
the newest (within 0.5 s), at most 5: one left from a missed remove isn't told again,
and a sixth is only a moment's overlap (a hit applied in the same instant as the
explosion's remove, before it). They end with the first of them to end: an instance
first seen still active (on before the meter started) can be told with its length from
when it was first applied, which put it up to 9 s past the rest in a recording that
started mid-fight. Over three Season 2 recordings, sampled every 0.25 s (about 4,000
samples), the count was never above 5, always the number of instances on, and the time
left never over 15 s.

### Why an effect went, and cleanses (confirmed 2026-12-19)

A removal's `u8` is why the effect went, and a `07` entry is one a skill took off: it
names who cast the skill (`remover`) and the skill as cast (specialties and all). Its
last `u32` looks like the remover's own effect (`1712001012` with Radiant Recovery
`17120130`); nothing uses it. Over our 66 recorded game flows (`packet-lab cleanses`, the
rebuilt sessions included):

| reason | what it is |
| --- | --- |
| 1 | ran out: all 3,452 with a set end in the Season 2 party recording went within 0.4 s of it |
| 11 | taken off by a skill: always a `07` entry, and every `07` entry has it (in every flow) |
| 16 | replaced by a new application: 1,209 of 1,238 and 1,787 of 1,806 were applied again to the same target within 150 ms (two October recordings) |
| 0, 3–9, 12, 13, 15, 19 | seen, not known (7 is mostly near the end; 5 on effects with no end; 19 early, not a re-application) |

Skills that take effects off: a Chanter's stacks used up (`1873`), an Assassin's Insignia
exploded (`1313`), an Elementalist's Element stacks, a Defiance breaking its caster's own
stun (`1126`, `1724`, `1820`…), mobs' skills, and the cleanses. A cleanse is a `07`
removal whose skill is one: Radiant Recovery (`1712`), Absolution (`1729`) and
Recuperation (`1812`), which skill-details mark "Cleansing", and Healing Light (`1710`)
with its specialty "50% chance to remove 1 debuff". The removal comes on the one cleansed
(the caster and party members alike), naming the caster. 462 removals by a cleanse
skill, in October's recordings and one of December's (Season 2, 13 by Recuperation):
every one a debuff, 16 effects in all (`gamedata/cleansable.json`): the common statuses
Burn, Poison, Bleed, Stun, Slow, Knockdown and Flight Disabled (`12000xxx`), a boss's Stun
(`16045601`), and enemies' Wave Blow and Earth's Promise in PvP. Benevolence's,
Healing Touch's and Lumiel's Authority's cleanses (by their text) were never seen.

Nothing says which debuffs a cleanse can take off: `effects.json` has no type or dispel
field, and the apply's tail is the same shape for a status and a boss's debuff (after
the source a `u8` level, 1 for mobs, then a `u8` and three `f32` where it was applied).
Of several debuffs, which one "removes 1 debuff" takes is not known either. Most cleanse
casts take nothing off (Radiant Recovery 127 of 533, Recuperation 88 of 551 in October's
recordings): they're heals first.

Your own position is never sent (see "Hidden cubes and where you are"), so a cleanse's
40 m range can't be told against you.

## The Black Cloud Merchant: opcode `0x5691` (confirmed 2026-11-14)

The game's black market: a shop in the H menu whose offers are different for each
character and change every hour, on the hour UTC. Opening one of its pages sends it
(Questlog's RandomShopInfo_NT, which gave the field names):

```text
u8 page (201 Special, 204 Pets, 203 Skins), u8 n, n × offer,
i64 next refresh (ms since 1970), i32 refreshes bought this hour
offer = u32 slot, u32 item, i64 count, u8 discount step, u8 currency,
        i64 price, i64 discounted price, flag discounted, flag sold out
```

**Flags are bits.** The first flag takes a whole byte where it falls, and the next seven
flags go in that byte's bits, wherever they come; the ninth takes a new byte. With two
flags an offer, ten offers' flags are three bytes: after the 1st, 5th and 9th offers. All
three pages in our capture (10 offers each, 357 bytes) read to the last byte this way.

Discount steps 0 to 3 are 10, 20, 30 and 50 % off; currency 93 is Kinah (every offer
seen). The items are the game's item IDs: pets 534760xxx ("Pet: Fungie"), skins
5357xxxxx to 5360xxxxx (the Brawler's Fists from 535711131 on). Opening a page also sends `0x5693` (u16 0, u8 page).

The skins you own come at login in `0x8d5b` (Questlog's SkinInfo_NT: varint n, n × (u32
skin, u16 count, u16 instances), then totals by kind), and each one unlocked (or counted
again) since in `0x8d5c` (the same list, then its kind's total). Your wings come at login
in `0x5672` (WingList_NT: varint n, n × (u32 wing, u8 enchant level)), by the wing IDs of
the wing data.

Your Pantheon's decorations (artworks, statues, colossi) come at login in `0x8aaf` (Questlog's AgitDecoList_NT: varint n, n × (u32 decoration, u8 Pantheon slot)), slot 0 for one you have but haven't placed. Decoration IDs are the game's, as in Aion DPS Meter's `pantheon.json` (1023 Statue: Asahr's Mirror, 5014 Colossus: Warden Santras).

A skin ID is its kind, the art's set number and its slot: `1 0SSS 1TT` a weapon (TT as in
its gear's item ID 11TT…: 01 greatsword, 02 longsword, 03 dagger, 04 bow, 05 spellbook, 06
orb, 07 mace, 08 staff, 09 the Brawler's fist since Season 2), `3 0SSS 1PP` armour (21PP…: 01 breastplate, 02 greaves, 03 helm,
04 pauldrons, 05 gloves, 06 boots, 07 cloak), `4 0SSS VPP` armour with named art, `5 0SSS
101` earrings and `5 0SSS 103` a necklace. The set number is the four digits in the item's
icon name (`Icon_GM_0063_T03_Helmet`: 63). Looting the Strange Karma Bow (110450035,
`Icon_WP_BW_0014_T03`) unlocked 10014104, and its helm (210360027,
`Icon_GM_0063_T03_Helmet`) 30063103, on 2026-10-26; every weapon, armour and accessory skin
one character had (201 of 217) is named this way. The earrings and necklace numbers were checked in
game (a Verdant Leaf necklace, 50005103). `7 0SSS 101` is eyewear (Pixel Glasses,
`Icon_DECO_EW_0007`: 70007101), `7 0SSS 103` a shoulder piece (Urd's Squirrel: 70001103) and
so `7 0SSS 102` facewear, the third such slot our skin items have.

An outfit (a "Set" skin item) has no ID of its own in these lists: it is its pieces' skins,
which share their first six digits, kind, set number and variant (Sharp Slim-Fit Suit:
40089201, 202, 205 and 206, so 400892). One whose icon has a number is `3 0SSS 1`, with all
seven armour slots: of our 102 such items, 99 have piece items of the same name with the same
number in exactly those seven slots, and the 36 worn skins in the saved answers of NCSOFT's
character index that have such an outfit's name and art are all `3 0SSS 1PP`. One with named
art is kind 4, and its number can't be read from the name; several slots may have no piece. The
two kinds number their sets apart: 3 0063 and 4 0063 have nothing to do with each other.

The Brawler's weapon is called Fist in the skin items' names ("Abandoned Legacy (Skin:
Fist)", item 535711133: 10006109), and its icons are `Icon_WP_GT_SSSS_TNN`, numbered as the
other weapons of the same name are: Heritage Arbiter's Greatsword is `Icon_WP_GS_0043_T03` and
its Fist `Icon_WP_GT_0043_T03`. Only the number and tier carry over, not the rest of the name
(Abandoned Legacy's Greatsword is `Icon_Equip_WP_L_GS_0006_T04`, its Fist
`Icon_WP_GT_0006_T04`). Gear
comes under other first digits too: 15… and 25… as 11… and 21…, and Season 2's starter set is
10…, 20… and 30… (1009…: its fist).

Three more kinds are looks whose items' icons have a name and no number: kind 2 weapons with
named art (Eternal Sun's Bow, 20005104), kind 6 a second series of earrings (101) and necklaces
(103) (Warm Sunlight Shugo, 60012101 and 60012103), kind 8 head pieces, worn in the helm's slot
(White Headset, 80040101). These, kind 4 and the shoulder pieces are as saved answers of NCSOFT's
character index have them: a worn skin with its ID, name, slot and icon. The app ties such a skin
to its item only where `shop-items.json` states the ID (`skin`).

## Skill IDs (guess)

The 8-digit IDs look structured: `18 01 034 0`, `18 02 034 0`, `18 04 035 0`. Possibly
class (18), skill number, then level or rank. `18800001` fires regularly between skills
and may be the basic attack. Needs a name table from our own observations.

## Open questions

1. Where are class and level in `0x3633`/`0x3645`? (Your character: level 45, 88.36K
   combat power, title "Vanguard of Atreia" — search for these to find the fields.)
2. Where did the 286 damage in test D go? Not a DoT tick (checked); maybe a shield
   absorb or a different opcode.
3. What are `unknown_a` and `unknown_b`?
4. ~~Parry: probably another `special` bit.~~ Answered 2026-12-19: 0x02 (see
   [Parries, resisted crowd control and staggers](#parries-resisted-crowd-control-and-staggers-confirmed-2026-12-19)).
5. `result` value 0 and `special` bits 0x10, 0x20, 0x40, 0x80: what are they? (0x80 is
   common on hits players take.) 1 is an evade, 6 a crowd-control effect resisted, `special`
   0x01 a shield block and 0x02 a parry (2026-12-19).
6. ~~Opcodes `0x371d`, `0x3600` are among the most frequent; probably movement/state.~~
   Answered 2026-10-25: `0x371d` is other players' and mobs' movement (see
   [Other players and mobs moving](#other-players-and-mobs-moving-confirmed-2026-10-25)),
   `0x3600` the server's clock (u64, UTC ms).
7. Why do mobs lose 4.5 HP per point of damage? Is it the same for bosses and in dungeons?
8. `0x8d00`'s u32 stats and u64 stat 7: one of them is probably MP (stat 3 on you counts
   down by 500 at a time).
9. Summon spawns: what are the byte after the owner (02..14) and the `07 02 06` /
   `07 02 01` / `09 01` tags? A spirit that's already out when the meter starts and never
   uses an echo skill (e.g. `#39331` in `…184039`, one hit) still gets its own row. The
   `07 02 01 07` form (45 spawns) names its owner first and their legion second, and the
   meter matches the owner's name to a player in view (you by your class and server,
   2026-12-19). Still open: is the legion's server always the owner's (1 of 1 summons
   checked; in players' own spawns it was, in 200 of 200 of 26 party members on 18
   servers, 2026-12-30, and the analysis goes by that)? Does a roster say which entry is
   yours (the meter goes by your name, and two of your name leave it none)? What are
   the two bytes after the class byte's `00 00 00` (`02 02`,
   `02 01`, `01 02` seen)? Two Sorcerer storms whose spawns
   have flags `04` (`01 04` after their own ID, no summon tag) hit with no owner we can
   read (`…010705` flow 292, `20261218-220646`).

## Maps and dungeons (confirmed 2026-10-22)

Worked out from a Vakron Sky Island run with screenshots every 3 seconds. Entering the
dungeon moved the game to **another server connection** (the world's stopped the same
second), and leaving moved it back; each connection starts with `0x4002`. Fire Temple
(2026-10-23) also sends `0x4002` and `0x6100` step 2 again twice mid-run, as you're moved on
to the next part: the same stay, with the same entity IDs. A new run of the same dungeon
starts with step 1 (or after it was completed).

| opcode   | layout                                              | what                                     |
| -------- | --------------------------------------------------- | ---------------------------------------- |
| `0x4002` | u32 map ID, u8                                      | you're on this map (600072 = Vakron Sky Island, Conquest; 1110 = the world map we left from) |
| `0x6100` | u32 map ID, u8 state, u64 ms, u64 ms               | a dungeon's state (Questlog's DungeonState): 1 on entering, **2 when the countdown ends**, 3 at "Expedition Complete", 4 over; its time limit's start and end |
| `0x6101` | u8 flags, u32 map ID, u8 1 when cleared, rewards…   | its result: only a clear (1) counts as completed, as in Questlog |
| `0x6109` | u32                                                 | deaths so far against the dungeon's limit (Questlog; not used) |

The map ID is also in `0x3633` (your character), `0x9702` (the group roster's header)
and `0x921c`. The meter keeps each stay on a map, and a dungeon's start and completion
(`instances.jsonl`): a history run is the fights of one stay, and its clear time runs
from step 2 to step 3.

### Arena matches (2026-11-20)

Worked out from a 5v5 Arena of Cooperation and a 1v1 in one capture (both in the Fire
Temple Arena, map 60). A match is its own server connection, like a dungeon, and uses the
dungeon's state with **7** where the map ID goes: step 1 as you arrive (a 110 s limit),
step 2 as the fight starts (10 min), step 3 with `0x6101` as it ends (30 s, then you're
sent out). A 1v1 is rounds: after each kill you're put back with `0x4002` (the same map),
your `0x3633` and step 2 again.

| opcode   | layout                                              | what                                     |
| -------- | --------------------------------------------------- | ---------------------------------------- |
| `0xe319` | header, then each player: 8-byte character ID, name, class, rating… (not worked out) | the match's line-up, as you arrive (before `0x4002`) |
| `0xe31c` | u8 n, n × 8-byte character ID                       | players who've finished loading: those before you as you arrive, then each as they do |
| `0xe31b` | `00 00`                                             | everyone has loaded |
| `0xe31d` | u64 ms                                              | with it: when the fight starts (server time), **20 s on** in both; step 2 came 50 ms after that time |
| `0xe325` | 8-byte character ID × 2                             | a kill: the killer, the killed |
| `0xe326` | u8 n, then n score lines                            | the score table's lines that changed (Questlog's BattleScoreUpdate; layout not worked out) |
| `0xe328` | u8, u32 rating, u8, u8, 8-byte character ID, u8 kills, u8 deaths, u16 | the result, for you: your rating after the match |

An 8-byte character ID is the u32 character ID, u16 0, u16 server (as `0x8a05`'s).

The overlay steps aside for the two screens that cover everything (settings → hide for
arena screens; `meter_core::arena`): the **line-up** ("BLUE VS RED") from `0xe319` until
10 s after `0xe31d`, and the **result** from `0xe328` until the next `0x4002` for another
map. Nothing says when the line-up screen goes: in both matches nobody (ten players in
one) moved in the first 10 s after everyone had loaded, the first doing so at 10.55 s
(only mantras' ticks came before), so that's taken as its time. Should a message be
missed, the fight's start (step 2) or a time limit brings the overlay back.

### Loading screens (2026-11-21)

Worked out from two captures (19 loads: into the world, a dungeon, a raid, arena matches
and back). Every load goes the same way, and a connection's first map comes the same way as
any later one:

| opcode   | layout                                              | what                                     |
| -------- | --------------------------------------------------- | ---------------------------------------- |
| `0x3616` | u16, then the new server's address as text and its port (not worked out further) | you're being moved to another game server; this connection ends 0.1 s later (`0x4005` `00 00` comes 0.15 s before it on some exits from a dungeon or an arena, not all) |
| `0xcb02` | 20 bytes                                            | a new connection's first message, 0.35 to 0.6 s after the move |
| `0x3621` | u32 n, u32 map ID, more (not worked out)            | the map to load (Questlog's PrepareEnterMap): n counts this connection's loads from 1. On a new connection it comes 1.3 to 1.6 s after its first message, behind some 170 messages of your character's state |
| `0x4002` | u32 map ID, u8                                      | you're on it, 3.3 to 7 s later; only the clock (`0x3600`) comes in between |

A teleport or a dungeon's next part on the same server is `0x3621` and `0x4002` alone. A
1v1's next round puts you back the same way in 0.75 s.

The overlay steps aside for the loading screen (settings → hide for loading screens;
`meter_core::loading`): from `0x3616` or `0x3621`, whichever comes first, until 1.5 s
after `0x4002`. Nothing says when the screen itself goes; an arena match's own "this
player has loaded" for you (`0xe31c`) came 1.2 to 1.3 s after `0x4002` in both matches,
so that's taken as its time. A load of under 2 s (a round's re-placing) has no screen to
wait out, and one with no `0x4002` within a minute is given up.

## Capturing (how packet-lab and the meter get the traffic)

- **Finding the game:** the Windows connection tables (`GetExtendedTcpTable` /
  `GetExtendedUdpTable`) list the game process's sockets, polled every 500 ms.
- **Capture:** one Npcap handle per adapter the game uses, filtered to TCP/UDP. Which
  adapters: those of the local addresses of the game's open TCP connections. 127.0.0.1 is
  Npcap's loopback adapter: a ping reducer (ExitLag…) has the game connect to a relay on
  this PC, which sends the traffic on in a tunnel of its own, so the game's messages are
  only readable between the game and the relay (DLT_NULL frames, a 4-byte address family
  first). Any other address is the adapter Npcap lists it on, or, when Npcap lists an
  adapter without its address (some VPNs), the one whose GUID Windows gives for it
  (`GetIpAddrTable`, `ConvertInterfaceIndexToLuid`, `ConvertInterfaceLuidToGuid`; Npcap's
  adapters are `\Device\NPF_{GUID}`). When the game's addresses change to an adapter not
  being captured, the capture starts again. Packets from connections not yet identified
  are held for up to 3 s, so a new connection's handshake and first messages aren't lost.
- **Reassembly:** per-direction TCP streams with out-of-order, retransmission, overlap and
  wraparound handling. Holes that never fill are skipped and recorded as gaps.
- **Nothing is counted twice, and nothing is dropped as a repeat** (checked 2026-12-19 on
  every recording to then, 60 game connections, 800,647 hits): a byte TCP sends again is
  delivered once (the October raw captures had 1 retransmitted segment in about 560,000).
  The game keeps one connection at a time: of 28 sessions with it, 4 changed connection (up
  to 19 times in one), and no old connection delivered again once a new one had. The live engine
  counts messages from two game connections once they have taken 8 turns in a row, each
  within 2 s (`GameStreams::overlapping`; 0 in every session; a server change is one turn,
  and the old connection's last bytes held over a missed packet two more) and the
  launcher says so, but drops nothing. Hits repeat, and are real: 166 hits had the same bytes as one of the 6 before,
  none with damage (mobs' effects on themselves at once, an Assassin's effects ~150 ms
  apart; 5 are resists, a miss each); 5 with damage had the same bytes as one within 2 s,
  and the target's HP fell by each (a 1-damage hit 198 ms later took HP from 1 to 0;
  reflects of 1,000); 37 pairs share target, attacker, skill, cast, hit and damage with
  other bytes (a Sorcerer's mostly, `unknown_a` +1), and where HP shows it, it fell by both
  (5,440 + 5,440 + 3,254 = an HP fall of exactly 14,134). Damage-over-time ticks are byte for byte the one a
  second before about 60% of the time. So no key, bytes or fields, tells a repeat from a
  real hit. `packet-lab dups <session>` counts all of these for a recording.

A recording (`packet-lab capture`, or **record fights** in the meter) looks like this:

```text
captures/<YYYYmmdd-HHMMSS>/
  session.json   process, adapter and time of the capture
  raw.pcap       every game packet (opens in Wireshark)
  events.jsonl   flows opened/closed, with per-direction stats
  flows/<id>-<proto>-<localport>-to-<ip>_<port>/
    in.bin / out.bin   reassembled bytes received / sent
    index.jsonl        one line per chunk: time, side, kind, stream offset, file pos, length
```

Captures contain your own game session, possibly including login tokens: don't share them.
