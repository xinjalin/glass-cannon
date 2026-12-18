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
u8      result            hit type: 2 normal, 3 critical (confirmed); 1 evaded, 6 resisted,
                          4/5/7/8 immune, 9 reflected, 0 no effect (Questlog's names)
[0x02]  u8 special        0x04 perfect, 0x08 double strike (confirmed); others unknown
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
| any | — | `result` 3 ⇒ that hit does ≈ 1.7× (crit); `special` 0x08 ⇒ exactly 2× |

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

Parry hasn't been seen yet (dummies don't parry); it's probably another `special` bit.
`special` 0x80 is common on hits players take and isn't identified yet.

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
[0x02]  varint amount    damage, or healing when 0x01 is set
[0x01]  varint unknown
u32     skill            (absent on some self-effects with flags 0)
```

**Heals**: Recuperation (an 8 s heal over time) ticked every ~2 s with flags `0x09` (first
tick, no amount) then `0x0b`, healing 976, 651, 326, 1 as your HP filled; the ticks
carry the buff's instance ID. Damage ticks use `0x0a`/`0x08`. Across all captures, flag
`0x01` only appears on heals, so the meter doesn't count those ticks as damage.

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
the Cleric Rafaela (15585) sat at 16,381 HP; a mob hit her for 745 (→ 15,636), then
Healing Light "for 1047" put her back to exactly 16,381 in the same millisecond: the
amount is the heal before the max-HP cap. Shields look the same (Sorcerer Steel Barrier
`15160007`, one event of exactly 30,000) but never raise HP. Across our captures, 13
self-targeted skills raised HP at least once (Healing Light, Radiant Recovery, Radiant
Benediction, Blood Absorption, Protection Armor…); the meter counts a self-heal only
when the player's next `0x8d00` (within 50 ms) shows a rise, and counts the rise.
`1010000` "Restore HP" is natural regeneration and isn't counted; mobs and summoned
spirits use `1699xxxx` creature skills on themselves. `packet-lab damage --self-target`
lists these events.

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

## Entities

Entity IDs are per login (yours was 10397 in one login and 3199 in the next). The same ID
space is used by damage events, spawns and the self message.

### Self: opcode `0x364a` (likely)

```text
varint  your entity ID, then 9 bytes (mostly zero)
```

Arrives about once per second, and only ever names one entity: you. Seen in all 7 sessions
across 2 logins, including while in a group. A meter can learn your ID from it within a
second of starting, even mid-session.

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
(`0x0e`, `0x0f` for the weapon), the item ID (u32), its enhancement (u8) and its slot (u8:
1 weapon, 2 helm, 3 pauldrons, 4 chest, 5 legs, 6 gloves, 7 boots, 8 cloak, 9 necklace,
10 and 11 earrings), slots in order (`meter-core/src/gear.rs`).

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
1c 00 01
u8      length, then the player's name (UTF-8)
u32     mob type (2920364 Gluttonous Tiere, 2920371 Thamon, 2920360 / 2920663 Vakron's
        Thorn Root in Vakron Sky Island)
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
                or 07 02 01 / 09 01 / 08 01 u32 owner   (other spirits)
```

- **Spirits** (header `5f 10 00`, `1f 10 00`, `1d 10 00`): `who` is the owner, and the
  same ID comes again as a u32 within the next 24 bytes. 138 spawns in 16 captures; every
  one whose owner fought belongs to a player with Elementalist (16xxxxxx) skills, and in
  the `5f` form a server ID and the owner's name follow (`c7 09 06 "PUNION"`, owner 3826
  in test B). E.g. `20261020-184039`, spirits 49775, 25691, 38651 → 55; `…185747`, spirit
  21466 → 1802 (`8a 0e` … `07 02 06 0a 07 00 00`).
- **Other summons**: `who` is the summon itself, and `07 02 06 u32` after the position
  names the owner. 12 spawns: Cleric servants (skills 17150xxx) → Clerics (40634 →
  Morzetic 14637 in `…184817`; 36037 → 6910 and 54599 → 3600 in test D), Sorcerer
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
and Spirit Communion). A spirit's hits before its first echo can't be placed: in
`…184817` that's 1 hit of 38.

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

### Combat state, NPCs leaving and the game's ping (confirmed 2026-10-22)

| opcode   | layout | what |
| -------- | ------ | ---- |
| `0x8d21` | varint entity, u8 flags, u8 state, flag 1: u64 berserk time (ms since 1970) | in combat (1) or out (0); a boss's carries when it goes berserk (Vakron's: 5 minutes after the pull) |
| `0x3642` | varint entity, u8 flags, u8 reason, flag 1: u32 | an NPC left view: reason 3 = it died (all 97 deaths in Vakron), 1 and 7 others |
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

