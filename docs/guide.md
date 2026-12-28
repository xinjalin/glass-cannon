# Using Glass Cannon

Everything the app does, in detail. For installing it, see the [README](../README.md).

It starts capturing straight away and waits for the game if it isn't running.

## The launcher

Glass Cannon opens to a small **launcher**, laid out like a music player, in its own
colours whatever the theme:

- **the cover**: click it for the analysis of the fight going on, or the last one;
- **the list**: the status (capturing, waiting…) and the game's ping, whether the game is
  running, the overlay, how the fight is going or how it ended, your DPS and share, the
  party's, and the history;
- **the bar**: buttons for the analysis, the overlay's start/stop, the history, the pet
  map, the black market (the shop), the market (the price tag), the boss casts (the
  warning sign), inspect (the eye), the arcana calculator (the card with a diamond),
  legions (the two people), battles (the crossed swords), arranging the overlay (again
  to save and finish) and the settings;
- **the lights** at the top right: minimise, keep on top, and close (which closes the
  app).

Text too long for its line slides along rather than being cut off.

## The overlay

One transparent layer over the game's picture holding the meter and the other widgets, in
your theme. It follows the game window, hides when you switch away, never takes the focus
from the game, and lets the mouse through except over the meter and the world timers.

**Arrange** (on the launcher, the meter, in the settings, or **Ctrl+Shift+F10** in game)
moves widgets and resizes them by their
corner, and each widget with settings has a **⚙** over it: its settings in a panel beside
it, each change showing on it at once (the panel moves by its title, and goes when you
close it, click the widget's **⚙** again or finish arranging; the settings window has them all too). Widgets snap to a grid (8, 16, 32 or 64 px, or none) shown while arranging, and, within
8 px, to what they line up with (**guides**, below). Widgets
that grow with what they show (the cooldowns) are outlined at the most they'll take, so
they can be placed clear of each other; the target frame (stagger gauge included) and the
party cooldowns (the whole party) are always as tall as what they show (only their width
resizes), moving up rather than off the screen. Its
floating menu (drag it by its title) turns each widget on or off, resets the layout, and
finishes. It has them in groups (meter and fight, your character, combat text, action bars,
party, bosses, world), each with how many of its widgets are on: click a group to fold or
open it, or **[open all]** and **[fold all]**. The groups start folded, and stay as you leave
them. A long list scrolls inside the menu.

**Guides** show what a widget lines up with as you drag it, every one that's met at once,
and go when you let go. The arrange menu's **guides** part turns each kind on or off:

- **edges and centres**: the other widgets' edges and centres, and the screen's centre
  (marked by faint dashed lines, which light up) and edges.
- **mirror**: as far from the middle of the screen as another widget, on its other side
  (or above and below), with the two distances: damage taken on the left of your character
  as damage dealt is on the right.
- **equal spacing**: a gap as wide as another in the same row or column, or the same on both
  sides.
- **same size**: resized by its corner, a widget stops at another's width or height (marked
  **=** on both), and its edges at the others' edges and centres.
- **measurements**: where the widget is, how big, and how far it is from what's beside it.

There too: **[+ vertical line]** and **[+ horizontal line]** put a guide line of your own in
the middle of the screen (up to 16 each way): drag it where you like, and widgets snap to it
before anything else; double-click it to remove it, or **[clear lines]** for all. Under
that, the widget you last touched, with arrows to move it by 1 px or a step of the grid.
Hold **Ctrl** as you drag to move freely, with no snapping, or **Shift** to keep to one way,
across or up and down. The guides' switches and your lines are saved with the layout, and go
with it when you share your setup; **[reset layout]** leaves them, and the grid, as they are.

The widgets:

- **meter**: the players, below.
- **boss warnings**: a dangerous cast in the middle of the screen, as a card like the other
  alerts: casting, then landing (move), the skill's name, and its time left, with a chime;
  a heads-up 5 s before one is due. Once over, it stays dimmed for 1.5 s. A cast is dangerous when
  it marks the ground or takes 2.5 s or more; set any cast to always or never warn in the
  **boss casts** window (or the analysis window's [boss] tab, for one fight's). Dungeon bosses' **mechanics** come first
  (settings → boss mechanics): what it is and what to do, with its time left when known.
  They go off on a buff on the boss (Lakshmi's reflect: stop attacking), a debuff on you
  (a bomb or pool to carry away from the party, then "out of the fire") or on an ally (who
  to free, with their name), the boss's cue casts, its stagger check (while the gauge can
  be broken), and a pool you're standing in: 56 mechanics of 23 bosses in 11 dungeons and
  raids (`gamedata/boss-mechanics.json`). A few casts that killed the most in our runs
  always warn, though short: in the Ludra raid, Rahu's, Ketu's, the Fusion Reactor's and
  five of Eternal Ludra's (her casts are 1.5 to 2.3 s); in the Corroded Decontamination
  Facility, Terminator Bargott's three shared slams.
  **What a move is called**: the game's own name for it when it has one (Ludra's Trial,
  Abyssal Gaze, Wheel of Torment). The game calls most boss moves only "Attack"; for the
  deadliest of those in the Ludra raid the card shows our own short label for what the
  move does, from our runs (the Corroded Decontamination Facility's bosses have some too,
  Bargott most of all): *raid-wide* (it hits most of the raid), *area blast*,
  *strike* (one player), *heavy* (half a health bar or more), *pulses* (again and again),
  *marked ground* (the game marks where it lands), *frontal*, *side* or *around her* (where
  it lands from the boss), *orbs* (falling orbs to catch), *sweeping blasts* (bands crossing
  the arena). Any other unnamed move shows the boss's
  name. Name one yourself in the analysis window's [boss] tab and yours is used instead.
  When the boss you're fighting turns to attack you, the card says so for 3 s (its name
  over "on you", in amber; its mechanics and casts go first), with a lower chime (settings → boss
  on you). It counts once the boss has stayed on you for 0.3 s, since a boss can point at
  someone and move on at once; the target frame keeps showing "→ you" while it lasts.
  A boss that was already up when the meter started (a raid boss stays up through every
  wipe) shows as **Boss**: the meter never saw its spawn, so it can't name it, but it
  knows it's a boss by its stagger gauge, and its HP, wipes, casts and warnings work.
  A mechanic that opens a fixed script counts down to each of its steps in turn, saying
  what comes and what to do (Eternal Ludra's arena closing in: the orbs and tornado lanes,
  the breath, the lightning on everyone, and the red circle, over 37 s). The Corroded
  Decontamination Facility has five: Terminator Bargott's leap and the three shared slams
  18.2 s after it, his numbered rolls and the blast if a bomb is left, and his blinding
  flash; Black Blood Blatt's colour phase (each of its two checks) and his slimes, step by
  step up to the Wave. Bargott also has cards for his bomb phase at half health, his
  spinning chains (your own when they're on you) and a puddle under you.
- **boss timers**: the boss's next casts from your last fight against it, as bars counting
  down: those worth a warning, unless set otherwise in the boss casts window.
- **Boss casts** (the warning sign on the launcher, or settings → alerts → boss casts
  [ set up ]): every boss, by content
  (expeditions, transcendence, raids, the arena, sealed dungeons, strongholds, invasions,
  field bosses) and dungeon, with each distinct cast the meter has seen it make (its cast
  time, when it lands, how often seen), the likeliest mechanics first. Each boss is folded
  to its name and how many casts it has: click it to unfold its casts (remembered), or
  **[unfold all]** / **[fold all]** for every boss listed; a search, and **[changed]**,
  show what they find unfolded. Click a cast's name
  to rename it (anywhere it shows), and set it for the **warnings** and the **timers**:
  **auto** (as the rule above goes: ✓ when it would show), **on** or **off**; the timers on
  auto follow the warnings. **[fought]** lists the bosses with casts seen, **[all
  bosses]** every one (a boss you haven't fought with the meter running has none yet),
  **[changed]** what you've named or set. A cast's **sound** is what its warning plays:
  **default** (what the boss warnings play: settings → sound), the **chime**, a built-in
  sound, or one of your sound files;
  **add a sound file…** in a cast's list takes a new one in, and **[▶]** plays it. A
  cast's sound plays where its warning shows. **[reset to defaults]** puts
  every cast back as the app has it: your names and your warning and timer choices go (it
  asks once more, and saves your mapping to the `exports` folder first, so **[import]**
  brings it back); your sounds stay. **[export]** saves your names and choices (a boss
  cast mapping) to a file in the `exports` folder beside the app, to share; **[import]** takes one in, its names and
  choices over yours. The app's own defaults come from `gamedata/boss-cast-defaults.json`
  (an exported mapping put there): auto goes by them where they have a choice, and their
  names show where you haven't named a cast yourself. The game data doesn't say which casts a boss has,
  so they come from your fights (and the fights already in the history).
- **Sound** (settings → alerts → sound): **alert sound** turns everything that sounds on
  or off, and **volume** sets how loud. Each widget that sounds also has a **sound**
  section of its own in its ⚙ panel on the overlay (the boss warnings, the hidden cubes,
  the world timers): its own sound **on** or **off**, whatever the others do, and the
  sounds it plays. A widget's sound plays with both the alert sound and its own on; the
  settings window dims an alert whose widget's sound is off.
  Each alert plays its own chime unless you choose otherwise: for a **boss warning**, the
  **boss on you**, a **hidden cube** and a **world timer**, pick **chime**, **none**, one of
  the 22 **built-in** sounds (**sound 1** to **sound 22**, all about as loud as each
  other), or one of **your sounds**. The built-in sounds
  are in every list of sounds: these alerts, a boss cast, an action bar, the vitals arcs'
  Rage alert, the market pins widget's price alerts (and [favourites]') and the death
  popup. They come with the app, so they can't be deleted. A setup you share carries the
  sounds chosen for the action bars, the Rage alert, the market pins and the death popup,
  and never what these four alerts or a boss cast play. Your sounds are sound files of your own: **[add a sound]** (or **add a
  sound file…** in any list) takes a wav, mp3, ogg, flac or m4a file of 2 MB at most and
  keeps a copy in a `sounds` folder beside your settings, for anything that sounds to
  play: an alert, a boss cast (the boss casts window), an action bar (its ⚙ →
  preferences) or any of the others above. **[▶]** plays one; **[×]** deletes it (it asks
  once more), and what played it goes back to its chime (an action bar and the Rage alert:
  to nothing). A sound of yours plays at most
  its first 10 seconds. Your sounds stay on your computer: no exported mapping or setup
  carries them, and where a setup taken in from someone else names files you don't have,
  it's as if they'd been deleted.
- **hidden cubes**: an alert when a hidden cube (gold or red) comes into view, with a
  sound (settings → alert sound); opened cubes show briefly as taken. It can't say which
  way the cube is: the game never sends your own position as you move (and what your game
  sends is encrypted). **Only with a key** (its settings: arrange, then ⚙) keeps it quiet
  while you have no Key: Hidden Cube: nothing shows or chimes until you have one again. Your
  keys are counted from your bag as you log in and as you use or gain one, so log in with
  Glass Cannon running; until your bag's been seen, cubes are announced as usual.
- **target frame**: your target's HP, time to kill, what it's casting, enrage, who it's
  attacking, your best against it, stagger. While it shows, the meter leaves out its own
  target and cast lines, so nothing is shown twice; while it's off, the meter has them. A player you target shows
  their class (icon and name), their rank and their combat power, from when they came
  into view. Its settings (overlay → target frame): a player's **class colour** on their
  name, over the whole frame (to tell at a glance who you're up against), or off; their
  **rank** as the game's title (Supreme Commander, Commander, Marshal, General, 5- to
  1-Star Officer, First- to Ninth-Class Soldier; unranked off their class's board) or its
  number (1 to 18); and which of its parts **show** (HP %, class, rank, CP, HP bar, HP,
  time to kill, cast, attacking, enrage, your best, stagger).
  The **enrage** is the game's own: a dungeon's final boss is told when it goes berserk
  as it's pulled (most get 5:00, Vakron [Hard] 4:00), and the frame counts that down,
  matched to the game's clock (a PC's clock can be a minute or more off the server's).
  It turns red in the last 30 s, and red whenever the boss would outlive it at the damage
  it's taking now (its tooltip says by how much). **ENRAGED** shows while the boss's
  Frenzy is on. The game says the time about 6.5 s into a pull; until then a boss whose
  usual limit is known shows it dimmed, as **enrage ~5:00** (from our recordings, or a
  guide's figure: the tooltip says which), but only when the meter saw the pull (the boss
  at full health as the fight began): one you join under way shows nothing until the
  game says. After a wipe or a reset it's gone until the next pull, and a boss with no
  timed enrage (middle bosses, adds) shows none. The meter's target line shows the same.
  In the analysis window a boss fight's DPS chart marks where the boss enraged (not in
  fights saved by v0.58.0 and before, whose time was on the game's clock, not the PC's).
- **stagger bar**: the boss's stagger gauge as a bar of its own, to put where you look in
  a fight, so you needn't watch the boss's bars to know whether to hold a skill for the
  stagger. It empties as the boss is hit and turns red in its last fifth. Broken, it
  says **staggered** and counts the stagger down, the bar running out with it (about
  5 seconds: the game doesn't say, but every stagger we've recorded lasted that).
  **Locked** (the boss's gauge takes nothing for a while: the game says when, not for
  how long) it's striped and says so, with what's left; the target frame and the meter
  say locked too. A stagger check's gauge that can't be broken yet is grey. It shows your target's gauge, else that of the boss you're fighting, so it stays
  while you target a party member or an add, and nothing between fights. (The target
  frame has the gauge too.)
- **attack direction** (off until you turn it on): a word that says where your last hit
  landed from: **BEHIND**, **FRONT** or **SIDE** of your target. The newest hit's word shows
  at once, stays 2 s after it, and goes; it goes at once when you pick another target, when
  yours dies, or when you log in again. It knows the direction only when one of your hits
  lands: the game says it with the hit, and nothing says where you stand before, so with no
  hits there's no word, and one that's still up tells of the last hit, not of where you've
  walked since. Only your own direct hits of more than 1 damage on the target you've picked
  count (with none picked that you could hit, or a party member picked to heal, whatever you
  hit last). Left out, because the game gives no direction with them and they'd all read as
  the side: ticks over time, misses and hits of 0 or 1 damage, what a skill you've put on
  the ground hits by itself, and anything on a player (so it shows nothing in player
  fights). Your summons' hits and damage you reflect are left out too: they don't say where
  you stand. Any mob counts, training dummies too. Set beside it while the overlay is
  arranged (**⚙**): for each direction its **word** (up to 24 characters; emptied, it's the
  first one again), its **colour** (your theme's green, yellow, red, accent or plain text)
  and whether it shows (a hit from one that's off clears the word); the **text size** (50 to
  300 %; a word wider than the widget is made to fit, so make the widget wider for a large
  one); how long a word **stays for** (1 to 5 s; after about 2 s without a hit, the next one
  comes from somewhere else about as often as not); and **only on bosses** (off at first).
  While arranging, the words that are on show in turn.
- **player bars**: your HP and MP as two thin bars, and a cast bar while you hold a
  charged skill (Hellfire, Deadshot, Punishment, Bolt and the like): it fills to the top
  charge level, with a notch at each level, and reads **max** there until you let go. The
  bars share the widget's height (make it taller for taller bars); the cast's can be
  turned off (the cast bar's settings → where), and the two others then take its room. Your
  max HP is the game's (it moves with buffs); until it sends it, the highest HP seen
  stands in. A shield on you (a barrier, such as a Cleric's) shows striped white on from
  your HP's end, with its amount after your HP (+1,215); when HP and shield together are
  more than the bar holds, it covers the bar's last part. Shields show on the vitals arcs
  and the party frames the same way.
- **vitals arcs**: the same, round, like GT Companion's center HUD: arcs either side of
  your character with no box, on the left HP with your stamina inside it, on the right
  MP with your flight power inside it, each filling from the bottom with its value by its
  top end, and your cast (a charged skill, as on the player bars) on a small arc under your feet. It starts in the middle of the
  screen; arrange it around your character (wider than tall), and the arcs take its box.
  HP glows below 30%. Stamina and flight power show full until they change (the game
  sends them only then). Its settings are beside it on the overlay (arrange, then ⚙), a tab
  each for the look, the effect, the numbers, the arcs and the cast: **solid**,
  **thin** (glowing lines), **segmented** (cells), **gradient** (dark at the bottom, bright
  where the fill ends), **framed** (a light frame like glass, the fill inside it) or **ticks**
  (thin, with notches outside them like a ruler's, at a quarter, half and three quarters) arcs; an
  **effect** over any look, each along each arc's fill in that arc's own colour, the outer arcs'
  outward and the inner arcs' inward, toward your character: **flames**, each arc burning
  (more of them at low HP); **lightning**, jagged bolts crackling and flickering along it;
  **holy**, a soft halo with rays of light and twinkling motes rising; **darkness**, smoky
  wisps curling off it; **blood**, drops beading, running down it and dripping off, with a
  heartbeat pulse; **earth**, a crust of stone crumbling off in chips and dust; **nature**,
  vines winding along it, leaves budding and fluttering off; **void**, dark motes pulled into
  it, swirling; **wind**, streaks rushing up along it; **frost**, shards of ice riming it, with
  snowflakes drifting down; **feathers**, the arc plumed like a wing, a feather coming loose now
  and then and floating down (more at low HP); **pulse**, nothing but light, its glow breathing
  with a wave of light running up it, quicker on your HP when it's low (with Windows' animation
  effects off, each holds still). A shield on you has the effect too, in the shield's
  colour, along its stretch of the HP arc (the HP's own stops where it starts). An effect only draws over and around the arcs: choosing one never moves or
  resizes them. Each has its own **strength** (how much of it), **brightness** (how clearly it
  shows: turn it up if it's hard to see), **size** (how far it reaches off the arcs) and
  **speed**, and changing one doesn't restart it; **HP warning colours**, the HP arc yellow from half HP and red from a fifth, whatever
  its own colour; a **damage trail**, where HP
  you lose stays as a pale strip for a moment before shrinking away; each arc's colour (HP, stamina, MP,
  flight power, cast, and the shield over HP), picked from a swatch; how round they are, from straight to
  very round; how wide (the arcs thicken inward: their outer edges and their height stay put); **which arcs show** (HP, stamina, MP, flight power: only HP and
  stamina, say) and where each goes: left or right, outer or inner (moving one to another's
  spot swaps them; alone on its side, an inner arc moves out to the outer line);
  **always show arcs**, which keeps their tracks up with nothing to
  fill them; **hide when full**, which hides an arc while it's full (HP with no shield on
  it) until it drops; the numbers (kept clear of the arcs, and never resizing them) as value and
  max, percent, or both; their size; what's behind
  them (an outline, a shadow, a dark plate or nothing); whether they go by the arcs' top
  or bottom ends; and the cast (on or off) as an arc or a thin straight bar with its time
  left and whole time at its ends.
  A **Brawler** also gets their **Rage** on an arc of its own over their head, as the cast
  is under their feet (no other arc moves for it, and no other class sees it). It shows
  once the game sends your Rage, which it does only as Rage changes: just started, a full
  bar shows nothing until you use some. The game hasn't been seen sending your max Rage,
  so until it does the highest Rage seen (1,250 at least, kept over a new login of the
  same character only) fills the arc; only your Rage shows by it, never a max. While your Rage is full and you're not in Rampage, the arc
  pulses (Rampage drains it, so a full bar means it's ready); with a max of 1,275, Rage
  between 1,250 and 1,274 reads as full until you've been at 1,275 once. Its settings are
  the **rage** tab: the arc on or off, **pulse when full**, **only in a fight** (out of
  one, Rage fills up by itself, so a fight starting with it full counts as it filling), and a
  **sound when full**: none at first, or the chime, a built-in sound or one of your
  sound files, played
  once as Rage becomes full and again only after it drops under 90% or you use Rampage.
  Its colour is with the other arcs' (look → colours).
- **cast bar**: your cast on a bar of its own, with no box: the skill's icon beside it,
  its name and the time on it, the bar filling as a charged skill charges, a notch at each
  charge level, **max** at the top until you let go. It shows charged skills as you hold
  them (the game sends no other cast of yours). Arrange it where you like, as wide as you
  like; the bar sits in the middle of its box's height. Its settings are beside it on the
  overlay (arrange, then ⚙), a tab each, and a sample cast runs on it while you arrange,
  so you see each change: the **look** (solid, thin, segmented, gradient or framed, a
  colour of your own or the theme's, round or square ends, how thick, the level marks,
  whether the empty bar shows between casts, and whether its effect runs along it then
  too); the **text** (the icon and the name on
  or off, the time left, left and whole, or none, the name and time over, on or under
  the bar, and their size); the **effect** on it (the vitals arcs' own, as strong,
  bright, big and fast as theirs, or one picked here with its own strength, brightness,
  size and speed; it runs along the bar's top rim, as big as on a vitals arc however
  thick the bar, and blood along its bottom rim, dripping off); and **where** else your cast shows (the player bars, the vitals arcs:
  turn those off to have it on the cast bar alone).
- **party frames**: your party as a grid of tiles, each filled by the member's HP in their
  class's colour (known once they've fought), with a thin MP strip, ★ for the leader, and
  greyed with ☠ while dead. Shields show striped white past their HP, with the amount in
  the tile's tooltip. The buffs you put on a member and their debuffs (from mobs, rimmed
  red) show as small icons on their tile, with the last seconds counted; the one your
  target is attacking is outlined red, with ⚔. Set up beside it (⚙): a grid or a list, how
  many to a row, their size, the HP as a percent, a value or nothing, names, which
  effects, **HP warning colours** (yellow from half, red from a fifth), a **damage trail**
  (HP lost stays a moment as a pale strip), and the order (the party's, the lowest HP
  first, or by class). For healers, all off to begin with: **mark who needs a cleanse**
  (known) outlines in teal a member with a debuff a cleanse is known to take off, and
  rings the debuff; known means seen: the debuffs a Cleric's or Chanter's cleanse took off
  in our own recordings (Burn, Poison, Bleed, Stun, Slow, Knockdown, Flight Disabled and a
  few more), and any the app sees a cleanse take off itself while the mark is on (kept in
  `cleansable-learned.json` in the config folder; **forget** clears them). A debuff never
  seen cleansed isn't marked, even if a cleanse might take it off; and a cleanse that
  takes off 1 or 2 debuffs may take another one than the marked. **flash when cleansed**
  flashes a tile teal as a cleanse (anyone's) takes something off them; **incoming
  damage** shows in red what each took from mobs in the last 3 s, during a fight; and the
  order **need** puts who needs a cleanse first, then the lowest HP. Whether a member is
  in a cleanse's range can't be shown: the game never sends where you are.
- **cooldowns**: your skills that aren't ready, with time left and charges: as a **list**,
  or as a **timeline** (settings → overlay → cooldowns), a bar from Ready to 100% with each
  skill's icon on it as far from Ready as the share of its cooldown left, sliding to Ready
  as it runs down, its time left on it, and a flash when it's ready. Ready can be on the
  left or the right, its size (70–250%: its icons, times and labels), and its scale: by
  **percent** of each cooldown left, or by **time** left, marked 1, 10, 30, 1m, 2m, 5m
  (the last seconds get the most room; longer cooldowns wait at the end). Icons that
  overlap take turns going see-through, so those under them show; clear of the others,
  they're solid.
- **action bars**: up to six per class, each a widget of its own with no box, as big as what
  it shows. Each is set up beside it on the overlay: arrange the overlay, then **⚙** on a bar
  (the settings' action bars section starts arranging for you). A bar tracks your skills'
  **cooldowns**, the **buffs** on you, **both** (a skill shows the buff it gave you while that
  runs, else its cooldown), or the **debuffs** on you (what mobs put on you). A buff already
  on you as you log in or enter a zone (a mantra left on, a scroll still running) counts
  from then. Skills come
  from your class's own, under **active** and **stigma** (a stigma you haven't equipped can
  be left off); click one to add it, and on the bar as laid out, drag one to move it or
  click it to take it off; **[+ gap]** puts a gap in (as between your hotbar's groups) and
  **[+ row]** starts a new row. Buffs and debuffs: **every one on you**, or only those you
  pick from the named ones on you in the last hour (hover one for the skill it's from and
  who put it on you). A pick is the buff, whatever form of its skill gave it: it stays
  picked through a change of build, another player's version of it, and a restart. An effect with no set length (an
  aura), or one of an hour or more, shows as its icon alone, for as long as it's on you.
  Each bar's **style**: icons or timer bars; icon size and spacing; a row or a column;
  the icons' shape (**square**, its corners slightly rounded; **sharp**, a square with no
  corner rounded; or **round**); the countdown, with tenths under 3 s, coloured (amber in the last 10 s,
  red in the last 3); grey icons on cooldown; a pulse when a skill is ready (for a moment, 5 or 10 seconds, or for as long as it stays ready); the bars' width,
  background and colours (ready, buffs, cooldown); its opacity. Its **preferences**: show
  everything, or only what's running, ready or missing (a buff not on you), and hide out
  of combat; and its **sounds**, each nothing, a chime, a built-in sound or one of your
  sound files
  (settings → sound): when **a skill is ready** again, when **an effect comes on you**,
  when **an effect is about to end**, and when **an effect ends** (one sound at a time,
  "about to end" before the others, and none while the bar is hidden);
  **this bar's sounds** turns them off and on as chosen. **About to end** plays when an
  effect has as long left as **how long before** says (1 to 30 s, 2 at first): once, and
  again after the effect is renewed. An effect has to have had at least a second more than
  that left, so at 2 s one that never has 3 s left stays silent: a mantra lasts 2.4 s and
  is renewed every second, and would sound every time. Effects with no set length, or an
  hour or more, never sound it, and one that's taken off you early only **ends**. It plays
  for everything the bar tracks, so to hear one buff alone, give it a bar of its own:
  **[+ add a bar]**, **buffs**, and pick only that one.
  **[+ add a bar]** adds one (shown at once); **[remove this bar]** takes one away.
  An Assassin's **Insignia**, picked on a buffs bar, shows your stacks (1 to 5) and the
  time they have left, all of them running out together; at 5 it gets a ring that pulses.
- **combat text**: numbers scrolling past as they happen, in four areas, each a widget of
  its own: the damage you deal, the damage you take, the healing you get and the healing
  you give. Each area's ⚙, while you arrange the overlay, sets how its numbers move (an
  arc, a straight line, or a list that stands still), where they sit, where critical hits
  go, what shows beside a number, what's left out, and its colours. **When busy** says what
  happens with more numbers than there's room for one behind the other: **[column]** (the
  default) keeps them in one line, and a number that has to wait pushes the whole line on,
  at once and up to two and a half times as fast, until there's room for it; **[cluster]**
  keeps their speed and puts them side by side, wherever there's room. They're about as
  quick as each other: either way nearly every number is up within half a second of its hit,
  most of them much sooner (longer with very large text or a low speed); what finds no room
  by then is counted into the same skill's number (×2) or left out. When very many come at
  once (15 a second, say), a cluster leaves out a little less with crits in line and text at
  its usual size; with a crit column or large text, a column does. A column needs some
  height to go faster in: in a widget under about 160 px high it leaves out a good deal more
  than a cluster, so make it taller or pick **[cluster]**. Up to three hits a second aren't
  busy: there, at the usual size and speed, both look much the same, each number a full row
  behind the one before (when three land together, the third is up after about 0.7 s). With
  more than three within a second, a column speeds up for a moment and a cluster puts some
  aside. A list has a row for each number, so there it changes nothing. While you arrange,
  each area runs made-up numbers with its settings as they are: a busy spell of about two
  seconds, a few seconds of a slow fight, and again; change a setting, or the widget's size,
  and they begin again with it.
- **party cooldowns**: your party's long cooldowns and party buffs, ready or time left
  (yours from the start, the others' once used). Settings' **party cooldowns by** lists
  them by player, or by class: each class's skills with who has them, ready first.
- **world timers**: rifts, invasions, sieges, Arena of Tactics (NA, EU and LA), resets and
  field bosses (open the world map in game to read them) in your time; hover an event for
  its next three starts. Star (☆) the ones you want and **[★ only]** shows just those, and
  ring the 🔔 for an alert on the meter before one starts and as it starts, with a chime
  (alert sound). The region whose schedule it follows and how long before the alert shows
  (1 to 15 minutes) are in the settings' alerts tab (world timers); the widget's top line
  says which. Also who holds the
  Abyss artifacts (when you open the Abyss map or enter it; not tested in game yet), your
  Odyle energy, and your content tickets: the game doesn't name them (a few are named by
  the game data, "likely" when not proven), so double-click one to give it a name.
  **Your faction's artifacts** (above the Abyss artifacts) says how many of each layer's
  artifacts your faction holds (your server's faction: the meter reads your server when you
  log in), and until when, as the game last said. Each server has its own sieges, so a
  layer read on another server (an alt's) shows both factions' counts and that server, not
  yours. Once a siege time has passed since a layer was read, or it's a week old, it shows
  **?** until you open the Abyss map again. Guides tie the Abyss Corridor's keys to these
  artifacts, but the meter can't see your keys, so it doesn't say whether you can go in.
  Settings → alerts → world timers → **your faction's artifacts** turns it off.
  The **Dimensional Invasion**'s 🔔 alert before it comes from the schedule, since the game
  says nothing ahead: it reads **expected in 5 min (21:30, schedule)**. As it starts, the
  meter waits for the game to open the invasion's entry and then says so, with which
  invasion where that's known and until when you can enter (**Dimensional Invasion:
  Incursion of the Spirits · entry open until 21:33**); the falling chime plays then. Only
  Incursion of the Spirits is named: which of the other two the game means isn't known
  yet, so they read **Dimensional Invasion**. If the game says nothing, no alert shows as
  it starts. That doesn't mean there's no invasion: in some hours our recordings had no
  word from the game, and whether one opened then isn't known. While the game says one is
  on, its row here and its timer pin show the entry's time left, then the fight's; while
  the meter hears the game and it hasn't said, they read **expected (schedule)**, not on.
  Without the game (the meter not capturing), the alerts are the schedule's (**expected
  now (schedule)**). Settings → alerts → world timers → **invasions from the game** turns
  the game's part off: the schedule's alerts only.