### Casts with a cast time, revivals, middle bosses and your skills (confirmed 2026-10-23)

Named in Questlog's message list, checked on our captures:

| opcode   | layout | what |
| -------- | ------ | ---- |
| `0x3809` | varint caster, u8 flags, u32 skill, u8 level, target block (as `0x3802`), varint cast time (ms), u8, [flags 1: varint], [flags 2: varint attack speed], … | a cast with a cast time starting, by players and mobs (bosses too) |
| `0x380c` | varint caster, u16 result, u32 skill, varint cooldown (ms) | that cast stopped before it went off (its cooldown starts) |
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
(its `0x8d21` in combat, or `0x8d52`), so they line up from one fight to the next.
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

### Dungeon stages, content tickets, the Abyss artifacts and the Force

| opcode   | layout | what |
| -------- | ------ | ---- |
| `0x922e` | u32 event ID, u8 length, its name, u8 state, varint stage, varint step, … | joining a map event (a dungeon's objectives) |
| `0x922d` | u32 event ID, u8 state (2 running, 3 done), varint stage, varint step, u8 count, that many objective flags, … | its progress (confirmed 2026-10-23; Vakron's stage goes up after each middle boss, Fire Temple's stays 1 and its step goes up, so stages are split at `0x572e`) |
| `0x922f` | u32 event ID | leaving it |
| `0x610b` | varint count, then tickets | every content ticket (confirmed: 73, every byte read) |
| `0x610c` | u8 flags, a ticket, u8 reason, flag 1: i32 | one ticket changed (confirmed) |
| `0xe307` | u16 0, u8 wars, wars, u8 artifacts, artifacts | the Abyss map: who holds each artifact (confirmed 2026-10-23: 144 bytes, 2 wars, 6 artifacts) |
| `0xe305` | a war, u8 artifacts, artifacts | entering the Abyss: that layer's (same) |
| `0x9602`, `0x960a`, `0x961b`, `0x961d`, `0x961e` | members as in a party roster: u32 character ID, `00 00`, u16 server, u8 length, name | the Force's roster and members (confirmed 2026-10-23: a 20-member roster) |
| `0x9622` | u64 member (u32 character ID, `00 00`, u16 server), u64 party, u8 reason | a member left the Force (confirmed) |

A ticket is u8 flags, u32 ID, then by flag 1 an i64 time, 2 an i64 time, 4 a varint count,
8 a varint charged count. Odyle energy is ticket 60000001 (count basic, charged charged): it
fell by 80 as each dungeon was completed. The other tickets' contents aren't named in any
data we have.

In both Vakron Sky Island runs the main map event (`BakronIsland_Normal_MapEvent`) went to
stage 2 just after Tiere died and stage 3 about 20 s after Thamon. Fire Temple's
(`Fire_Temple_Normal_MapEvent`, six runs on 2026-10-23) stays at stage 1, its step going
1 -> 2 as Red Spark Ignus dies and 2 -> 3 about 30 s after Black Smoke Murute. So the meter
starts each stage at the dungeon's start (`0x6100` step 2) and each middle boss's death
(`0x572e`), and the history shows each stage's time.

A war is u8 (1: an "until" follows), u32 AbyssArtifactEvent (1001 the first layer, 2001 the
second), u8, u8, u64 since (ms), then the u64 until; an artifact is u32 ID (1001-1003, 2001-2003), u32, u8 owner
(1 Elyos, 2 Asmodians, 0 nobody), 8 bytes. A message is only read when every byte fits.

The meter reads the Force's members where they read as roster entries (server 1000-2999, a
name of 2-24 letters and digits), drops one at `0x9622` and all of them at `0x961a` or
`0x962e`: a player whose name is a member's counts as your party. In the 2026-10-23 capture
the Force's 20 members churned (many `0x9622`), and in its open-world fights most of the
dozen players nearby weren't in it.

Bosses' casts (`0x3802`, and `0x3809` / `0x380c` for those with a cast time) are kept per
fight for the boss casts window.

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
(a kill's reward 0x0b; loot 0x05; a buy 0x1d; Kina paid 0x1b; a Power Shard used 0x16;
a soul used 0x26): seen, not relied on.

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

### Classes (confirmed)

The first two digits of a player's skill IDs give the class: 11 Gladiator, 12 Templar,
13 Assassin, 14 Ranger, 15 Sorcerer, 16 Elementalist, 17 Cleric, 18 Chanter, 19 Brawler (Season 2; "Fighter" in the Korean data).
(30xxxxxx are Theostone item effects, not a class.)

### Other messages (from NOIA2, not yet used)

- `0x3656`: your combat power (u32 after the opcode).
- `0x9101`: field boss timers. Sent about every 1.2 s while the world map is open, and not once it's closed (runs of 2 to 40 s in our captures), so it also says when the map is open (checked 2026-10-25). `0x910c` comes with it at the same pace. No other menu sends anything while it's open: a recording opening the inventory, character, skills, Daevanion, journal, shop, settings, pets, wings, enhancement and crafting in turn (2026-10-25) has no message tied to any of them.
- `0x3822`: about 14.5 s after each Recuperation cast; probably "skill ready again".

### Permanent character ID (guess)

`58 de 03 00` (u32 253528) followed by `00 00 00 c7 09` sits right before
"NeneneTowawa" in several messages (`0x8a05`, `0x8d57`, party lists). It looks like a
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
                      00 varint instance u8
                   or 07 varint instance u8 varint source u32 skill u32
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
5357xxxxx to 5360xxxxx. Opening a page also sends `0x5693` (u16 0, u8 page).

The skins you own come at login in `0x8d5b` (Questlog's SkinInfo_NT: varint n, n × (u32
skin, u16 count, u16 instances), then totals by kind), and each one unlocked (or counted
again) since in `0x8d5c` (the same list, then its kind's total). Your wings come at login
in `0x5672` (WingList_NT: varint n, n × (u32 wing, u8 enchant level)), by the wing IDs of
the wing data.

Your Pantheon's decorations (artworks, statues, colossi) come at login in `0x8aaf` (Questlog's AgitDecoList_NT: varint n, n × (u32 decoration, u8 Pantheon slot)), slot 0 for one you have but haven't placed. Decoration IDs are the game's, as in Aion DPS Meter's `pantheon.json` (1023 Statue: Asahr's Mirror, 5014 Colossus: Warden Santras).

A skin ID is its kind, the art's set number and its slot: `1 0SSS 1TT` a weapon (TT as in
its gear's item ID 11TT…: 01 greatsword, 02 longsword, 03 dagger, 04 bow, 05 spellbook, 06
orb, 07 mace, 08 staff), `3 0SSS 1PP` armour (21PP…: 01 breastplate, 02 greaves, 03 helm,
04 pauldrons, 05 gloves, 06 boots, 07 cloak), `4 0SSS 1PP` a whole outfit's pieces, `5 0SSS
101` earrings and `5 0SSS 103` a necklace. The set number is the four digits in the item's
icon name (`Icon_GM_0063_T03_Helmet`: 63). Looting the Strange Karma Bow (110450035,
`Icon_WP_BW_0014_T03`) unlocked 10014104, and its helm (210360027,
`Icon_GM_0063_T03_Helmet`) 30063103, on 2026-10-26; every weapon, armour and accessory skin
one character had (201 of 217) is named this way, and each of its outfit sets (4 0063 …)
has a "Set" skin item with that number. The earrings and necklace numbers were checked in
game (a Verdant Leaf necklace, 50005103). `7 0SSS 101` is eyewear (Pixel Glasses,
`Icon_DECO_EW_0007`: 70007101); other 7… slots, and 2… and 8…, have no item in our data.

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
4. Parry: probably another `special` bit; needs a fight where an enemy parries.
5. `result` values 0, 1, 6 and `special` bits 0x01, 0x02, 0x10, 0x20, 0x40, 0x80: what
   are they? (0x80 is common on hits players take: block? shield?)
6. ~~Opcodes `0x371d`, `0x3600` are among the most frequent; probably movement/state.~~
   Answered 2026-10-25: `0x371d` is other players' and mobs' movement (see
   [Other players and mobs moving](#other-players-and-mobs-moving-confirmed-2026-10-25)),
   `0x3600` the server's clock (u64, UTC ms).
7. Why do mobs lose 4.5 HP per point of damage? Is it the same for bosses and in dungeons?
8. `0x8d00`'s u32 stats and u64 stat 7: one of them is probably MP (stat 3 on you counts
   down by 500 at a time).
9. Summon spawns: what are the byte after the owner (02..14) and the `07 02 06` /
   `07 02 01` / `09 01` tags? A spirit that's already out when the meter starts and never
   uses an echo skill (e.g. `#39331` in `…184039`, one hit) still gets its own row.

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