- **timer pins**: the events and field bosses you pin (📌 in the world timers, or in the
  pins' settings) as icons counting down, with no box: green while on or up, the accent
  when soon, pulsing when its 🔔 alert is due; the time under each, and its name. Or a slim
  row each, with where a field boss is. **Pins show within** keeps a pin hidden until it's
  on, up, or starting within the time you pick (while arranging, dimmed). The **world boss
  train** adds every field boss up or spawning within a time you pick (in italics). Set up
  beside it on the overlay (arrange, then ⚙): what's pinned and each one's 🔔 alert, how
  far ahead they show, the train, icons or rows, their size, how many to a row, names,
  and by time or as pinned. Field bosses come from the world map, a zone at a time, so open
  it in game now and then; nothing is read from the internet. A boss whose spawn time
  passed more than three hours before its map was last opened (after logging in, say)
  isn't known to be up, since it may have been killed since: its pin reads **?**, greyed,
  after the others, and with **pins show within** set it's left off until you open its
  map again.

- **farming**: what you've gained since you last reset it, and at what rate: a row an
  item, with the amount gained and the rate, and the run's time over them. No title, and
  the widget is as tall as its rows. One small button, **↺** in its top right corner,
  starts the run over: the first click asks (**reset?**), a second within three seconds
  does it. Clicks go through the rest of the widget to the game. It lists Abyss Points,
  Kina (Bound) and Kina to begin with. Everything else about it is set in the panel
  beside it while the overlay is arranged (**⚙**):
  - **[show]**: turn the run time, the reset button, the amount gained and the rate on or
    off each, and
    **everything gained** to add every other item that went into your inventory this run
    (souls, materials, gear, other currencies), the most first. The rate is per hour or
    per minute, over the whole run or only its last 5, 15 or 60 minutes (to see whether a
    spot pays better now than it did). **[reset]** starts the run over.
  - **[items]**: the items listed (click one to hide it), what else you gained this run
    (click one to always list it), and a search by name for any other item. Each shows
    what the run has of it, how many you have, and what you spent or used.

  A run starts with the first thing you gain and ends with a reset or when the app
  closes; the time doesn't stop while you stand still. Only gains count toward a rate:
  what you spend takes nothing off. It reads the game's own count of each stack you
  carry, so the numbers are exact, and it works wherever you are (the Abyss, a dungeon,
  gathering, the market).
- **pet tracker**: the pets you track (the map's **[+]** beside each pet; search one
  there by name, genus or area) with their level, souls toward the next one and every
  area they're found in; a pet whose mobs are in view turns green with how many.
  **[nearest]** shows every pet you still need whose mobs are in view, tracked or not, the
  most first. Right-click a tracked pet to stop tracking it; a tracked pet that reaches max
  level stops being tracked by itself. Which mobs give which souls is from Aion DPS Meter's data; a few mobs aren't
  in it.
- **death popup** (off until you turn it on): a card when you or a party member dies (your
  Force's too), saying what killed them: the skill and who or what used it; their HP
  before the killing blow and what it hit for (with every hit that landed with it: a move's
  hits often land at once) and how far over; the last hits they took (the killing blow's
  in bold); and the effects that were on them as they died, a mob's
  first, named and edged red (held, slowed, burning…), then the buffs as icons. Deaths
  within 2 s of each other share a card ("3 died to …"): with more than two it's a line
  each, without the hits, the first five written out. A death right after a revive is a
  death of its own. A card slides in, stays, then fades. When the game names no skill for
  a death, the card shows the hit that had just taken their last HP, if one did (a tick
  over time); else it reads "no killing hit", with the last HP they had. Hits are kept only
  while a fight is on, so a death with none on (a mob you never hit back) says "no skill
  named" if the game named none, and "no fight on: no hits kept". A party member far out of view may die with nothing told. Names are the
  game's. Set beside it while the overlay is arranged (**⚙**): **whose deaths** (party,
  or only yours), how long a **card stays** (3 to 30 s, 8 at first), how many **last
  hits** (3 to 8, 5 at first), the **effects on them**, and a **sound** with each card
  (off at first; under alert sound's switch), with the **sound to play**: its low chime at
  first, a built-in sound or one of your sound files. While arranging, a made-up card shows.
- **market pins** (off until you turn it on; needs market prices on): the items you pin
  in the market window (**📌** beside an item's star), a row each in the order pinned (up
  to 20), with [A2-Tracker](https://a2-tracker.com)'s asks for them as of your last click
  on its **↻**. Each row: the item's icon and name, its lowest ask on the world shown (the
  market window's world: the one you picked there, else yours), and how it moved since
  the click before (an arrow, ▲ up, ▼ down, ▬ level, and the percentage at first; the
  amount too if you want it); under it, when that ask was seen (**stale** once it's over
  15 minutes old) and your price alert on it, if you set one. No ask reads **no data**,
  never 0. The heading says the world, how long ago the figures were read, and has **↻**,
  the only part of the widget that takes the mouse and the only thing that asks
  A2-Tracker anything: one request a click (two with its World Market column and Kina
  row both on, when the board doesn't carry the chests), never as the overlay starts,
  never on a timer, never while the overlay or the widget is hidden. A click asks nothing
  while the answer for the same pins and figures is under 5 minutes old (the market
  window's read of the same items counts too), and shows that read, saying how old it is;
  a pin added or taken off, or another figure or the Kina row switched, is a new ask, so
  the next click asks. A change is always between two of the widget's own refreshes, and
  the line under the rows says how far apart they were. When A2-Tracker
  asks the app to wait, or refuses it, the widget says so (with the time left, or the
  refusal's ref) and **↻** asks nothing until then. What it read is kept in memory only:
  after a restart it reads **not read yet**, with your pins by name; with prices off it
  shows them by name and says prices are off.

  Set beside it while the overlay is arranged (**⚙**): **[show]**: the figures (the
  **server ask**; the **World Market ask**, the World Market's own lowest: with it on,
  **↻** asks for the world's World Market board instead of the list of your pins; the
  **pool median**; the **cheapest in pool**: the first one on is
  the row's own, the others go under it), the change as **arrow**, **amount** and or
  **percent**, a last row with the **Kina chests' best deal** (which chest is the
  cheapest per million Kina as of the last refresh, its figure, and how it moved; the
  chests come in the same request as your pins, or, with the World Market ask on, in the
  board when it has them and else in one more request), **rows shown at most** (3, 5, 10
  or 20; a pin past them whose alert a refresh meets is named on the **+n more** line),
  and the
  alerts' **flash** (on at first) and **sound** (off at first; the chime, a built-in sound
  or one of yours, under alert sound's switch). **[pins]**: your pins, to move up or down or take
  off. **[prices]**: where the prices come from (A2-Tracker's asks, 5 minutes behind,
  asks not sales), and a link to its site.

  **Price alerts**: open an item in the market window and, under its ask, **price
  alert**: **at or below** and or **at or above** a price you type (a whole number, in
  Kina; for a Kina chest, in its own currency), the first under the second if you set
  both, then **[set]** (or **Enter**); **[clear]** takes it away. It's kept in the
  settings, on this PC only, and shown on the item's row in the widget. It's checked
  against the item's ask on the world the widget reads, the market window's (the one you
  picked there, else yours; the line under the boxes names it). When **↻** brings new
  figures, a row whose ask there meets its alert flashes a few seconds, then keeps a mark
  (**⚑**) until the next refresh, and one sound plays if you want one; with the server
  ask not the row's own figure, the ask that met it is said beside the alert. Only a
  current ask counts: never a stale one, never **no data**. Nothing repeats by itself.

**Alt+E** hides the overlay's widgets from in game, and brings them back. That's for now
only: the overlay stays on (and the next start shows them again), the launcher says
they're hidden and which keys bring them back, and its play button brings them back too.
With the overlay off, Alt+E turns it on. Both hotkeys can be changed (settings → keybinds:
click one, then press the keys): a key with Ctrl, Shift, Alt or Win, or an F key. They go
through Windows' hotkeys (as Questlog's overlay does with its own Alt+E), so Windows gets
them before the game does. They're only held while the game is up, and if another app
already has the same keys, the keybinds say so and it's tried again every few seconds.
One modifier alone (a tap of Right Alt, say) works too, read from the keyboard, but the
game gets it as well: Alt shows its cursor.
**Close with the game** (settings → general) closes Glass Cannon a few seconds after the game
closes. **Reset settings & keybinds** (settings → general, click twice) puts every setting,
keybind and the appearance back to the defaults; the pets you track, starred, alerted and
pinned events, the items starred and pinned in the market window and your price alerts,
each class's action bars and Arcana plan, boss skills you marked, the overlay's layout
and the history stay.

**Hide for game menus** (settings, on by default): the overlay steps aside while a
full-screen game menu is open, the world map among them. Menus send the server nothing, the game keeps its keys from
other apps, and the cursor a menu brings up is the same as the one Alt does, so the
cursor alone never hides the widgets. Every full-screen menu (the inventory, the main
menu…) has a close X at the top right, on the corner's diagonal whatever the UI scale (a
few windows, like the Season Mission, a back arrow instead): while the cursor shows, the
meter looks at a small square there (8.5% of the game's height a side) for that X or
arrow, and steps aside only when one is there. Reward screens (a Monster Cube's after
content, Shugo's…) have no X there but a gold **Confirm** button at the bottom middle: the
meter also looks at a strip there (30% of the game's height wide, its lowest 22%) for
it. Windows that aren't full screen (Attendance…) have their close X at their own top
right, on their title bar: the meter also looks over the top of the screen (its top 60%,
from 30% across) for an X on a title bar. Pop-ups over the game (the banners at login,
with **Don't show again today**) dim the rest nearly to black: the meter also looks over
a band across the middle (from 40% to 95% down) for their flat grey bar, with the dimmed
game under it (a widget over the bar doesn't hide it). Once seen, they stay aside until the cursor goes (a pop-up over a menu dims its X past
seeing; closing the menu hides the cursor). The square and the strip are only looked at:
never saved or sent, and nothing is read while the cursor is hidden, the setting is off
or the game isn't in front. Keep widgets off the corner and the button (one there hides
them; the meter leaves its own widgets out of what it looks at, so one there is never
taken for a menu). The setting's tooltip shows the last checks. With the classic controls,
where the cursor always shows, they're simply looked at every half second.

**Hide for arena screens** (settings, on by default): the overlay also steps aside for an
arena match's two full-screen screens, the line-up (BLUE VS RED) as it begins and the
result (Victory or Defeat, with the score table) as it ends. These come from the match's
own messages, so nothing on screen is looked at: the widgets go as you arrive, come back
ten seconds after everyone has loaded (while you wait for the gates), go again as the
match ends and come back once you've left the arena.

**Hide for loading screens** (settings, on by default): the overlay steps aside for the
game's loading screens too, from the moment the game is told which map to load (or which
server to move to) until a second and a half after you're on it. These are the game's own
messages as well, so nothing on screen is looked at.

**Click-through** (settings → overlay, off by default): every click goes through the
widgets to the game, the meter's, the world timers' and the pet tracker's too. The other
widgets only show things and always let clicks through. Arranging the widgets still takes
the mouse, so they can be moved and resized.

**Fade outside combat** (settings) fades widgets a while after the last fight; they come
back with the next one (the meter under the mouse too). Which ones fade is up to you: the
arrange menu has a column for it, **[fades]** or **[stays]** for each widget (at first the
meter, boss timers, target frame, cooldowns and party cooldowns fade). **Meter fades** gives
the meter a time of its own (or never): with one set, the meter fades then whatever the
column says; **[same]** keeps it with the others. **Hide empty notes** takes the widgets' notes away ("not in a party", "all your skills are
ready", "no target", "your HP and MP show once you're in game"…): a widget showing something
else keeps that (the vitals arcs' stamina and flight power before your HP comes, say), and
one with nothing but its note goes until it has something (it shows while you arrange the
overlay). With the **frosted**
background, Windows lightly blurs the game behind each widget.

## The meter

- **auto / mine / party / all**: whose damage counts. *auto* (the default) follows your
  party: your party's fight while you're in a party or expedition, yours on your own.
  *mine* is only your damage, *all* everyone's nearby. In the *party* view (also an
  expedition you're waiting to start), hover a member for their gear, once they've been
  in view: each slot's piece, its enhancement and item level.
- **dmg / heal / taken / party**: damage dealt, healing done (heals over time and
  self-heals), damage taken from mobs, or your party with each member's combat power and
  gear score, and a ✓ for who's readied up in the party finder. A line under the meter says
  who joins, leaves or readies up. In a party-finder lobby (before the group starts), when
  a game menu opens and the other widgets step aside, the meter stays and shows the party,
  so everyone's combat power and gear score can be checked from the lobby screen. The
  party's order: as the game lists it, or by combat power or gear score, highest or lowest
  first (settings → meter → party order, or click the cp or gs column to go through them).
  The eye at the end of a member's row opens them in the inspect window: their gear,
  stats, titles and skills, looked up in the official character index (see **Inspect**).
  A Sanctuary's room (Abyssal Forge: Ludra, ten players) shows as its two parties, as the
  game's room list has them: each with how full it is, its average combat power and who's
  ready, sorted within itself. Everyone's class comes from the room's list, before they fight.
- The meter's height **fits what it shows** (settings → meter → fit height, on at first):
  its rows, open skill lists and the lines over them, up to 70% of the screen. Off, it's
  the height you give it while arranging the overlay.
- Each player's **combat power** shows by their name (settings → meter → combat power):
  your party's from its roster, anyone else's from when they came into view, yours from
  your login or zone change. **Odyle energy** (settings → meter; charged in brackets) shows
  on the strip at the meter's top, as the game last sent it (at login and as it changes).
- **Theme** (settings → appearance → theme): a colour for everything, or a palette theme
  (seafoam, scarlet, teal, indigo) that gives each part its own; **seafoam light** is the
  one light theme (mint glass, navy text), with colours you pick darkened to read on it. And
  its parts, each following the theme until you pick a colour of your own: the **accent**
  (headings, buttons, tabs), the **numbers**, the **lines** (borders, dividers, the
  windows' frames) and the **fills** (selected buttons, bars, filled rows, with text on
  them that reads); **back to the theme** puts them all back.
- **Glass** (settings → appearance → glass): what's behind the overlay's widgets: its
  **style** (frosted, tinted or clear), its **colour** (the windows take it too) and how
  strong the **tint** is.
- **Text** (settings → appearance → text), as subtitles have it: the font and its size, the
  text's colour (the theme's or any) and opacity, and its edge (the theme's soft shadow,
  none, a drop shadow, an outline, raised or depressed) in a colour of your own (picked
  with no edge, the theme's shadow comes back in it). It shows
  everywhere: the overlay and the windows. What's behind the text is the glass (settings →
  appearance → glass).
- **Class colours** (settings → appearance → class colours): with the bars in class colours, each class's
  colour can be your own (click its swatch); the text on it stays readable, dark or
  light by the colour. They show wherever class colours do; **[reset]** brings back the
  built-in ones.
- **Row style** (settings → meter → rows, with the bars' colour, which rows are filled,
  the party's order and combat power): how each row shows its player's share.
  - **blocks**: a strip of blocks beside the numbers. **bars**: the row itself filled that
    far. **See-through highlight** makes the filled rows as see-through as the tint.
  - **cards**: every player a card of their own, filled as far as their share; when places
    change, the cards slide to their new places and the one going up passes over the
    others.
  - **hairline**: names and numbers only, with one thin line in the row's colour under
    each row: the calmest.
  - **tower**: a race timing tower: each place in a box, how far each player is behind the
    leader in place of the share (damage view), and a small arrow for a second when
    someone gains or loses a place.
  - **podium**: the top three on stepped plinths with big numerals, everyone else a
    compact list under them.
  - **rival**: everyone measured against you: a bar to the right of a centre line for
    players ahead of you and to the left for those behind, and how far in percent; the
    player just above you is the one to catch. (Not in the fight: against the leader.)
  - **tiles**: players as small one-line cards, two or three to a line, so a raid takes
    about half the height.
  - **ladder**: the name on a line of its own, and under it the twelve blocks stretched
    into a strip of lights as wide as the row.
  - **stones**: six stigma stones beside each name, set, half-charged or empty, so they
    show the same twelve steps as the blocks.
  - **pulse**: the blocks become a small chart of each player's last minute, five seconds
    a column, newest on the right, all rows on the same scale (fainter columns: stretches
    the meter wasn't watching; a saved fight shows plain blocks).
  - **ledger**: a small table with no bars: crit rate, back-attack rate and biggest hit
    beside the damage (healing and taken: the total, the biggest and how many), the
    highest in each column in bold.
  - **terminal**: each row a line of text: place, name, a dotted leader, a gauge of
    characters like [####=.], then the numbers.

  Some styles show fewer columns on a narrow meter, so the names keep their room (the
  share or combat power goes first). **Rows move when places change** (on by default):
  in cards, tower and podium the rows slide to their new places, and in the others a row
  settles a little into its new place. Off, or with Windows' setting for less animation,
  rows change place at once, as blocks and bars always do. Nothing moves while places
  hold, and a dozen rows or more changing at once just jump.
- **Click a player** for their skills. Double-click a skill or the target to rename it.
- A fight ends on the boss's kill (**✓**), when the boss resets (**✗ wipe**), when your
  party leaves combat, on a map change, or after 15 s of quiet; **▷|** ends it now. A **☠**
  marks who died. While the target frame widget is off, a live fight shows its target's HP,
  time to kill, stagger and enrage under the fight's name (and its name, when it's one you
  picked), and what it's casting under that (settings → on the meter → target hp, stagger
  & more).
  What still lands on a boss just after it resets (a tick, a hit on its way) is no new
  try and joins no other fight, so it can't add a wipe; the boss's next pull counts again.
- Over the meter, its buttons appear beside the two switches: back (from a saved fight),
  analysis, end the fight, arrange the overlay, history, and **≡** for the settings, in tabs: **appearance** (theme:
  *night*, the default, or rose, lavender, mint, sky, amber, mono, the palette themes
  seafoam (and seafoam light, a light theme), scarlet, teal and indigo, or any colour, and
  its parts; text; glass; class colours), **overlay** (its widgets and how they behave over
  the game), **alerts** (notices), **keybinds** and **general** (status checks, closing with
  the game, recording, sharing your setup, resets; a dot on it when a check needs a look).
  Each widget's own settings (the meter's included) are on the overlay: arrange, then ⚙
  on the widget.
- **Share your setup** (settings → general, or the arrange menu): **[export]** saves your
  **layout** (where each widget is, which show, which fade), **theme** and **settings**
  (each widget's and the app's), as you pick, to a file in the `exports` folder beside the
  app; **[import]** takes one in, the parts picked that it has over yours. Action bars are
  each class's own: the file's classes replace yours (your others stay), and on another
  class than the one it was exported on, your bars take its bars' look (size, spacing,
  countdown, hiding out of combat, what each tracks) with your own skills. What's yours
  alone never goes in a file: the pets you track, hotkeys, recording, the dummy's label,
  the market window's world, its starred and pinned items and your price alerts, your
  Arcana plans, and what's kept by character (tickets,
  the checklist, your trades at the broker).
  The search over the tabs (**Ctrl+F** or **/**) is forgiving: letters in order find a
  setting ("alrt snd": alert sound), a slip is fine ("soudn"), and common words find
  theirs ("opacity": tint, "fps": update rate). **Enter** goes to the best match, **Esc**
  clears the search (opening that setting's tab), and **Ctrl+Tab** steps through the tabs.
- **Summons** (an Elementalist's spirits, a Sorcerer's winds, storms and fire walls, a
  Cleric's servants) count for the player who summoned them: their skills show in that
  player's list. Who that is is decided as each hit lands, so a summon's ID used again later
  by another player's summon doesn't move its damage. A summon whose owner shows only after
  its first hits (its spawn comes late, or names no owner and its first echo does) waits till
  then and is theirs from its first hit (if the fight just ended, its saved copy in the
  history is corrected too); a spirit summoned before the meter started counts from its first echo on
  its owner. Some summons' spawns name their owner by name only: one counts for the one
  player of that name in view whose own spawn matches what the summon's says of them (their
  class and legion), or for you once your class is known and is the one it says (and, when
  it names a legion, your server is known and is the legion's), and waits while that player
  isn't in view or not known yet, until it leaves view or you change maps. One that names no
  legion waits 2 s first (its owner may come into view just after it), and gets no owner if
  it leaves view before then. Two players with that name that nothing tells apart get none
  of it. In *all*, a summon whose owner never shows has a row of its own.
- **Reflected damage** (a mob's Damage Reflection bouncing your hits back at you, a
  Gladiator's Wave Armor bouncing a mob's back at it) counts once, under what reflected it:
  in *taken* as the mob's Damage Reflection, in a Gladiator's damage as Wave Armor (no cast).
  The analysis marks it *reflected* in its skill lists and death recaps, and so does the
  combat text. When the game doesn't say what reflected it, it reads *reflected damage*.

## Analysis

**Right-click a player** (or the chart icon, on the meter or the launcher) for the full
fight; right-click again to close it. Tabs:

- **overview**: DPS, crits, positionals and DPS over time with the target's HP.
- **skills**: every skill with the player's chosen specialties and accuracy (hits the
  target evaded, resisted or was immune to are misses: a stun it resisted too, though the
  hit with it landed; the [boss] tab counts those apart); hover for the tooltip. One row per
  skill: the extra hits a specialty triggers count in their skill's damage and hits, not
  as casts of their own.
- **crits**: how much crits did for each player, then each skill of the one picked: the
  crit rate with the range it's likely in (wide on few hits; hits close together, such as
  one cast's, tend to crit together, so the range counts them as fewer rolls and is wider
  than a coin-toss range), the average plain hit and crit, the **multiplier** (a crit
  against a plain hit of the same skill and hit count; it differs from player to player,
  about ×1.3 to ×2.4; skills whose plain hits average under 200 damage, such as theostone
  procs, get none, since a crit looks several times bigger on those), the share of the damage
  done by crits, and the damage crits and double strikes added over plain hits. Damage
  over time never crits, so only direct hits count here (reflected damage isn't a hit of
  the player's and is left out too): a class with DoTs shows a higher crit rate on this tab
  than on the others, which count every hit. Crit rate depends on the target, so pick one in the target row to compare like with like. A dash means too
  few crits or plain hits to tell (5 of each in one skill and hit count for a player's
  multiplier, 10 for a skill's).
- **rotation**: the opener and a zoomable cast timeline that follows a live fight. On
  yours, a faint band behind a skill's lane is the time it was cooling: a stretch with no
  band is time it sat ready. Under it, **skill intervals**: each button the player
  pressed, how many times, the average and longest gap between presses. For yours also
  the cooldown the game gave it (which often differs from the skill's tooltip, and the
  game shortens some as you fight, so it's the game's number that counts), the share of
  the fight it was cooling, how long it **sat ready** (could have been pressed and wasn't),
  and for skills with charges the most seen and how often you used them all (their
  cooling is the time they had none left; they get no ready time). A skill you pressed
  only before the fight, still cooling as it began (a buff before the pull), says
  "before", with the cooldown the game gave that press. Your skills with a cooldown you
  pressed neither in the fight nor just before it are listed too, greyed, as "never", with
  the skill data's cooldown. The
  footer is your **idle time**: every gap of 1.5 s or more with no press at all (basic
  attacks and charging count as presses), and the longest gap. Buff skills, which hit
  nothing, are here though they're not in the timeline above, and a summon counts as one
  press however many times it hits. Other players get presses and gaps only: the game
  sends no one else's cooldowns. Fights saved by v0.58 or earlier say "no cast data".
- **buffs**: on top, **party buffs**: each buff players put on one another, a row per buff
  and a column per player, with the share of that player's time alive it was on them (the
  game takes most buffs off at death, so a player who lay dead isn't counted short). Hover
  a cell for the share of the whole fight, each caster's part and how often it went on;
  the last row is how long each was dead (until brought back, or back at the start on
  their own), and a click on a name shows that player's buffs below. One buff from
  casters of different builds (two Clerics' Light of Regeneration) is one row. Under it,
  the **debuffs** on the target (pick another in the target row) with each one's share of
  the fight (in a dungeon run, of the fights that target was in) and each caster's. Then
  the buff and debuff timeline with icons (a buff's uptime there is of the time alive
  too, when the player died), and which buffs were up for each skill. Fights saved before
  v0.37 have no times for deaths: theirs are shares of the whole fight.
- **healing** and **taken**: who healed whom (heals on allies, and HP a player's hits
  drain back, included) and what hit whom.
- **deaths**: who died to what, the last hits with HP after each, the healing before, and
  how long until they were revived. A strip across the top shows the whole fight (each
  death over the boss's HP; click one). For the death picked:
  - a **timeline** from the last time they were at full HP (15 s at least, a minute at
    most): their HP with any shield over it, each hit and heal, the boss's casts under it
    (red: the one that killed; amber: ones the overlay warns of) and what mobs had put on
    them (a bleed, a knock-down). Hover it for the moment under the pointer;
  - **the killing blow** (from how much HP, and how far over), the cast it came from and
    whether the overlay warns of that cast (mark it in the [boss] tab if it doesn't);
  - **the same move** on everyone else: how many others it hit within 2 s, and how many it
    reached for nothing (so: avoidable or not);
  - where they **stood** from the boss (in front of it, beside or behind, when it had cast
    in the last 15 s: that's where its facing comes from), the boss's HP then, the
    mechanic going on, who died with them, and how many healers were alive;
  - what was **on them** as they died: the buffs and debuffs, a mob's marked (fights
    saved before this have none).

  Under the list, **what killed**: deaths by move for this fight, and over the session's
  fights against the same boss (12 hours either side). A move the game doesn't name shows
  our label for it or for the cast it's part of, else its number. Fights saved before these
  were kept have the list and the hits, not the timeline.
- **boss**: the boss's casts from its pull, with cast times and when their areas landed.
  Under them, **how the boss held up against you**: for each player and boss, the share
  of their hits from the front or side (outside its staggers) it parried, their crit rate
  outside its staggers from behind and from the front or side, their crit rate while it
  was staggered, and the stuns, knockdowns and other crowd control of theirs it resisted
  (hover for which skills). Skills that crit on every hit (a specialty) are left out of
  the crit rates, and named under the table: a skill counts as one once someone's first 30
  hits of it on bosses since the app started all crit, and is left out for each player
  whose hits of it all crit too. One that crit on every hit so far, but on too few to
  tell, is left in and named as such. After each rate come the hits it rests on and
  the range the rate likely lies in; it's greyed under 100 hits (parries) or 150 (crits).
  These are counts between each player and the boss, not the boss's own stats: the meter
  reads neither your Accuracy and Critical Hit nor its Block and Critical Hit Resist (no
  message of the game's it has decoded carries them), and two players on one boss can be
  far apart (one had a third of their hits parried where another had none). Fights saved
  before this version say "not recorded". The skills tab has a **parried** column too: the
  share of each skill's hits that were parried.

**[copy text]** and **[copy image]** put a summary on the clipboard for Discord.

## History and dungeon runs

The **clock icon** (on the meter or the launcher) opens the history window with your
fights, dungeon runs, bosses and PvP sessions; click a fight to show it on the meter. The
history keeps the last 1,000 boss fights and the last 1,000 other fights (kept apart, so
short fights don't push out a raid's pulls); settings → general → **history keeps**
makes that 400, 2,000, 5,000 or 10,000 fights in all (fewer deletes the oldest at once),
or **[everything]**: no limit, and nothing is ever deleted, so the history's folder, the
app's memory and its start-up time grow for as long as you play.
The window lists the newest 400 (and the rest of the dungeon run the last of them is in);
**[older]** or **[all]** under them brings the rest, and **[newest 400 only]** goes back.
When a kind is full, a line under the list says so: the oldest of that kind is deleted
with each new fight. The newest 400 are kept whole; an older fight is kept without each player's
skills, which its analysis still has, so it shows on the meter as it did. Each keeps its full analysis; a fight marked *summary only* was saved by a version
before 0.42.0, which kept the analysis of the newest 50 only.
Fights in a dungeon are grouped into **runs** with the dungeon, mode, fight time, bosses,
damage and, when the game says it was completed, the clear time (✓) and each stage's
time; your fastest clear and stages of a dungeon and mode get a ★. Right-click a run for
one analysis of all its fights, or a fight for that fight. A run is one entry into the
dungeon (older fights: no break over 10 minutes and no boss fought twice). **[clear]** at
the bottom deletes every fight, dungeon run and PvP session (it asks first); a dungeon
you're in at the time keeps grouping its next fights as a run.

Fights are saved as they end, whether the overlay is showing or not. Closing the app (or
the game, with **close with the game** on) ends the fight going on and saves it too.

**Personal bests**: your highest DPS and fastest kill against each boss show during the
fight on the meter's boss line, or the target frame while it shows (green while you're
beating it), and as ★ tags on the fights in the history that set them. They're kept per
character, count every kill you were in, and [clear] resets them.

**Raids** ([raids] in the history): the Sanctuaries (Abyssal Forge: Ludra and the others),
their runs and their fights. Every boss wipe says how far it got, as the boss's lowest HP
("✗ wipe at 72.9%"), and the wipe that got a boss lowest is your **★ best try** against it
(per character).

**Attempts** (the flag icon on the launcher, or **[attempts]** at the bottom of the
history): a window with each character's tries at every boss, a tab per character. Each
dungeon or raid, in each mode, lists its bosses in the order you first tried them with
their tries, kills (✓) and wipes (✗), and the best of them: your fastest kill, or until
the first kill the lowest the boss got. The tabs narrow it: **[raids]** (the
Sanctuaries), **[dungeons]** (Expeditions and Transcendence), **[sealed & strongholds]**
(each Sealed Dungeon and Stronghold, cleared once, with its boss) and **[field & other]**
(field bosses, the three Dimensional Invasions, and anything else). It counts every boss
kill and wipe from when it was added (starting with the fights already in the history),
and the history's [clear] doesn't touch it: its own [clear] forgets one character's tries
(it asks first). A boss the meter never saw spawn has no name to file it under, so it
isn't counted.

**Black market** (the shop icon on the launcher): what the Black Cloud Merchant offers each
character this hour. Open it in the game's shop (H), on each of its pages (Special, Pets,
Skins), with the meter open: each page's offers show here, with their icon, name, price
and discount, and whether they're bought. Each pet shows how far your characters have it
(as the game last sent your pets): its level and the souls toward the next (Lv 2 · 25/75),
named in red while there's more to get, in the theme's colour once it's maxed. Skins,
outfits and wings say whether one of your characters has them (**have**, in the theme's
colour) or not (**missing**, in red), as the game last sent your collection (see
**Collection**); **[hide what you have]** leaves out what there's nothing more to get from.
Hover a Theostone for what it does. Each offer says how often you've seen it on offer: each page of each of
your characters counts once an hour, so it's only what you've seen (nothing is looked
up anywhere). **[worth a look]** shows just the pets, skins and wings you don't have, and what
you've rarely seen. The offers change on the hour, and differ per character: a page from before the
hour turned is dimmed until you open it again. When you open the merchant in game, this
window opens by itself (without taking the focus from the game), once a visit (closed while
you go through the pages, it stays closed), and goes again when you leave the merchant: its
Exit back to the Shop, or closing the Shop (the game's cursor hiding). Turn that off in the
settings (general → **open the black market with the game's**).

**Market** (the price tag on the launcher): the market's prices, an item looked up on a
market site, and your own trades at the trade broker. Prices of other players' listings
never reach the meter: the game sends them over its own encrypted web connections, not
the one Glass Cannon reads. So the prices this window shows are
[A2-Tracker](https://a2-tracker.com)'s, read from its public data under a licence it gave
Glass Cannon; and it opens the market sites in your own browser.

- **[market]** with prices on (settings → general → **market prices (online,
  A2-Tracker)**, on to begin with): A2-Tracker's list for one world. It opens on your own
  world (the meter learns it the first time it sees you in game); **prices on** picks
  another (kept in the settings), and the line beside it says which world is shown. With
  no world known and none picked, it asks you to pick one and asks A2-Tracker nothing.
  Nothing is asked when the window opens: type an item's name and press **Enter** (or
  **[search]**, or stop typing for a moment), or **[show the current asks]** for the
  first page. **[current asks]** lists the items someone is selling now, **[whole
  catalogue]** every item A2-Tracker knows. Click a column's head to sort by it (again:
  the other way): name, ask, listings, last seen, and in a wide window grade and level;
  **[filters]** narrows the list by grade, category, tier and a level range (the choices
  are the ones A2-Tracker's answer offers) and sorts by any of them. The list comes 50 a
  page (**«** **‹** **›** **»**, and which page of how many). Each row has the item's
  icon (the app's own, where it has one), its name in its grade's colour, the lowest ask
  in whole Kina, how many are listed, and how long ago A2-Tracker saw that ask; one seen
  over 15 minutes ago, or with no time given for it, is marked stale (**!**), and an item
  with no ask says **no data**,
  never 0. **[↗]** opens the item on the site picked above, **[ID]** copies its ID and
  **[name]** its name (the game's own market search takes a name, not an ID). In a
  narrow window the grade and level go first, then listings and when seen move under the
  name; the name, the ask and the buttons stay. Under 680 px a row leaves **[name]** out,
  so the item's name keeps its room (the item's own page has **[copy name]**).

  **Recent searches**: your last 8 searches in this tab show under the box while it's
  empty and has the cursor, once you click in it, press **↓** or empty it (not when the
  window just opens with the cursor there: **Esc** then still closes the window). **↓**
  goes into them, **Esc** shuts them. Emptying the box while they show asks nothing (you're
  there to pick one): **Enter** or **[search]** asks for the whole list. Pick one to search
  it again exactly as if typed and Entered: the same rules, so it asks nothing when that
  search is the one shown, and one request at a time. A search is kept when you press
  **Enter** or **[search]**, or leave the box with it there. They're kept on this PC only,
  in the window's own storage (not in the settings, so never in an export or a shared
  setup); **[clear]** forgets them.

  Click a row (or **Enter** on it), or type an item's ID and press **Enter**, to open the
  item: its ask on the world shown (with its listings and how long ago it was seen), its
  **price history** over **[1 day]**, **[7 days]** or **[30 days]** (the lowest, highest,
  first and last ask of the time, and a chart: each hour's average lowest ask as a line,
  the hour's lowest to highest as a band behind it, or, where A2-Tracker has no hourly
  rows, the asks it saw as steps; where they come too thick to draw one by one, their
  lowest to highest as a band and their average as the line; a gap where no ask was seen;
  point at it, or focus it and use the arrow keys, to read an hour or an ask under it, and
  the period's row it is, if any, is marked; the **mouse wheel** over it zooms in and out
  about the pointer (**+** and **-**, with it focused, about the point read), a **drag**
  moves a zoomed chart along, and a **double-click**, **0** or **[reset]** shows the whole
  time again; zooming asks nothing; with the pointer over the chart every turn of the
  wheel is the chart's, so the window never scrolls under it, and at the widest or the
  narrowest view (15 minutes) a turn further does nothing; move the pointer off the chart
  to scroll the window; in your local time), and its ask **on every
  world** (world, region, side, ask, listings, when seen; click a head to sort; your
  world and the one shown are marked, and the line says where the world shown stands).
  **[← list]** or **Esc** goes back to the list as it was, without asking again (from a box
  on the item's page too); **Esc** on the list closes the window. The item's ask has
  **[copy ID]** and **[copy name]** beside it.

  **If you list it**, under the ask: type a price each (it starts as the item's current
  ask on the world shown, when it has one that isn't stale) and a quantity, both whole
  numbers (one with a decimal part, such as 7490.00, is refused, not read as 749,000), and pick
  **[my server · 10%]** or **[World Market · 20%]**; it shows the price, the **listing
  fee** (2% of the price, rounded down, paid as you list), the **tax** the market keeps
  when it sells, what **you receive** at the Settlement screen (the price less the tax)
  and that less the fee. These are the game's own rates as seen on 20 and 21 December
  2026 (the fees the game took for two listings, both rounded down, and its Settlement
  screens' price, tax rate and amount for their sales); the game calls the tax rate
  "current", so it can change. Both sales paid exactly 90% and 80%, so how the game
  rounds what you receive isn't shown: it's worked rounded down, a guess that can be 1
  Kina off (the tax is what's left). For more than one, it's worked on the whole price: a
  guess, as only one-item listings were seen. It's arithmetic in the window and asks
  nothing; the market picked is kept. Not for a Kina chest (its asks aren't in Kina).
  The rates are written in the app, on purpose: the calculator asks nothing, so it doesn't
  use the World Market terms A2-Tracker's board gives ([world market], below); if the two
  ever differ, the game's own screen is the one to trust.

  Under the item's ask: "what did it last sell for?" answered. A2-Tracker publishes no
  sales; the game's own listing window shows an item's last traded price and its 28-day
  lowest, highest and average.

  Under it all, always: that the prices are A2-Tracker's public view, the lowest asks
  (not what sold) and 5 minutes behind, with **[A2-Tracker ↗]** to open the matching page
  of its site (the list, or the item) in your browser. The site picked to open items on
  doesn't change that: the prices are A2-Tracker's whichever it is.

  What's asked, and when: a page of the list when you search, turn a page, sort, filter,
  pick a world or switch current asks and the whole catalogue; an item's asks on every
  world when you open it, then its history (one after the other); a history when you pick
  its days; your favourites' list when you open **[favourites]**, and the World Market
  board, the drops and the Kina chests when you open **[world market]**, **[drops]** and
  **[kina]** (below). Nothing when a
  star is clicked, when the window opens or while it's hidden (an ask still waiting its
  turn when the window is closed is dropped), nothing on a timer but one more try at a
  busy price history (below), and nothing is fetched ahead. Glass Cannon asks one thing at
  a time, keeps each answer for 5
  minutes (the same view comes from memory, and says how old it is; **↻** asks again
  after that), and sends nothing of yours but the world asked about (and, for your
  favourites and the Kina chests, their item IDs). What it says when
  there's no answer: **asking A2-Tracker…**; nothing found (with a way to the whole
  catalogue or to clear the filters); **A2-Tracker asked us to wait N s** (nothing is
  asked of it till then, however long that is; **↻** comes back once it's over); a busy
  price history, asked once more after about 45 s while the item is still open and the
  window up, then the history read before (if any) or "still busy"; a refusal, with the
  ref A2-Tracker gave (to give it if it goes on: the app asks nothing for an hour); both
  waits hold if the app is restarted meanwhile (it keeps when they end, in
  `a2tracker-hold.json`, and nothing else); couldn't reach A2-Tracker. A list, a world or
  a filter picked from its list is asked for once the pick settles (half a second), so
  the arrow keys can go through them. When asking can't be done, an answer read in the
  last half hour is shown instead, saying why and how old it is. Nothing of it is saved
  or goes in a shared setup.

- **[market]** with prices off: type an item's name (two letters or more) or its ID (**/** or **Ctrl+F**
  goes to the box). It's found in the app's own item data: materials, consumables,
  currencies, gear and the shop's items. Each comes with its icon where the app has one,
  its name in its grade's colour, and what tells items of one name apart (gear's names
  repeat: its level, grade and ID). **[open ↗ site]** opens the item's page on the site
  picked above (**open on**: A2-Tracker to begin with, aion2.exchange, QuestLog, DaevaOS
  or aion2.market; kept in the settings), **[copy ID]** copies its ID to paste in
  any site's search, and **[copy name]** its name, for the game's own market search. **[open the market on …]** opens the site's market, for your
  server where the site has one (QuestLog and DaevaOS do; the meter learns your server
  the first time it sees you in game). Every button says where it goes (the site) before
  you click. A site that can't open what you asked says so instead of opening a wrong
  page: QuestLog has no item page we know the address of (its market opens for your
  server), DaevaOS finds an item on your server's market (so it needs your server), and
  aion2.market covers Europe only. An address is made from the item's ID, its English
  name (for DaevaOS) and your server's number: never your character's name. Nothing is
  asked of A2-Tracker.
- **[favourites]**: the items you starred. Every item has a star (**☆**) at the start of
  its row, and at the right of its heading in its own view: click it (or **Space** on it) to keep the
  item here (**★**), again to let it go. Up to 100 are kept, in the settings, on this PC
  only (their IDs, nothing else; not in a shared setup); with 100, a star says there's no
  room till you take one off. Starring asks nothing of anyone. **2** goes to the tab.

  With prices on, the tab is A2-Tracker's asks for all your favourites on the world shown,
  in one list (the world picker, the column heads to sort, the pages and **↻** work as in
  [market]; there's no search or filter). An item with no ask now still shows, as **no
  data**, and one A2-Tracker doesn't list on that world shows by the app's own name for
  it, as **not in A2-Tracker's list** (on a list of more than one page, those are counted
  on the line above it: prices off shows them all). It's asked for when you open the tab
  (and when you sort, turn a page, pick a world or **↻** there; the window opened on the
  tab, **[show their prices]** asks): not when the window opens, not while it's hidden,
  and not again if the list shown is for the same favourites and under 5 minutes old. A
  star taken off here takes its row away at once, asking nothing (nor when the tab is
  opened again, on a list of one page); one added in [market] shows here the next time
  the tab is opened. Click a row to open the item, as in [market]; **[←
  favourites]** or **Esc** comes back. **[A2-Tracker ↗]** opens A2-Tracker's own list
  (its site has no page for your favourites alone). With no favourites yet, it says how
  to add one.

  **Price alerts here**: the list the tab reads (when you open it, **↻**, a page, an
  order or a world: your own asks) is the one your alerts are checked on, so they cost no
  request of their own. A favourite with an alert shows it under its name (**⚑ alert ≤
  1,250 Kina**; a Kina chest's in its own currency), and **⚑ alert met** while that read
  meets it: its ask current (seen within A2-Tracker's 15 minutes) and at or below, or at
  or above, yours; a stale ask or no data never does. It's the widget's own rule. A read
  that meets an alert on figures it hadn't been met on (a new ask or seen-time, another
  world, or the alert changed) flashes those rows once and plays the alert sound once
  (the market pins widget's sound and choice, when its alert sound is on and so is
  settings → sound's), only while the window is up; the same figures again flash and
  sound nothing, however they come (the app's answer kept for 5 minutes, another order or
  page, or going back to one), and the marks stay till the next read. The line under a
  name is cut short in a narrow window: its tooltip gives the alert whole. The line above
  the list says how many alerts that read meets (on this page, when there are more), with **[only met]** to show only those rows and **[met first]** to put
  them first (kept, as the tab's order is; the column heads still sort by name, ask and
  the rest). Each row's **[⚑]** opens its alert's boxes under it (**at or below**, **at or
  above**, **[set]** or **Enter**, **[clear]**, **[×]** or **Esc**): the same alert as the
  item's own boxes and the widget's, each following the others, asking nothing. The
  widget checks it only when the item is pinned (📌); the boxes say which.

  With prices off, it's your favourites as the app's own item data has them (the newest
  first; one the app doesn't know reads **item** and its ID), each with its site link and
  **[copy ID]**, and nothing is asked of A2-Tracker.
- **Pins and price alerts**: beside every star there's a **📌**: click it to pin the item
  to the overlay's **market pins** widget (turn it on in settings → overlay), again to
  take it off. Up to 20 are kept, in the settings, on this PC only (their IDs; not in a
  shared setup); pinning asks nothing of anyone. An item's own view has its **price
  alert** under its ask (see the overlay's market pins above): your thresholds, kept the
  same way, checked on the widget's refresh when it's pinned and in [favourites]' list
  when it's starred.
- **[world market]** (prices on; **3**): A2-Tracker's **World Market board** for the world
  shown: every item it tracks there, with your world's lowest ask beside the World
  Market's own and the asks on its **pool** (the worlds that share a World Market with
  yours), the region and every world. It's asked in one request when you open the tab and
  there's no board for that world under 5 minutes old, on **↻**, and when you pick another
  world; never at start, while the window is hidden, or on a timer. Then everything else
  is done in the window and asks nothing: the column heads sort the whole board (not just
  a page; no data last either way, ties by name), 50 a page; the search box (**/**) finds
  an item by name or ID; **[out]** and **[in]** pick the way; **by** picks what the
  estimate goes by; and **[filters]** has the least of the pool's worlds with an ask (3 to
  begin with, 0 for any), category, rarity, the least profit in Kina and **[listed on my
  world]**.

  The columns: the item, **profit** and **%** (the estimate, below), **yours** (your
  world's lowest ask), **pool med.** (the median of the pool's asks, one a world), **WM
  ask** (the World Market's own lowest), **cheaper** (where it costs less to buy, your
  world or the World Market), **pool low**, **place** (your ask among the pool's: lowest,
  below, at or above its median, highest), and the **region**'s and **all** worlds'
  medians. A row is two lines: the item and the columns the window has room for (profit
  and % always; yours and pool med. from its usual width; more as it widens), then, small
  and on one line, the rest run together (cut short at the window's edge). A column shows
  a million and up short, to three figures (**12.3M**, **+4.57M**, **1.5B**); the exact
  figure is in the row's tooltip, and while the row has the keyboard's focus it shows
  whole: its full name and every figure exact. A screen reader reads each figure with its
  name. No ask reads **no data**, never 0. An ask seen over 15 minutes ago (A2-Tracker's
  own stale time), or with no time given for it, is marked stale (**!**, as in [market]),
  and its line says why, as **(stale: seen 40 min ago)** or **(stale: not known when
  seen)**. It's still shown and still counts in the estimate, the order and the filters,
  as on A2-Tracker's own board, and an estimate that rests on one is in italics and says
  **from a stale ask**. In a window under 500 px wide the **by** picker says only
  **auto**, **WM ask** or **median**; the line above the board names the basis in full.

  The estimate is from asks, not sales, and says so. **Out** (buy on your world, sell on
  the World Market): basis × (1 − the World Market's fee) − your ask. **In** (buy on the
  World Market, sell on your world): your ask × (1 − your world's fee) − basis. The
  **basis** is the pool's median while the World Market isn't open, and its own lowest ask
  once it is (**auto**), or the one you pick. Both fees come from A2-Tracker's answer
  (none is written in the app), worked out exactly and rounded half away from zero to a
  whole Kina, and **%** (against what's paid to buy) to a tenth; no ask or no fee given
  reads no data. The note under the board gives both formulas with the fees, and the World
  Market's terms as A2-Tracker gives them (open or not, when it opens, its fee, your
  world's, the sales tax, the registration fee, the daily listing limit, membership,
  scope). A Kina chest's asks aren't in Kina: no estimate is made for one. Stars work here,
  and a row opens the item as in [market] (**[← world market]** or **Esc** comes back to
  the board as it was). Each row's **[↗]** opens the item on A2-Tracker, and **[A2-Tracker's
  World Market ↗]** its own World Market page. With prices off, it says so and how to
  turn them on, and asks nothing.
- **[drops]** (prices on; **4**): A2-Tracker's **market drops**: asks that dropped by at
  least its threshold, on **all worlds** or the world shown (**drops on**), the newest
  first, at most 100. Each row: the item, its world (and **World Market** when the drop is
  there), the drop in percent, its ask against the reference it dropped from, named as
  A2-Tracker names it (a 7-day average, the previous ask, …), whether it was still
  available as of the time A2-Tracker gives (it may have changed since), and when the
  **alert was sent** (not when the ask was seen). Above them: the threshold, the period,
  how many were recorded and whether the list is cut short, and the delay, all as
  A2-Tracker gives them (nothing is filtered or worked out again here), and that these
  are asks, not sales: a listing can sell or change before you get there. A Kina chest's
  figures are never said to be in Kina. A row opens its item on the drop's own world (its
  asks there now; **[← drops]** or **Esc** comes back); one on a world the app doesn't
  know only has its **[↗]** link. Asked when you open the tab with no answer under 5
  minutes old, on **↻**, when you change **drops on**, and (on the world shown) when you
  pick another world. **[A2-Tracker's market deals ↗]** opens its own page for them. With
  prices off, it says so and asks nothing.
- **[kina]** (prices on; **5**): the trade broker's three **Kina chests** (10,000,000,
  2,000,000 and 400,000 Kina) on the world shown, by what **a million Kina** costs in each:
  the chest's lowest ask × 1,000,000 ÷ the Kina it holds, worked out exactly and rounded
  half up to a hundredth at the end. The cheapest is marked (found on the exact figures; a
  tie marks each), and the others say how much more a million costs in them, rounded half
  up to a tenth of a percent. Each row also has the ask, its listings and how long ago it
  was seen, and the chest's World Market pool per million when A2-Tracker gives one. An
  ask seen over 15 minutes ago is shown, marked **stale**, and left out of the comparison;
  a chest with no ask reads **no data** and is left out too. The figures are in the
  currency A2-Tracker names for them; when its answer names none (as now), none is named
  here. One request asks for the three by their item IDs, when you open the tab and
  there's no answer for that world under 5 minutes old, on **↻**, and when you pick
  another world there; never at start, while the window is hidden, or on a timer.
  **[A2-Tracker's Kina pricing ↗]** opens A2-Tracker's own page for it. With prices off,
  it says so and how to turn them on, and asks nothing.
- **[my trades]**: your own trades at the broker, as the game sent them to the meter
  while it was open, per character, the newest first: what you **listed** (where: your
  server's market, by its name, or the **World Market**; another server's market is
  named by its number, marked as a guess; and the fee it cost, taken from your Kina or
  your bound Kina), which of your listings **sold** (and, when its listing was seen, when
  and where it was listed and its fee), the Kina you **collected** for sales and on which
  market (what the broker paid out: the price less the market's tax, 10% on a server's own
  market and 20% on the World Market, as the game's market screen gave it on 20 December
  2026 and its Settlement screens, as the "current tax rate", on 21 December; it may
  change), and what you
  **bought** (and what you paid). Totals at the top for the time picked (24 hours, 7
  days, 30 days or all), and per item: how many you bought, for how much, and the
  average paid each; how many you listed, and the fees; how many sold. Hover a row for
  the game's ID of it.

  What it can't know: the game sends no price with a sale (its Kina comes when you
  collect it), no message says which sale a collection is for, and a listing that sells
  while you're out of the game sends no sale message at all (not even at your next
  login). When a collection's Kina fits the fee of one listing only, on the market it
  paid out on (in our recordings the fee was 2% of the price, rounded down, on both
  markets, and the collection the price less that market's tax; whether the game rounds
  that down or up isn't shown, as every sale recorded fits either, so both are taken),
  the row says **probably for** that listing and **sold for** the prices that work out
  (one price, or a range of the few that fit, such as 3,989 to 3,991), marked as a guess;
  the listing, and its sale when seen, say **probably sold for** it too. The listing
  needn't have been seen to sell: such a row says it **sold with no sale message**. There's
  no guess when another listing fits, when another collection could only be this
  listing's (one of the two is another listing's, and which can't be told; the same item
  listed again at the same price after a collection is no such case: each collection goes
  to the listing made before it), or when a listing or sale the meter can't check could be
  the one: a listing whose fee it didn't read, one kept by v0.61.0 or before (it doesn't
  say where it went) whose fee could fit, or the sale of a listing it never saw; such a
  listing keeps every later collection on its market unguessed, as it could have sold
  unseen (**[clear this log]** ends that). No message for a cancelled or expired listing
  has been recorded, so the meter keeps such a listing as one that could still sell: a
  guess can name it, and it can keep later guesses away, till **[clear this log]**. A
  listing the meter never saw at all could still be the one: that's why it's a guess. A
  collection kept by v0.61.1 or before doesn't say its market; it's fitted by each
  listing's own market's tax. A fee or a price the meter couldn't read says **Kina
  unknown** (never 0), and so does a total of nothing but those (one with some says **at
  least**): the meter learns your Kina at login and at each zone change, so with the app
  started mid-session the first trades can lack it. Gear or a timed item you bought can
  show as **item not read**. A listing kept by v0.61.0 or before whose fee came from
  bound Kina shows **item not read** and **Kina unknown**: those versions didn't read
  bound Kina, and the log didn't keep what the game sent, so it can't be read again.
  Listings cancelled or run out aren't known yet (none has been recorded), so an unsold
  listing stays "not sold yet, as far as the meter saw". It's from one October recording
  of one character's trades at the broker, and two of Season 2: two listings (one on
  each market) and, the next day, their collections; no Season 2 sale message or
  purchase has been recorded yet. A listing kept by v0.61.0 or before doesn't say where
  it was listed.

  The log is kept on this PC in `trades.json` (the newest 2,000 trades per character),
  never in a shared setup. A trade goes to the character the meter knew you as when it
  came; one that came before the meter knew it was you shows under **[not known whose]**,
  and goes to you (and is kept) once the same login shows who you are (at a zone
  change); else it stays there until the app closes, and isn't kept. **[clear this log]**
  (asks once more) forgets the shown character's trades.

  A market site is opened only when you click one of its buttons, in your browser; with
  prices off, this window asks no site for anything. **1** to **6** pick its tabs
  ([market], [favourites], [world market], [drops], [kina], [my trades]: [my trades]
  moved from **3** to **6**; **3**, **4** and **5** are the new [world market], [drops]
  and [kina]), **/** goes to the search (on [world market]'s board
  when one is shown, with prices on; never while you type in a box), and **Esc** closes it
  (first it shuts your recent searches or a row's alert boxes, and from an item it goes
  back to the list). In a narrow window the longer tab names are shortened ([favs],
  [w.market], [trades]) so the six fit on one line.

**Collection** (the hanger on the launcher): every skin, outfit, wing and Pantheon
decoration in the data, by kind (weapons, armour, accessories, outfits, wings, pantheon)
and slot, with which of them your
characters have (in the theme's colour, with the game's count of it, or a wing's enchant)
and which they're missing (in red), and how many of each slot you have (greatswords 9/56).
**[have]** and **[missing]** narrow it down; search by name, or the gear that looks like
it. The game sends your skins and wings when you log in, so log in (or change character)
with the meter open once; the app keeps each character's, and they count together. A skin
is tied to its items by its art's number and its slot, which every weapon, armour and
accessory skin we've seen matches (and eyewear); a few looks with named art can't be tied,
and the odd skin the game lists that no item in the data looks like isn't shown. The
**pantheon** tab has the Pantheon's artworks, statues and colossi, each with its side
(Light, Dark or all) and stats, marked **placed** when it's in your Pantheon.

**Inspect** (the eye on the launcher): a character as the official Aion 2 character index
(aion2.plaync.com) shows them to anyone. Type a name, pick the server and **[look up]**;
or click one of **your group** under the search; or click the eye at the end of a row of
the meter's party view, which opens the window on that member (your party, an expedition
or Sanctuary group, or a party-finder post you're looking at before you join). Someone
new always opens on their **[character]** tab. With **inspect opens on your own
character** on (settings → general, off to begin with), the launcher's eye opens the
window on you: your name and server as the meter last saw them (it learns both when
you log in or load into a map with it running). It shows
who they are (title, class, level, server, combat power and gear score), then:

- **what they wear**, a card a piece (its lines, skills and stones two to a line): enchant and name in the grade's colour, how many
  times it's exceeded (◆), its level, and how far its lines are soul-bound when not
  fully; then its own **lines**, the **skills** it raises, its **stones** (a dot in each
  one's grade) and Theostone, and its set. Hover a card for its base stats and how far it
  can still be enchanted; a Theostone or a set for what it does.
- **stats** (the six main ones and the gods', each saying what it gives on hover), the
  three **titles** worn with what they give and how many of each kind are owned, the
  **Daevanion** boards and how far each is open, **pet & wings**, their **Arcana**, and
  their **skills**, passives and stigma with levels (dimmed when not on their bars).

**Gear grades.** A piece with lines of its own to reroll (weapons, armour, necklace,
earrings and rings) gets a letter and a score out of 100 at the right of its name, and
the character a **gear** grade under their gear score: the graded pieces' scores,
averaged. A grade says how close the piece's lines come to what Korea's top players of
that class carry on that slot, the way [kisk.app](https://kisk.app/scoring) grades:

- each line counts the share of those players who carry it on that slot, times its roll
  over the largest roll any item of that slot has of it (a skill line counts its share). The share is
  the small percentage after each line, green when most carry it, and a dash when it isn't
  among the eight they carry most, which counts as nothing. Hover a line for the sum;
- the global game's gear rolls some lines where Korea's doesn't, so nobody there can be
  counted carrying them on that slot: Move Speed on earrings, Combat Speed on necklaces,
  Might and Precision on necklaces, earrings and rings, Perfect Chance and Weapon Damage
  Tolerance on chest pieces (the tolerance on helmets too), Double Chance on shoulders.
  Each counts the share the class carries it at on the slot that carries it most (Move
  Speed as on boots, Might as on the weapon), which is how kisk's own table has them;
  the line's hover says so;
- the piece's score is its lines added up, over the best piece of the slot: the six
  lines they carry most (crafted gear holds five, and a Philosopher's Stone adds one),
  all at the largest roll. That piece is 100;
- the letters are kisk's bands: **BiS** from 90, **S+** from 55, **S** from 35, **A** from
  22, **B** from 12, **C** from 5, **D** under that. Korea's gear is ahead of the global
  servers', so a B or an A is ordinary and an S is good.

**[kisk] [aion2index]** over the gear swaps how a piece is scored (also settings →
general → **gear grades by**; it's remembered). Both use the same counts of what
Korea's top players carry; they ask different questions:

- **kisk** (as above, and the one chosen at first) asks how close the piece is to the
  best piece of its slot in the game. A line counts its share times its roll, and the
  whole is held against six of the most carried lines at their largest rolls. A weapon
  with three perfect lines is about half of that.
- **aion2index** (as [aion2index.com](https://aion2index.com) scores) asks how finished
  the piece is for what it can hold as it is. Each line it holds is an equal part of
  100 (a quarter each for four). A line among the slot's most carried lines, as many as
  the piece holds, counts whole; another the class carries (a tenth of its top players
  and more) counts three quarters; any other counts nothing. How big a line rolled
  doesn't count. The bands are **Radiant** from 75, **Strong** from 55, **Stirring**
  from 35, **Dormant** under that. The same weapon with three of the best lines is
  near 100. Its upgrades replace the lines that count nothing, and keep the rest.

A piece scores much higher by aion2index than by kisk; neither is wrong. Ours come out
as aion2index's own pages show, to within a line's part on the odd piece (it keeps
lists of its own of which lines a class wants on a slot).

**[pve] [pvp] [all]** over the gear swaps what pieces are graded against: top players'
PvE gear, their PvP gear, or all of it (also settings → general → **gear grades
against**; it's remembered). Swapping asks the index nothing. The counts are
[cielui.com](https://cielui.com/stats/engrave)'s, of Korea's ranked players' gear in NC's
armory, as of the day the window's last line says; they ship with the app and aren't
fetched. Nothing is projected: a line that isn't fully bound counts at its size now.
Belts, bracelets, amulets and runes aren't graded. Our scores come out as kisk's own do,
to within a few points: its counts are of another day (October 2026, before an update
gave Korea's chest pieces, shoulders, necklaces and earrings lines the global game
doesn't have, which a third of its top players now carry in place of others).

**[daevanion]** (beside **[upgrades]**) shows their Daevanion boards node by node: the
boards with how far each is open; the one you pick as its grid, each node in its kind's
colour (a stat, a unique stat, a rare or legend skill level, dim while locked; a skill's
node has the skill's icon), with what it gives when you hover it; what that board's open
nodes give; and what all the boards give together, stats and skill levels added up. The
boards' nodes are asked of the index when you first open the tab on a character, one
board at a time.

**[upgrades]** (beside **[character]**, over the gear) turns the grades around: the
pieces with the most to gain first, and for each what to do.

- **reroll**: the lines that count least, when a line they don't have would count for
  more; or **reset**, when none of its lines is one top players carry there.
- **hope for**: the lines to land in their place, most valuable first, each with the
  share of top players carrying it and what it would add at most (at the best this
  piece rolls; a roll lands somewhere in its range). The second badge is where the
  piece ends with every reroll landed on the best line left.
- **add a line**: a piece with fewer lines than it can hold has room, and what the best
  line left would add. A piece holds the lines it's made with (three on a normal Unique
  weapon, four on armour and jewellery, five on crafted gear) and one more from a
  Philosopher's Stone, which can be used on it once: so only crafted gear reaches the
  six of the best piece.
- **bind**, when its lines aren't fully soul-bound; **enchant**, when it isn't at its
  most; **stones**, for empty manastone slots; **theostone**, when none is set.

Under **to fill in** are the pieces with nothing to reroll but something of that kind
left, and under **arcana** each Arcana with enchants left, the skills on it few carry,
and the skills a better one would have.

**Arcana** get a grade too, but it's an estimate of our own, not kisk's: nobody publishes
which skills top players' Arcana carry. Each skill counts how widely the class's top
players carry it on their gear (the share after it), times its level; 100 is their four
most carried skills with every enchant on the first of them. The Arcana aren't counted in
the character's **gear** grade.

A graded piece's card has a coloured **corner** (bottom right): click it and the card turns
over to the **best piece of that slot** for the class, what a grade of 100 is made of. Its
lines are the ones the class's top players carry most there, the most carried first, each
with the largest it rolls on that slot and the share who carry it; a tick marks the ones
this piece has, and the line under the name counts them. Click the corner again to turn
it back. (An Arcana's is the class's four most carried skills, every enchant on the
first.) With animations turned off in Windows, the card just changes.

The **star** by a character's name keeps them as a favourite: your favourites sit under
the search, each a click to look up again, the newest first. One line of them shows;
**[+N more]** (or **[edit]**, when they all fit) shows them all, each with an **×** to
take it off, and **[done]** goes back to the one line. The star takes one off too. Drag
a favourite to move it among the others, and they stay in the order you leave them.
They're kept on this computer, up to 60, and aren't part of an exported setup.

**[compare]** sets the character beside another. Type a name and pick a server, or click
one of your group or favourites; the second character is looked up as any is, and stays
to compare with as you look up others. The first is **A** (blue, left) and the second
**B** (orange, right). Everything is drawn the same way round: A's number and bar on the
left, what's compared named down the middle, B's bar and number on the right, the one
ahead in the brighter number and the full-strength bar:

- at the top, the two of them and the count: combat power, gear score, gear grade (once
  pieces of both are graded), equipment (slots where their piece is ahead), Daevanion
  (nodes open), attributes and skills (how many are higher), with the gap under each
  and how many of them each is ahead in;
- **what sets them apart**: a list a side of where each is furthest ahead (attributes,
  boards and skills);
- **equipment**: each slot's two pieces with their gear grades, an arrow pointing at the
  one that's ahead (by item level, else by enchant and exceed). Click a slot for both
  pieces' lines and stones;
- **Daevanion**, **attributes** and **skills**, each one a row. **[differences]** over
  them leaves only the rows where one is ahead; **[everything]** shows them all, the
  level ones dimmed.

The gear grades of both follow the grading chosen above (kisk or aion2index, PvE, PvP or
all gear).

**[swap]** looks the second character up with the first to compare, **↻** asks the index
for the second again, and **[×]** stops comparing.

**[find]** (beside [look up]) lists the characters of the server picked, strongest first:
click a class for that class alone, or **[all classes]**. Each has their level, gear
score, combat power and how long ago they were read. Click a name to look them up, or
**[vs]** to compare them with the character shown. **[the next 50]** reads on down the
ranking, and **[gear score]** puts the ones shown in that order.

The list is [aion2index.com](https://aion2index.com/rankings)'s ranking, a fan site that
reads the official character pages: it holds the characters it has read (the strongest
re-read every hour, others less often), so someone it hasn't read lately can be missing or
behind, and it ranks by combat power only, so **[gear score]** is the order of the ones
shown and not of the whole server. Glass Cannon reads its rankings page, one page of 50
when you open the search, pick a class or ask for more, never by itself, kept for 15
minutes (**↻** asks again); nothing of yours is sent. **[open on aion2index.com]** opens
its page in your browser. Turn it off in the settings (general → **character search
(online, aion2index.com)**) and [find] goes and nothing is asked. If aion2index changes
its pages, the search says it can't read them until Glass Cannon is updated.

A character comes in a couple of seconds and the pieces' lines fill in after, top to
bottom. A look is kept for five minutes (**↻** asks again); the index itself can be a few
minutes behind the game, and knows nothing of a character who has never been listed.

This is one of the five things Glass Cannon goes online for (legion lists, the
character search, battles and market prices are the others). A lookup asks the official index
about that one character (their name and server, nothing of yours), when you click and
never by itself, and what comes back is kept in memory only. Turn it off in the settings
(general → **character lookups (online)**): the eyes go, and nothing is asked at all.
The arcana calculator (below) reads your own cards the same way, when its window is
shown, and the same switch turns that off.

The window shows who you clicked at once: their name, and whatever the list you clicked
them in said of them (class, level, gear score, combat power, legion), over the outline
of a sheet. The index's answer takes its place a second or two later.

To have someone on screen sooner, their lookup starts a moment ahead of the click: when
your pointer rests on their eye or name (not when it only passes over), or presses it.
So the index can be asked about someone you rested on and didn't click: their profile
and what they wear, never each piece's detail, one such lookup at a time. Turn that off
with **look characters up ahead of the click (online)** (settings → general), and
nothing is asked until the click. A character looked at earlier in the session also
comes quicker the next time, as the search for them is skipped.

**Arcana calculator** (the card with a diamond on the launcher): set the Arcana levels you
want for your skills, and it says which can be had together and shows the six cards that
give exactly those, beside the ones you wear. It opens on the class you're playing, or on
the last one you planned for while the meter doesn't know yours; the tabs at the top are
the nine classes, yours underlined.

- **Targets.** Each of the class's 22 Arcana skills has a box for the levels it's to get
  from your six cards together: exactly that many, not at least. **-** is no wish, and
  such a skill can still be on a planned card, to fill it. The skills are listed under the
  card that carries them (Parchment and Compass the actives, Bell and Mirror the
  passives); the Chalice and the Scales can carry any of the 22. So a skill sits on three
  cards at most, at level 4 at most on each: 12. The line over the lists counts the levels
  you've asked for, of the 54 six cards can hold. **now** is what the cards you wear give,
  and **✓ met** says they already give the target. **[use my levels]** takes what your
  cards give as the targets, and **[clear]** takes every target off.
- **max** is the most a skill can have with your other targets as they are, so it moves
  as you set those. The buttons (and the up and down keys in the box) go only to levels
  that can be reached, and a typed number goes to the nearest of them. Hover **max** for
  all of them: there can be a gap. With no cards worn (or [new card] on all six), ask
  every other skill for 1, and the last one can have 3 to 12, but not 1 or 2: six cards
  have 24 places, the other 21 skills take one each, and it has to take the three that
  are left.
- **Targets that can't work** (a card you keep already gives a skill more, more is asked
  than fits, or the cards you wear hold more levels than your targets leave room for) are
  said with the reason, and with what would help: another level, taking [keep] off, or a
  new card. **try** beside a skill gives the levels that would put it right by changing
  that one alone (when no single change would, it says to take some targets off, or to let
  a kept card go).
- **The cards**, in three views: **[current]** is what you wear, **[planned]** the six
  cards that give your targets, and **[changes]** what to do to each card to get there:
  **kept**, **no change**, **enchant +2**, **move levels** (the same skills, but one has to
  go down), **change 1 skill** (on the same card), **new card** (and why) or **add a card**,
  with each skill's level before and after. Each card is laid out as the game's own tooltip
  of it: its enchant and name on a band in its grade's colour, its grade and kind, its item
  level, a diamond for each enchant it can take, and its picture; then its main stat, and
  its skills with the levels they give. In **[changes]** what goes up is green with a ▲ and
  what goes down red with a ▼ (**Lv +2→3 ▲**); a skill that goes is struck out in red, over
  the one that takes its place, in green and marked **new**. The title says **+3 → +5** when
  the card is to be enchanted, and the diamonds are filled for the enchants it has, green
  with a dot for those the plan adds, and empty for those still open. A new card is shown as
  it should end up. A skill in italics has no target: it only fills its card. Of all the
  ways to give your targets, the plan is the one that changes the fewest skills on the cards
  you go on wearing, then moves the fewest levels on them, then needs the fewest enchants. A
  new card starts from nothing, so it's enchanted only as
  far as your targets need, whatever the one it replaces had.
- **Item level and main stat.** The item level is the card's at +0, with its enchants beside
  it as the game's tooltip has them: **90 (+5)**. The main stat of a card you wear is the
  character index's: **Death [Triniel] 20 (+10)**. For a card the plan enchants it's worked
  out, where we know what an enchant adds (1, or 2 on Punishment, Protection and
  Indomitability cards other than Scales; Scales have two stats, 1 on each). Where we don't,
  or the card you wear shows something else, the stat it gives today stays, marked **now**. A
  new card shows its stat only if a card like it was read; not every one was.
- **[keep]** under a card you wear leaves it exactly as it is, whatever its grade, and
  the others are planned round it. **[new card]** plans another in its place. With
  neither, a Unique card with four skills its kind can carry is worked on: its skills can
  be changed and its levels moved, but it never ends with fewer levels than it has now, as
  enchants can't be undone. The list beside them picks the planned card's **family**
  (Vigor, Magic…); another than the worn card's means a new card.
- **Skill levels**: your character's own level of each of the 22 skills, as the character
  index shows it, and what it becomes with the six cards as planned: **16 → 18 ▲ +2** in
  green, **16 → 14 ▼ −2** in red, or just the level when it stays. The index's number has everything in
  it already (what you trained, gear, Daevanion boards and the cards you wear), so the new
  one is that, less what the cards you wear give, plus what the planned ones do; the rest
  is taken to stay as it is. Every skill on the planned cards counts, so one you set no
  target for can change too, when it fills a card or its place on one is taken: those are
  in italics. The levels are as old as the reading of your cards, and the index can be
  behind the game. We know of no largest level, so none is set: a sum above anything seen
  in the game yet (26, of the global characters we read) is only a sum. Until you ask for
  something, or when your targets can't work, only the levels now are shown; and with
  another class's tab open, or your character not read, a line says why there are none.
- **Set effects**: for each family with a card in it now or in the plan, how many you
  wear and how many the plan has, and whether its 2 and 4 card effects are active now, in
  the plan, or lost by it. The effects are the global game's. The four Arcana that carry
  stats and not skills (Key, Hourglass, Dice, Lantern) were seen only on Korean characters
  so far: if you wear one it's shown as it is, never planned. The Frenzy and Purity
  families too were seen only there so far; they can be picked, and the list says so.

**The plan is where your cards should end up, not what a click in the game will give**:
which skill an enchant raises is random, and so is how levels fall when they're dealt out
again. So is the skill that takes a changed one's place: NCSOFT's published table describes
refining for the Korean game, which rerolls one skill you choose, and we haven't checked
that the global game has it. It plans Unique cards only (four skills, five enchants at
most). A worn card of a lower grade counts in **now**, and the plan replaces it unless you
[keep] it. With such cards worn, six Unique ones can't always give exactly the levels you
have now: [keep] the lower grades if so.

Where the limits come from: which skills each card can carry, and how high, is NCSOFT's
published table of Arcana chances for the Korean game, dated 2026-12-23 and read on
2026-12-28; it ships with the app and isn't fetched. The global game is assumed to use the
same lists: we haven't read a table of its own, but every worn card we read, on global and
Korean characters, fitted them. The most enchants a card takes (five on a Unique one) is
from the character index, not from the table.

Another well-known calculator shows a lower **max** in one case. With one Parchment skill
at 12 and one Compass skill at 5, it gives any other Compass skill 9 at most; this window
gives 10, because it tries every way of placing the levels. The 12 is 4 on the Chalice, the
Scales and the Parchment; the 5 is 1, 1 and 3 on the Chalice, the Scales and the Compass;
and the other Compass skill gets 3, 3 and 4 on the same three. No card there has more than
four skills, a skill over 4 or more than five enchants, and nothing in the published table
forbids them. (Put the 5 on as 4 on the Compass and 1 on the Chalice or the Scales
instead, and 9 is all that's left.)

Your cards come from the official character index, the way Inspect reads a character: the
window looks your own character up (by name and server, which the meter learns when you log
in or load into a map with it running) each time it's shown, on **[reload my cards]**, when
you come back to it (a click on it) on another character, and if you turn lookups on while
it's up; never while it's hidden, and what was read in the last 5 minutes isn't asked for
again, except by [reload my cards]. The index can be a few minutes behind the game. The
switch is Inspect's: with **character lookups (online)** off (settings → general), or when
your cards can't be read, the window says so and plans from nothing. So it does on another
class's tab, as the cards you wear aren't that class's. Everything but your cards works
without going online.

Each class's plan (targets, [keep] and [new card], the families picked) is remembered on
this computer, and isn't part of an exported setup. **Esc** closes the window.

**Legions** (the two people on the launcher): a server's legions and who's in each, as
[kisk.app](https://kisk.app/census)'s census lists them. The window opens on your own
character's server (the meter learns it the first time you're in a party, and remembers
it; until then it opens on the server last shown, or on every server). Each legion has
its members seen and their combat power together: click a column's head to sort by it,
and type in the filter to find one by name. Click a legion and it opens to its members,
each with their class and combat power and the **eye**, which opens the inspect window
on them. **[all servers]** goes back to the census, every server by region with how
many characters were seen there and its strongest legion; **[your server]** comes back.

A character's legion in the inspect window (in the line under their name) is a click
too: it opens this window on their server with that legion open to its members. A legion
kisk.app hasn't seen lately isn't in its list, and the window says so.

The lists are kisk.app's, and count only the characters its users' addons saw in the
last 30 days, so a legion's members here can be fewer than it has, and a quiet legion
may not be listed at all. Glass Cannon reads them from kisk.app's own pages: one page
when the window shows a list (the census, a server, a legion), never by itself, kept
for 15 minutes (**↻** asks again), and nothing of yours is sent. **[open on kisk.app]**
opens its page in your browser for the rest of what it has.

**members from [kisk] [aion2index]** (beside ↻, and in the settings) picks where a legion's
members are read from when you open it. aion2index's (the one to begin with) are the
characters [aion2index.com](https://aion2index.com) has read from the official pages, the
strongest first, each with their level, gear score, combat power and how long ago it
last read them: often more of the legion, and fresher. kisk's are who its users' addons saw. The game publishes no
rosters, so neither is the whole legion for sure. A server's list of legions is always
kisk's (aion2index has none); a legion kisk doesn't list can still be read from
aion2index, with **[read its members from aion2index.com]** or, when that's the source
chosen, straight away. Its page is read as kisk's are: one page when you open the legion,
kept for 15 minutes, nothing of yours sent. The window says which site it is asking, and
with aion2index chosen the button at the foot opens aion2index's page for the server.

Turn the lists off in the
settings (general → **legion lists (online, kisk.app)**) and nothing is asked. If kisk
changes its pages, the window says it can't read them until Glass Cannon is updated.

**Battles** (the crossed swords on the launcher): a server's big fights as
[kisk.app](https://kisk.app) reports them (Artifact Sieges, Watcher Kaira, Nahma…), and
any one of them laid out to look into. The window opens on your own server's list, the
latest first, each with when it was, how long it ran, how many killmails and players
kisk has of it, and each side's kills; **[another server]** picks a different one.
Click a battle and it opens round its map:

- **the score**, in a strip across the top: each side's kills either end of a bar split
  between them, with the killmails, players and legions, the busiest minute, and how
  many addons reported it;
- **the map**, most of the window: the ground the battle was fought on (the game's own
  picture of it, as in the map window, where the app has one; else its outline) with
  the deaths counted into squares, brighter for more (**heat**). The wheel zooms (the
  squares get finer as you go in, down to 5 m), a drag moves, a double click goes in,
  **fit** comes back. Rest the pointer on a square for its deaths, each side's kills
  there, the legions that scored most and when; click it and the list beside becomes
  that square's kills. **who won** colours each square by which side scored more of its
  kills, and **each death** shows every death as a mark where it fell (click one for its
  kill). **lists** folds the lists away, and the map has the whole window;
- **addons** (over the map): marks the players whose addons reported the battle, each
  with their name, the way they came and a ring for the 50 m they could see, and shades
  the ground none of them was near. kisk has only what they saw;
- **the clock**, under the map, over kills a minute (one side's up, the other's down):
  **play** (or Space) plays the fight back on the map. The deaths appear as they
  happened, each with a ring opening where it fell, the reporting players move, and the
  score and the lists count up with it, at 30 to 600 times its speed. Click the bars to
  put the clock at a time, drag its line to take it along; the arrow keys step half a
  minute (five with Shift), and Home goes back to the start. Drag across the bars to
  pick a stretch of the battle: the clock then plays inside it. A right click on the
  bars lets the stretch go, and **reset timeline** puts the whole timeline back (the
  clock stopped, the stretch let go; what else you picked stays);
- **[legions]**, **[players]**, **[who beat whom]** and **[kills]** beside the map: the
  legions and the players with their kills, deaths and damage (click a column's head to
  sort, type to filter; a legion's caret opens it to its players); a grid of one side's
  busiest legions against the other's, each square saying how many each killed of the
  other; and the kills themselves, each opening to the damage that did it, by legion.

**Pinning legions to the map**: click a legion's row (or its name in [who beat whom])
and it's pinned. Only the pinned legions' kills and deaths show, in every part of the
window, and the map turns to each death with the first three pinned in a colour and a
shape of their own: a filled mark for a kill of theirs, a ring for a death of theirs
that none of the pinned scored. Pin as many as you like (those past three share a
grey); click a row again, or its chip's **×**, to unpin it.

Everything you pick narrows everything else: a square of the map, a stretch of the
battle, the clock, one side's kills (over the map), the pinned legions, a player, or a
pair of legions (a square of [who beat whom]). The score, the map, the kills a minute
and the lists are then of that alone, the map moving to what's left and its old picture
fading into the new. A chip for each thing picked sits over the map (**×** lets it go),
and **clear all** lets go of everything. Names are shown whole: in a narrow window a
row's name takes a line of its own, with its numbers under it. A player's assists and damage are kisk's own
count over the whole battle, and stay so whatever is picked.

The **eye** beside a player opens the inspect window on them, and the two people beside
a legion open the legions window on it.

The reports are kisk.app's, put together from what its users' addons saw and sent in,
so a battle here is never every kill of it: the window says how many addons reported,
and **addons** shows where they were. Glass Cannon reads kisk's own pages: one for a
server's list and two requests for a battle, only when the window shows them, never by
itself, kept for 15 minutes (**↻** asks again), and nothing of yours is sent. It never
reads a single kill's own page (kisk asks automated readers to leave those alone).
**[open on kisk.app]** opens its page for the battle in your browser. The map's picture
is not read from anywhere: it is the one the map window has. Turn battles off
in the settings (general → **battles (online, kisk.app)**) and nothing is asked. If kisk
changes its pages, the window says it can't read them until Glass Cannon is updated.

**Checklist** (the checklist icon on the launcher): each character's Odyle energy (basic
and charged) and its weekly sources, with how much of each is done this week and when
the week starts again (Wednesday 07:00 UTC, 16:00 in Korea). The weekly Kina buy of Odyle
Energy at the trade guild (20 a week) comes from the game: log in, or open a shop, with
the meter open. The two weekly conversions into Odyle Energy (16 and 4 a week) aren't in
anything the game sends that we've found, so tick them with **[+]** and **[−]**. Each
character keeps its own, and all of it starts again at the weekly reset. Characters are
told apart by name alone (here and in their tickets), so two of yours with the same name on
different servers would share one entry, which stays on the server it was first seen on.

Under them, the character's **tickets** as the game last sent them (at login and at each
zone change): entries left (+ charged), or a time ticket's time left (+ extra time; as
sent, not counted down), the most ever seen (**max seen**: the game never says the
maximum), and where one was last used. Odyle energy shows when its next +15 comes if it
isn't full (every 3 hours from 07:00 UTC; the game doesn't say how much is full, and
membership raises it). The game doesn't name its tickets: Odyle energy is certain, four
more are named with a **likely** tag (hover it for why: Shugo Festival reward keys,
Nightmare entries, Dimensional Invasion reward keys and Ascension Trial entries), and a
**server** tag marks the ones likely shared by your characters on a server. The rest are
**unknown**: **[show unnamed tickets]** lists them, and a double-click names one (your
name wins over a likely one). A list sent while you switch characters goes to the
character you switch to. A change the game sends before the meter is sure who you are
(started after you logged in, until a zone change or a fight in which your class matches)
is kept for no one: the next zone change sends the whole list again.

Between the energy and the weekly sources, **today**: the **Duty Missions** done today
(Journal > Duty, 5 a day), ticked by hand with **[+]** and **[−]**, which start again at
the daily reset (07:00 UTC, 16:00 in Korea, by the game's clock once the meter has measured
how far your PC's is off, else by your PC's; the line says how long until then). Guides say
the 5 a day are for all your characters on a server together, so the count is the
server's (the **server** tag): tick them on the one that did them, and every character on
that server shows the same count, with **[+]** off once the 5 are done. A character the
meter hasn't yet seen log in counts alone until it does. Under it, when the game last drew the character's Duty board (**refreshed today**, or
the day it was last refreshed), as it said at login or the last zone change; a board keeps
its offers, and their date, until the game draws new ones. Nothing the game sends has yet
been shown to say how many missions you've done, so the meter doesn't count them. Turn the
part off in the settings (general → **checklist: today's duty missions**).

**World PvP**: while you fight players outside your party (as in the Abyss), a line under
the target shows your kills and deaths and the damage dealt and taken; hover it for the
opponents. The history's [pvp] tab keeps each session.

**Dummy mode** (history → [dummy]; on by default): hit a Training Scarecrow and the meter
counts your damage only and times a run (30 s to 5 min, 1 min by default) from your first
hit. A line under the target shows the run's time and your pace against your best clean
run of that length. A run you keep up to the end is saved when the fight ends; one you
stop early isn't. A run is *clean* when no other player buffed you or debuffed the dummy,
so it compares fairly. The [dummy] tab lists your runs (double-click one to label it, with
a gear set or a rotation; right-click to delete it), each label's average, and compares any
two you click: the DPS difference, the difference at the same crit rate (what's left once
crit luck is taken out), and each skill's damage. Give new runs a label with [label].
Click one run for its **skill intervals** (as in the analysis window's rotation tab, over
the run's time: presses, average gap, cooldown and time sat ready per button, and your
idle time); two runs compared show them side by side, earlier → later. Runs saved by
v0.58 or earlier say "no cast data".

**Pet souls** (settings → pet souls): a kill that gives a pet's soul shows on the meter with
how many it has toward the pet's next level (5 to summon it, then 25 and 75), e.g. "Red
Spark Ignus soul +1 · 4/25 to level 2". The game sends your pets when you log in, enter or
leave a dungeon and with some other moves, but not every zone change; the meter keeps each
character's from the first time, so it knows them even when started in between.

**Boss casts**: under the boss's HP on the meter (settings → boss casts; the target frame
has them instead while it shows), what it's casting with a bar and the time left, then,
for skills that mark the ground, how long until they land; between casts, what it cast
next the last time you fought it, with a countdown. Times run from the
boss's pull, so they line up from one fight to the next; its routine skills are left out.
The analysis window's **[boss]** tab lists every cast of a fight; most boss skills have no
name in the game data, so double-click one there to name it.

## When the meter shows no fights

The launcher's status line says how far the meter got: waiting for the game, waiting for
it to connect, capturing on an adapter (named), or an error. Settings → general shows
whether Npcap and the game data loaded.

**Packets dropped**: the meter's bottom line says so when the capture missed packets (the
PC was busy), with how many: the fight's numbers may be a little low. It goes a minute after
the last drop.

**Two game connections at once**: the launcher's list says so, under the game, when two
connections of the game keep sending its messages at the same time, taking turns, with how
many messages came that way since the capture started. Every hit on both counts, so fights
then may read high. Two copies of the game running on one PC would do it, or a ping reducer
that passes the game's connection on twice; the game itself keeps one connection at a time
(a new one when it changes server, which doesn't count; it has never happened in our
recordings). Nothing is left out to make up for it; with two games open, close one.

**Ping reducers and VPNs** (ExitLag, GearUP, WTFast, NoPing…): these reroute the game's
connection, often through a relay on your own PC, which passes it on in a tunnel of its
own. The meter follows the game's connection wherever it goes: to the relay, it reads it
off your PC's loopback traffic (where the game's messages still are); to a VPN's adapter, on
that adapter. Reading loopback needs Npcap's "Support loopback traffic" (ticked by
default): if it was unticked, the launcher says so; reinstall Npcap with it ticked. If the
game's connection moves while you play (a ping reducer turned on or off), the capture
starts again on the right adapter within a few seconds.

**Npcap for administrators only**: with "Restrict Npcap driver's access to Administrators
only" ticked when it was installed, the meter (which runs without admin rights) can't
capture. Reinstall Npcap with it unticked.

## When the overlay is slow

If the overlay gets slow after some hours (combat text coming late, the widgets lagging),
the app has already kept notes on it: **overlay-perf.log**, in
`%APPDATA%\io.github.xinjalin.glass-cannon` (paste that into Explorer's address bar). Once a
minute while the overlay shows, it adds a line: how busy the overlay and each of its widgets
were, how much each one holds, and how much memory the app uses, so it can be seen when it
began and which widget it was. It holds numbers, and the names of the widgets and of the
app's own parts: no player names, no chat, nothing about your fights. It never leaves your
PC by itself. Past 2 MB it goes on in a new file, and the one before is kept beside it as
`overlay-perf.old.log`.

Reporting a slow overlay? Send both files along: they help a lot. Take them before you delete
anything, and say about when it got slow. Closing the app and starting it again starts the
overlay afresh.

## Windows

The launcher, settings, history, attempts, checklist, black market, market, collection, inspect, arcana calculator, legions, battles, map and analysis are windows, with the same lights at
the top right of their title bars (keep on top, and close; each with a small mark). The
launcher also has minimise; the other windows don't, since they have no taskbar button to
come back from: close one, and its button brings it back. Each opens where you last left it
(the first time beside the launcher, or in game, or with the launcher minimised, in the
middle of the screen). Like the launcher, the windows have a solid background, whatever
the tint or background chosen (those are for the overlay's widgets over the game): their
own dark one, or a palette theme's (seafoam light's is light), or your background colour;
the theme gives their accents.

## Map

The launcher's map button opens the **map**: each world and Abyss map (Verteron, Altgard,
Eltnen, Morheim, and the three levels of Reshanta) with its zones and their names
(Questlog's map pictures and zones). **[pets]** and **[gathering]** at the top of its list
switch what it shows; it remembers the one you were on.

**Pets** puts a dot wherever a mob that gives pet souls spawns, in its genus' colour (Fera red, Natura green, Cogni blue, Varian purple, Special gold).
Zoom in for the smaller zones' names. **[+]** beside a pet tracks it for the pet tracker
widget (not one you've maxed). The list beside it has the
pets on that map, and the filters under the search choose which, on the list and the map:
**[all]**, **[missing]** (pets you have no copies of: never summoned), **[needed]** (the
default: not summoned or below max level) or **[tracked]**, and each genus on or off
(click Fera, Natura, Cogni, Varian or Special). Missing and needed go by your pets as the
game last sent them (at login, changing character or entering a dungeon); a search looks
through every pet, by name, genus or area;
pick a pet, or click a dot, to light up its spawn points and see the areas it's found in
and how far along it is. Picking a pet in the list moves the map to its spawns, switching
to the map with the most of them when it isn't on the one showing. The pets you track show in green. You show as a ring on the map
you're on, once the meter knows where you are. Scroll to zoom, drag to move, double-click
for the whole map. The spawn points are from Aion DPS Meter's data (MIT); a recording in
Altgard puts the game's mobs on them, 2.4 m off at the median.

**Gathering** puts a dot wherever a material is: Orichalcum ore, gems (diamond, ruby,
sapphire), herbs, logs, berries, vegetables, shellfish and Odyle, each kind in its own
colour; and the collectables, hidden cubes and Empyrean traces (hidden at first: there are
a lot of them). The list has this map's materials by kind with how many spots each has;
**✓** shows or hides one on the map, or a whole kind from its row, and the map remembers
your choice. Pick one, or click a dot, to light up its spots and see the areas with the
most. The spots are Questlog's (about 13,600); the ones in the game's own files sit on
them, 0.4 m off at the median.

Only the map showing is kept in memory, drawn as Questlog draws its own: in levels of
detail, a piece at a time.

## Names

Players are named when they come into view, after a zone change, or when they start a
fight; until then they show as `#ID`. Mobs and NPCs are named from the game data; the few
it doesn't have (and mobs already there when the meter started) show as **Unknown**, with
their type in the tooltip: double-click the target on the meter to name one. You're
recognised on your first hit on a real mob.
