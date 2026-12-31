// The companion: a small shugo that lives on the edges of what's on the page. It stands, walks,
// runs, sits with its legs over an edge, jumps from one to the next, drops to one below, goes by a
// door or off the side of the screen to one it can't get to, naps, nyerks when it's clicked, and
// can be picked up and dropped. The page it lives in (the launcher's or the overlay's) says where
// it may stand, what it had better not cover, and how a sound is played; all else is here.
//
// What it costs is held down by a few rules, each with a test (mate.test.mjs):
// - only transform and opacity are ever animated. A walk is one animation of the box's transform
//   for as long as it takes, a jump one of the box across and one of what's in it up and down; the
//   frames of a picture strip are a CSS animation in steps;
// - nothing runs by the frame. What it does next is decided on one timer, never faster than
//   every 400 ms; what ends (a walk, a wave) says so by the animation's own event; a drag goes by
//   the pointer's events;
// - out of sight (the page hidden, or the host says so) nothing runs at all: no timer, no
//   animation;
// - a picture file is fetched when something in it is first wanted.
// Words are set with textContent.

const Mate = (() => {
  // How wide its picture is on the page, in CSS pixels (its frame is 256 x 320).
  const SIZES = { small: 96, medium: 128, large: 176 };
  const FRAME = { w: 256, h: 320 };
  // Where things are in a frame, in the frame's own pixels, unless a sheet says otherwise: the line
  // its feet stand on, the line it sits on, where the pointer holds it, and its body (what can be
  // clicked, down to the line it stands or sits on).
  const FEET = 304;
  const SEAT = 232;
  const GRIP = { x: 128, y: 48 };
  const BODY = { x: 64, y: 36, w: 128 };
  // How far one round of the walk or the run takes it, in the frame's pixels: its feet don't slide
  // by it.
  const STRIDE = 120;
  // What stands in for an animation a sheet doesn't have, or whose file isn't here yet.
  const INSTEAD = {
    blink: "stand", walk: "stand", sit: "sit-idle", "sit-idle": "sit", wave: "talk", talk: "stand", busy: "stand",
    held: "fall", fall: "held", land: "stand", sleep: "stand", wake: "stand", run: "walk", leap: "fall", air: "fall", gaze: "stand", feed: "wave",
  };
  const SEATED = new Set(["sit", "sit-idle"]);
  const AFOOT = new Set(["walk", "run"]);

  // The timer: at the fastest, and at an easy pace (when the ledges are read again too).
  const BEAT_MS = 400;
  const EASY_MS = 2000;
  // After the host says the layout changed it's read at the fast pace this long: panels take a
  // moment to come to their places.
  const SETTLE_MS = 1200;
  // Pixels a second, each second: falling, and in a jump, which hangs in the air a little.
  const GRAVITY = 2600;
  const JUMP_GRAVITY = 1600;
  // The curves of a thing thrown: up (ever slower) and down (ever faster), as the square of the time.
  const UP = "cubic-bezier(0.333, 0.667, 0.667, 1)";
  const DOWN = "cubic-bezier(0.333, 0, 0.667, 0.333)";
  // What a press may move and still be a click.
  const CLICK_PX = 5;
  // A ledge that moved no further than this takes it along.
  const RIDE_PX = 48;
  // What it isn't to stop in front of is asked for no more than once in this long.
  const OFF_MS = 100;
  const NAP_AFTER_MS = 4 * 60e3;
  // How long it stands where it was stopped, for its menu.
  const PAUSE_MS = 6000;
  // Held, and nothing heard of the pointer for this long: it was let go and nobody said.
  const LOST_MS = 20e3;
  // One row fading into another.
  const FADE_MS = 250;
  // A picture file that isn't here after this long: it goes on without.
  const FETCH_MS = 3000;

  // What it can jump: this many of its own widths from edge to edge on the level, or this many of
  // its own heights straight up; less of the one with the other. Down, any height.
  const LEAP_ACROSS = 3.4;
  const LEAP_UP = 1.7;
  // Further than this on foot (in its widths) to a jump, it runs; and on a stroll, now and then.
  const RUN_UP = 1.5;
  const RUN_FAR = 3.5;
  // A ledge that ends no further than this from the side of the screen (in its widths): it can
  // leave by that side, or come from it. Nearer than the second it's on foot, else with a jump.
  const SIDE_JUMP = 1.5;
  const SIDE_STEP = 0.35;
  // How far beside the middle of its door it stands: clear of it, where the ledge has the room, else
  // nearer, and at the last nearly in front of it. And how far each way from its middle the door
  // stands on the ledge.
  const BESIDE = [0.66, 0.5, 0.35, 0.2];
  const DOORSTEP = 0.33;
  // The narrowest thing it stands on, in its widths: about as wide as its feet. (On one narrower than
  // its body it's in the middle.)
  const PERCH = 0.28;
  // The next thing at the door hasn't come after this long: the door's sent away.
  const DOOR_MS = 6000;
  // How much it gets about: how often it goes for a stroll or somewhere else (among what else it may
  // do), how it likes the door and the sides, whether it goes straight on from where it's landed, and
  // how long it stands about (and naps, where that's less).
  const ROAMS = {
    little: { stroll: 16, travel: 5, far: 0.6, onward: 0.1, rest: 1.3 },
    some: { stroll: 20, travel: 24, far: 1, onward: 0.4, rest: 1 },
    much: { stroll: 22, travel: 75, far: 1.4, onward: 0.6, rest: 0.5 },
  };
  // Minutes between two lines it says by itself, on average.
  const SPEAKS = { rarely: 12, sometimes: 5, often: 2 };
  // Never sooner than this after anything it said.
  const HUSH_MS = 40e3;
  // How far its words are over its head (mate.css).
  const BUBBLE_GAP = 6;
  // A short word is still to be read.
  const READ_MS = 1200;
  // Not again before this.
  const GAZE_MS = 60e3;
  const FEED_MS = 45e3;
  const CRUMBS = 5;

  const SOUNDS = [1, 2, 3, 4, 5, 6, 7].map((n) => `sounds/nyerk-${n}.wav`);
  const NYERKS = ["Nyerk!", "Nyerk nyerk!", "Akakak!"];
  const LINES = {
    merchant: ["For you, a special price!", "Buy two, pay for three!", "No refunds, nyerk!", "I counted it twice. It's mine!", "Looking is free. Today.", "A fine bargain! For me. Akakak!"],
    scholar: ["It's written here somewhere…", "Interesting! Nyerk!", "I have a scroll for that.", "Knowledge is free. Scrolls are not.", "Shh, I'm nearly at the good part.", "Hm! Page two disagrees."],
  };
  const MANY = ["Nyerks cost extra after five!", "All right, all right! Nyerk!"];
  const WOKEN = ["Nyerk…? Is the shop open?", "I was only resting my eyes."];
  const LIFTED = ["Mind the goods!", "Wheee! Nyerk!", "This is extra, you know!"];

  // What's there to be clicked, for whatever's under it.
  const CONTROLS = [
    'a[href], button, input, select, textarea, label, summary, [contenteditable="true"]',
    '[role="button"], [role="switch"], [role="radio"], [role="checkbox"], [role="tab"], [role="option"], [role="menuitem"], [role="slider"]',
    // What a page hears a click on without its being one of those: a list's and a table's rows (the
    // classes every framed page has for them), the meter's players and what its party is sorted by,
    // and the maps and graphs, which are clicked and dragged anywhere.
    '.gk-pick, .gk-item, #rows .row:not(.party-row), .sortable, canvas:not([aria-hidden="true"]), .ch-hit, .bt-time',
  ].join(", ");
  const NOT_WRITTEN = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit", "hidden"]);
  const written = (el) => {
    const tag = String(el.tagName || "").toUpperCase();
    return tag === "TEXTAREA" || (tag === "INPUT" && !NOT_WRITTEN.has(el.type)) || el.isContentEditable === true;
  };

  const clamp = (v, least, most) => Math.min(Math.max(v, least), Math.max(least, most));
  const meets = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

  // Whether something on a page, or what it's in, is there to be clicked.
  const onControl = (el) => !!(el && el.closest && el.closest(CONTROLS));

  // What the page that has it gives (all places in that page's own pixels, from its top left):
  //   root          the element it's put in: laid over the whole page, above what it walks on, hidden
  //                 from screen readers (it's decoration), taking no pointer itself, and cutting off
  //                 what's outside it (it leaves by the sides)
  //   place         "launcher" or "overlay", whichever page this is: it shows where settings.home says
  //   sheets        a sheet of pictures for each character: { scholar, merchant } (matesheets.js)
  //                   { src, columns, rows, feet, seat, grip, body, animations: { stand: { row,
  //                   frames, fps, loop, stride, ledge }, … } }: each frame 256 x 320 and looking
  //                   right; what's left out is as at the top here. An animation can have a file of
  //                   its own: { src, columns, rows, row, … }, fetched when it's first wanted. And
  //                   `off` (leap): the frame its feet are off the ground in; `release` and `hand`
  //                   (feed): the frame it lets go of the food in, and where its hand is then. `fps: 0`: as
  //                   long as it lasts (air)
  //   door          its door, the same for both: { src, columns, rows, foot, way: { x, y, w, h },
  //                   animations: { arrive, open } }, in frames as large as its own: the line it
  //                   stands on, its doorway, and (open) `opened`: the frame it can go through from.
  //                   Backwards they're the door closing and going. Without one it does without
  //   settings      { who, home, size, sound, quiet, roams, speaks } as companion.rs has them (roams:
  //                   "little", "some", "much"; speaks: "touch", "rarely", "sometimes", "often"), and
  //                   the page's own
  //                   touch    it takes the pointer (at first true)
  //                   stepped  it walks a step at a time, with its pictures (false)
  //                   rate     "full", or "half": every second picture, each twice as long ("full").
  //                            A row with an odd number of them is played whole
  //                   reduced  less motion, whatever Windows says
  //   ledges()      what it can stand on: [{ id, left, right, top, floor, sit, stand }]. The same thing
  //                 has the same id each time. `floor`: the page's bottom; `sit: false`: not to sit on;
  //                 `stand: false`: nothing there to stand on. One it has no room on is left out here:
  //                 narrower than its feet, or so near a side or the top that it'd be cut off
  // and if it has them
  //   bounds()      { left, top, right, bottom } to stay within (the window)
  //   keepOff()     boxes it isn't to stop in front of by itself, nor to jump through; with `pass: true`
  //                 it may go by in front of that one (a ring of arcs that's empty in the middle)
  //   voices        { scholar, merchant }, each { nyerks, laughs, lines }: lists of { file, text,
  //                 seconds }: what it says, and how that's written
  //   play(file)    it's saying something with its sound on: the file to be heard, never the same twice
  //                 running; one of its voices', or without any one of SOUNDS. How loud, and whether at
  //                 all, is the page's. It gives back what's playing (anything with a `pause()`), or a
  //                 promise of it: that's stopped as the next begins
  //   lines         { scholar: […], merchant: […] }: what it says without voices, instead of its own
  //   mood()        what the page's scene is: "space" (it gazes at the stars), "pond" (it feeds the
  //                 fish), or nothing
  //   feeds()       whether there are fish to feed just now
  //   water()       the open water: a box, or a point { x, y }
  //   onFeed(at)    it has let go of the food, which comes down at { x, y } in `ms`
  //   start         { ledge, along }: where it was last put
  //   onPut(place)  you put it down there: the next one's `start`
  //   onBox(box)    where it takes the pointer now: { x, y, width, height }, "all", or null
  //   onDrawn()     it's drawn somewhere else from now on, or its door is: see drawn()
  //   onMenu(at)    a right click on it, at { x, y }: hold(true) as a menu opens for it, and
  //                 hold(false) as that closes
  // And what the page calls is at the end: set, layoutChanged, away, pointer and the rest.
  function create(host) {
    const { root, place = "launcher", sheets, door: doorSheet = null, ledges: readLedges } = host;
    const random = host.random || Math.random;
    const now = () => performance.now();
    const between = (a, b) => a + random() * (b - a);
    const oneOf = (list) => list[Math.min(list.length - 1, Math.floor(random() * list.length))];
    // One of a list of [how likely, what], or undefined where none is likely at all.
    function likely(list) {
      let left = random() * list.reduce((n, [w]) => n + w, 0);
      for (const [w, what] of list) {
        left -= w;
        if (left < 0) return what;
      }
      return undefined;
    }

    let settings = { who: "scholar", home: "launcher", size: "medium", sound: true, quiet: false, roams: "some", speaks: "touch", touch: true, stepped: false, rate: "full", ...host.settings };
    const calm = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
    const reduced = () => settings.reduced ?? calm.matches;
    const roam = () => ROAMS[settings.roams] || ROAMS.some;

    // ---------------------------------------------------------------- what's on the page

    const make = (cls, tag = "div") => Object.assign(document.createElement(tag), { className: cls });
    const box = make("mate");
    const lift = make("mate-lift");
    const mask = make("mate-mask");
    const slide = make("mate-slide");
    const turn = make("mate-turn");
    const hit = make("mate-hit");
    const bubble = make("mate-bubble");
    box.setAttribute("aria-hidden", "true");
    slide.append(turn);
    mask.append(slide);
    lift.append(mask, hit, bubble);
    box.append(lift);

    // Where it is: the middle of its feet (or its seat), on the ledge's line.
    let at = { x: 0, y: 0 };
    let facing = 1;
    let ledge = null;
    let ledges = [];
    // What it's doing: { name, anim, ends, then }.
    let doing = { name: "stand", anim: "stand", ends: Infinity, then: null };
    // The move going on: { since, ms, where, ledge, then, flies, top }, and what draws it.
    let moving = null;
    let motions = [];
    // The way it's going by its door or off the side: { how, until }. `out`: it's gone from here, and
    // not there yet.
    let trip = null;
    let out = false;
    // How many jumps it has made one after the other.
    let chain = 0;
    // When it last came to a ledge, by its name: how many it had been to by then.
    const visits = new Map();
    let trips = 0;
    let running = false;
    let gone = false;
    let away = false;
    let timer = 0;
    let readAt = 0;
    let settleUntil = 0;
    let quietSince = now();
    let bubbleUntil = 0;
    // Where the pointer was last, when, and whether a control was under it.
    let pointer = null;
    let yields = false;
    let press = null;
    // Whether you put it where it is.
    let put = false;
    // And where that was, { ledge, along }: quiet, it goes back there when its ledge has been away.
    // `back`: that ledge's box, as it was when last looked at.
    let kept = host.start || null;
    let back = "";
    // Its menu is open: it stays where it is.
    let waits = false;
    let clicks = [];
    let lastLine = "";
    // The last thing heard of it, the last of each kind, and when; and when it's next to say something
    // by itself.
    let lastSound = "";
    const lastOf = {};
    let soundAt = -Infinity;
    let chatAt = Infinity;
    let gazedAt = -Infinity;
    let fedAt = -Infinity;
    let boxTold = "";
    // What not to stop in front of, as the page last said, and until when that holds.
    let off = [];
    let offUntil = 0;

    // ---------------------------------------------------------------- its picture

    const sheet = () => sheets[settings.who] || Object.values(sheets)[0];
    const scale = () => (SIZES[settings.size] || SIZES.medium) / FRAME.w;
    const wide = () => FRAME.w * scale();
    const tall = () => ((sheet().feet ?? FEET) - (sheet().body || BODY).y) * scale();
    const bodyWide = () => (sheet().body || BODY).w * scale();

    // The files besides its own sheet: "asked", "here", or "none" where there's no such thing.
    const files = new Map();
    function fetchFile(src, then) {
      const img = make("", "img");
      const file = { is: "asked", img };
      files.set(src, file);
      const told = (is) => () => {
        file.is = is;
        if (!gone) then();
      };
      // (Taken apart before it's shown: a row drawn from it is there at once.)
      img.onload = () => (img.decode ? img.decode().then(told("here"), told("here")) : told("here")());
      img.onerror = told("none");
      img.src = src;
    }
    const hereIs = (a) => !!a && (!a.src || a.src === sheet().src || (files.has(a.src) && files.get(a.src).is === "here"));
    // Goes on once these animations' files are here; at once, with all of them here, or asked for
    // before. Meanwhile it stands.
    function having(all, go) {
      const wants = [...new Set(all.filter((a) => a && a.src && a.src !== sheet().src && !files.has(a.src)).map((a) => a.src))];
      if (!wants.length) return go();
      act("stand", { ms: FETCH_MS, then: go });
      const mine = doing;
      let left = wants.length;
      for (const src of wants) fetchFile(src, () => (left -= 1) || over(mine));
      return undefined;
    }
    const TRAVELS = ["run", "leap", "air"];
    const travelFiles = () => TRAVELS.map((n) => sheet().animations[n]);

    function animOf(name) {
      const all = sheet().animations;
      let n = name;
      for (let i = 0; i < 4 && !hereIs(all[n]); i += 1) n = INSTEAD[n] || "stand";
      return { name: n, frames: 1, fps: 8, loop: true, ...(hereIs(all[n]) ? all[n] : all.stand) };
    }
    // The line of a frame that lies on the ledge: a row's own, else its seat's or its feet's.
    const lineOf = (name) => {
      const a = animOf(name);
      return a.ledge ?? (SEATED.has(a.name) ? sheet().seat ?? SEAT : sheet().feet ?? FEET);
    };
    // How long a row takes, at either rate, and how many of its pictures are shown in that time.
    // (One without a pace of its own, `fps: 0`, is stretched over something: the flight's.)
    const lengthOf = (a) => (a.frames / (a.fps || 8)) * 1000;
    const shownOf = (a) => (settings.rate === "half" && a.frames % 2 === 0 ? a.frames / 2 : a.frames);

    const cornerOf = (p, name = doing.anim) => ({ x: Math.round(p.x - wide() / 2), y: Math.round(p.y - lineOf(name) * scale()) });
    const shift = (p, name) => {
      const c = cornerOf(p, name);
      return `translate(${c.x}px, ${c.y}px)`;
    };
    // Its body on the page as it stands at `p`: what it covers. (Its legs over an edge aren't in it.)
    function bodyAt(p) {
      const b = sheet().body || BODY;
      const half = (b.w * scale()) / 2;
      const mid = p.x + (b.x + b.w / 2 - FRAME.w / 2) * scale() * facing;
      return { left: mid - half, right: mid + half, top: p.y - tall(), bottom: p.y };
    }
    // All of its picture, legs and all.
    function pictureAt(p, name) {
      const c = cornerOf(p, name);
      return { left: c.x, top: c.y, right: c.x + wide(), bottom: c.y + FRAME.h * scale() };
    }

    // A strip of pictures on the page: `s`: the file it's from, which says how many it has across and
    // down. `take`: two names for the same keyframes, so that an animation set again under the other
    // name starts over, and nothing has to be measured for it. `ended`: what's next when a row is over.
    function reel(s, all) {
      const el = make("mate-strip");
      const w = wide();
      const h = FRAME.h * scale();
      el.style.backgroundImage = `url("${s.src}")`;
      el.style.backgroundSize = `${(s.columns || Math.max(...all.map((a) => a.frames || 1))) * w}px ${(s.rows || Math.max(...all.map((a) => a.row)) + 1) * h}px`;
      const r = { el, src: s.src, take: "", ended: null };
      // (By its name: the end of one that was replaced meanwhile isn't this one's.)
      el.addEventListener("animationend", (e) => e.animationName === r.take && r.ended && r.ended());
      return r;
    }
    // Plays a row on it, in its own time or in `ms`, `back` to front if so. Whether it moves at all.
    function play(r, a, { ms = lengthOf(a), backwards = false, still = false, ended = null } = {}) {
      const w = wide();
      const n = a.frames;
      const shown = shownOf(a);
      const { style } = r.el;
      // Every second picture: a loop's first, third and so on. One that ends has to end on its last,
      // so of that it's the second, the fourth…: the strip begins a picture further on. (Backwards it
      // ends on its first.)
      const first = a.loop || backwards || shown === n ? 0 : 1;
      const rests = still || shown < 2;
      style.width = `${n * w}px`;
      style.backgroundPosition = `${-first * w}px ${-a.row * FRAME.h * scale()}px`;
      // Where it stays when the animation is over: a loop's first frame, the last of one that ends.
      style.transform = a.loop || rests || backwards ? "none" : `translateX(${-(n - 1 - first) * w}px)`;
      const kind = backwards ? "mate-back" : "mate-frames";
      r.take = `${kind}-${r.take.endsWith("a") ? "b" : "a"}`;
      r.ended = ended;
      style.animation = rests ? "none" : `${r.take} ${Math.round(ms)}ms steps(${shown}${backwards ? ", start" : ""}) ${a.loop ? "infinite" : "1"}`;
      return !rests;
    }

    // Its own strips: one for each file, and a second of the same where one row fades into another.
    let reels = [];
    let shows = null;
    let fades = [];
    function dress() {
      const s = sheet();
      const w = wide();
      const h = FRAME.h * scale();
      Object.assign(box.style, { width: `${w}px`, height: `${h}px` });
      Object.assign(mask.style, { left: `${-3 * w}px`, top: `${-h}px`, width: `${7 * w}px`, height: `${3 * h}px` });
      Object.assign(slide.style, { left: `${3 * w}px`, top: `${h}px`, width: `${w}px`, height: `${h}px` });
      box.style.setProperty("--mate-head", `${(s.body || BODY).y * scale()}px`);
      box.dataset.who = settings.who;
      for (const r of reels) r.el.remove();
      reels = [];
      shows = null;
      fades = [];
      doorAway();
    }
    function reelOf(a, other) {
      const s = sheet();
      const from = a.src && a.src !== s.src ? a : s;
      let r = reels.find((o) => o.src === from.src && o !== other);
      if (!r) {
        r = reel(from, Object.values(s.animations).filter((o) => (o.src || s.src) === from.src));
        reels.push(r);
        turn.append(r.el);
      }
      return r;
    }
    function draw(name, { ms, fade = 0 } = {}) {
      const a = animOf(name);
      const was = shows;
      const r = reelOf(a, fade ? was : null);
      for (const f of fades) f.cancel();
      fades = [];
      const plays = play(r, a, { ms, still: reduced() && a.name !== "blink", ended: () => doing.once && over() });
      shows = r;
      for (const o of reels) {
        o.el.style.opacity = o === r ? "1" : "0";
        if (o !== r && !(fade && o === was)) o.el.style.animation = "none";
      }
      // (The one that comes is there before the one that goes has left: never half of both.)
      if (fade && was && was !== r) {
        fades = [
          r.el.animate([{ opacity: 0, offset: 0 }, { opacity: 1, offset: 0.6 }, { opacity: 1, offset: 1 }], { duration: fade }),
          was.el.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.4 }, { opacity: 0, offset: 1 }], { duration: fade }),
        ];
        fades[1].onfinish = () => shows !== was && (was.el.style.animation = "none");
      }
      const b = sheet().body || BODY;
      const k = scale();
      Object.assign(hit.style, { left: `${b.x * k}px`, top: `${b.y * k}px`, width: `${b.w * k}px`, height: `${Math.max(0, lineOf(name) - b.y) * k}px` });
      return plays;
    }
    function face(way) {
      facing = way < 0 ? -1 : 1;
      turn.classList.toggle("left", facing < 0);
    }
    function still() {
      for (const m of motions) m.cancel();
      motions = [];
    }
    // Put where it is, at once.
    function stay() {
      still();
      box.style.transform = shift(at);
    }
    // Something in `ms`, sooner than the timer is ever set: by the end of an animation of nothing.
    function soon(el, ms, then) {
      const wait = el.animate([{ opacity: 1 }, { opacity: 1 }], { duration: Math.max(1, ms) });
      wait.onfinish = then;
      return wait;
    }

    // ---------------------------------------------------------------- doing one thing

    // `ms`: how long one that loops goes on (one that ends is over when it says so). `span`: how long
    // one that ends is stretched to. `on`: it's part of the way it's going; anything else ends that.
    function act(name, { ms = 1600, then = stand, span, fade = 0, on = false } = {}) {
      if (!on && trip) endTrip();
      const a = animOf(name);
      const stretched = span && !a.loop ? span : undefined;
      const plays = draw(name, { ms: stretched, fade });
      const once = plays && !a.loop;
      // (Nothing said by then: it's taken as over. A picture that isn't drawn says nothing.)
      doing = { name, anim: name, ends: now() + (once ? (stretched || lengthOf(a)) + BEAT_MS : a.loop ? ms : lengthOf(a)), once, then };
      box.dataset.does = name;
      if (!moving && name !== "held") stay();
      tellBox();
      plan();
    }
    function over(what = doing) {
      if (what !== doing || !doing.then) return;
      const { then } = doing;
      doing.then = null;
      then();
    }

    // A move: `where(f)` is where it is with a share `f` of its time gone, `draws` what's animated,
    // each [element, its frames, how it eases], all of it for as long and at once.
    function move({ ms, delay = 0, where, draws, on = ledge, then, flies = false, top }) {
      const from = { ...at };
      still();
      moving = { since: now() + delay, ms, where, ledge: on, then, flies, from, top: top ?? Math.min(from.y, where(1).y) };
      box.style.transform = shift(where(1));
      motions = draws.map(([el, frames, easing = "linear"]) => el.animate(frames, { duration: ms, delay, easing, fill: "both" }));
      const [mine] = motions;
      mine.onfinish = () => motions[0] === mine && arrive();
      doing.ends = Infinity;
      giveWay();
      tellBox();
      plan();
    }
    function arrive() {
      const m = moving;
      if (!m) return;
      at = m.where(1);
      if (m.ledge.id !== ledge.id) visit(m.ledge);
      ledge = m.ledge;
      moving = null;
      still();
      m.then();
    }
    const shareGone = () => clamp((now() - moving.since) / moving.ms, 0, 1);
    // Stopped where it is.
    function halt() {
      if (!moving) return;
      at = moving.where(shareGone());
      moving = null;
      stay();
    }
    const airborne = () => !!moving && moving.flies;

    // On its feet to `x`, at its row's pace. `fast`: it runs, where that's far enough. `beyond`: that's
    // past its ledge's end. `clip`: its door, as doorway() says it: what's past the far post is cut off.
    function go(x, { fast = false, beyond = false, clip = null, on = false, then = stand } = {}) {
      put = false;
      const from = { ...at };
      const to = { x: beyond ? x : placeOn(ledge, x), y: from.y };
      if (Math.abs(to.x - from.x) < 2) return then();
      const runs = fast && Math.abs(to.x - from.x) > wide() * RUN_UP;
      const a = animOf(runs ? "run" : "walk");
      const speed = ((a.stride || STRIDE) * scale() * a.fps) / a.frames;
      let ms = Math.max(200, (Math.abs(to.x - from.x) / speed) * 1000);
      // Over the game it may go a step at a time, with its pictures: as long as so many whole ones
      // take, so that each step comes with a picture and nothing's drawn in between.
      const one = lengthOf(a) / shownOf(a);
      const steps = Math.max(1, Math.round(ms / one));
      if (settings.stepped) ms = steps * one;
      const easing = settings.stepped ? `steps(${steps})` : "linear";
      face(to.x - from.x);
      act(runs ? "run" : "walk", { on });
      const draws = [[box, [{ transform: shift(from) }, { transform: shift(to) }], easing]];
      box.classList.toggle("through", !!clip);
      if (clip) {
        // The mask's far edge on the post, all the way; and what's in it where it'd be without.
        const w = wide();
        const by = (p) => clip.edge - cornerOf(p).x + (clip.dir > 0 ? -4 : 3) * w;
        const slid = (sign) => [from, to].map((p) => ({ transform: `translateX(${sign * by(p)}px)` }));
        draws.push([mask, slid(1), easing], [slide, slid(-1), easing]);
      }
      return move({ ms, where: (f) => ({ x: from.x + (to.x - from.x) * f, y: from.y }), draws, then });
    }
    // To a place on its own ledge; then it turns from the ledge's end, if it came to it.
    function walk(x, { then, ...how } = {}) {
      const to = placeOn(ledge, x);
      return go(x, {
        ...how,
        then: then || (() => {
          const s = stretch(ledge);
          if (s && ((facing > 0 && s.to - to < 4) || (facing < 0 && to - s.from < 4))) face(-facing);
          stand();
        }),
      });
    }

    // A way through the air: how long it takes, how high it gets, and the share of the time it's
    // going up. The further it is the higher it goes, but never with its head out of the page's top.
    function flight(from, to) {
      const high = Math.min(from.y, to.y);
      const over = tall() * 0.25 + Math.abs(to.x - from.x) * 0.28;
      const top = Math.max(high - over, Math.min(bounds().top + tall(), high - tall() * 0.1));
      const [up, down] = [from.y - top, to.y - top].map((h) => Math.sqrt((2 * h) / JUMP_GRAVITY));
      const share = up / (up + down);
      return {
        ms: (up + down) * 1000, top, share,
        where: (f) => ({
          x: from.x + (to.x - from.x) * f,
          y: f >= 1 ? to.y : f < share ? top + (from.y - top) * (1 - f / share) ** 2 : top + (to.y - top) * ((f - share) / (1 - share)) ** 2,
        }),
      };
    }
    // The three of a jump: down into it and off its feet, the arc, and down on the other side. The box
    // goes across at one pace, and in it all of it up, ever slower, and down, ever faster. `spot`: to a
    // place that's on no ledge (off the side).
    function jump(l, x, { spot = null, on = false, then = land } = {}) {
      put = false;
      const from = { ...at };
      const to = spot || { x: placeOn(l, x), y: l.top };
      const way = flight(from, to);
      if (Math.abs(to.x - from.x) > 2) face(to.x - from.x);
      const a = animOf("leap");
      const leaps = a.name === "leap";
      const delay = leaps ? ((a.off ?? a.frames) / a.fps) * 1000 : 0;
      const air = () => act("air", { ms: Infinity, span: Math.max(100, way.ms - (leaps ? lengthOf(a) - delay : 0)), then: null, on });
      if (leaps) act("leap", { then: air, on });
      else air();
      const y = (p) => cornerOf(p).y - cornerOf(to).y;
      move({
        ms: way.ms, delay, where: way.where, top: way.top, flies: true, on: l, then,
        draws: [
          [box, [{ transform: shift({ x: from.x, y: to.y }) }, { transform: shift(to) }]],
          [lift, [
            { transform: `translateY(${y(from)}px)`, offset: 0, easing: UP },
            { transform: `translateY(${y({ x: 0, y: way.top })}px)`, offset: way.share, easing: DOWN },
            { transform: "translateY(0px)", offset: 1 },
          ]],
        ],
      });
    }
    // Down to a ledge, from wherever it is; across, where it has to, ever slower.
    function fall(l, x = at.x) {
      const from = { ...at };
      const to = { x: placeOn(l, x), y: l.top };
      const drop = Math.max(0, to.y - from.y);
      if (reduced()) {
        at = to;
        ledge = l;
        moving = null;
        return stand();
      }
      act("fall");
      return move({
        ms: Math.max(140, Math.sqrt((2 * drop) / GRAVITY) * 1000),
        where: (f) => ({ x: from.x + (to.x - from.x) * (1 - (1 - f) ** 2), y: from.y + (to.y - from.y) * f * f }),
        draws: [
          [box, [{ transform: shift({ x: from.x, y: to.y }) }, { transform: shift(to) }], UP],
          [lift, [{ transform: `translateY(${cornerOf(from).y - cornerOf(to).y}px)` }, { transform: "translateY(0px)" }], DOWN],
        ],
        flies: true, on: l, then: land,
      });
    }
    // (Landed on its way somewhere, it may go straight on from there.)
    const land = () => act("land", { then: onward });
    function onward() {
      if (put || waits || settings.quiet || chain >= 3 || random() >= roam().onward) {
        chain = 0;
        return stand();
      }
      chain += 1;
      return travel();
    }

    // ---------------------------------------------------------------- where it may be

    const bounds = () => (host.bounds ? host.bounds() : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
    // The stretch of a ledge its middle may be on: its feet on the ledge, and all of its picture on the
    // screen. null: there's no room for it.
    function stretch(l) {
      const b = bounds();
      const w = wide();
      if (l.right - l.left < w * PERCH) return null;
      const inset = Math.min(w * 0.24, (l.right - l.left) / 2);
      const s = { from: Math.max(l.left + inset, b.left + w / 2), to: Math.min(l.right - inset, b.right - w / 2) };
      if (s.from > s.to + 0.01 || l.top - tall() < b.top || l.top > b.bottom + 1) return null;
      return { from: s.from, to: Math.max(s.from, s.to) };
    }
    function read() {
      readAt = now() + EASY_MS;
      offUntil = 0;
      ledges = (readLedges() || []).filter((l) => l.stand !== false && Number.isFinite(l.left + l.right + l.top) && stretch(l));
    }
    // The window's bottom, with nowhere else to be.
    function floor() {
      const b = bounds();
      return { id: "floor", floor: true, left: b.left, right: b.right, top: b.bottom };
    }
    const placeOn = (l, x) => {
      const s = stretch(l);
      return s ? clamp(x, s.from, s.to) : (l.left + l.right) / 2;
    };
    // (A ledge as it is now, or undefined where it's gone.)
    const again = (l) => ledges.find((o) => o.id === l.id);

    // The field being written in, if there is one: in this page, or in a page of ours in a frame.
    function fieldBox() {
      let el = document.activeElement;
      let dx = 0;
      let dy = 0;
      for (let i = 0; i < 3 && el && String(el.tagName).toUpperCase() === "IFRAME"; i += 1) {
        const r = el.getBoundingClientRect();
        let inner = null;
        try {
          inner = el.contentDocument && el.contentDocument.activeElement;
        } catch {
          // Not a page of ours.
        }
        dx += r.left;
        dy += r.top;
        el = inner;
      }
      if (!el || !written(el)) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy };
    }
    // (Many places are looked at for one step: the page is read once for all of them.)
    function offLimits() {
      if (now() < offUntil) return off;
      offUntil = now() + OFF_MS;
      return (off = (host.keepOff && host.keepOff()) || []);
    }
    // Whether it can stand there without covering what it shouldn't.
    function clear(l, x, field = fieldBox()) {
      const p = { x, y: l.top };
      const body = bodyAt(p);
      if (field && meets(pictureAt(p, "stand"), field)) return false;
      if (pointer && pointer.control && holds(body, pointer, 10)) return false;
      return !offLimits().some((r) => meets(body, r));
    }
    const holds = (r, p, room = 0) => p.x > r.left - room && p.x < r.right + room && p.y > r.top - room && p.y < r.bottom + room;
    // The clear places of a ledge, a third of its width apart.
    function spots(l) {
      const s = stretch(l);
      if (!s) return [];
      const field = fieldBox();
      const out = [];
      const n = Math.min(80, Math.floor((s.to - s.from) / (wide() / 3)));
      for (let i = 0; i <= n; i += 1) out.push(n ? s.from + ((s.to - s.from) * i) / n : (s.from + s.to) / 2);
      return out.filter((x) => clear(l, x, field));
    }

    // The first ledge under a point (within its body's half beside a ledge's end), or null.
    function below(x, y, near = wide() * 0.5) {
      return ledges
        .filter((l) => l.top >= y && Math.abs(placeOn(l, x) - x) <= near)
        .sort((a, b) => a.top - b.top)[0] || null;
    }
    function nearest(p, list = ledges) {
      const far = (l) => Math.hypot(placeOn(l, p.x) - p.x, l.top - p.y);
      return [...list].sort((a, b) => far(a) - far(b))[0] || null;
    }

    // ---------------------------------------------------------------- where it can go from here, and how

    // Whether it gets through the air by `where` without going through what it's to keep off. What it
    // leaves from and what it comes down on are off limits too, but for the edges it stands on: near
    // either end of the way they don't count.
    function clearWay(where, l, field) {
      const all = [...offLimits().filter((r) => !r.pass), ...(field ? [field] : [])];
      if (!all.length) return true;
      const is = (r, o) => Math.abs(r.top - o.top) < 3 && r.left <= o.left + 3 && r.right >= o.right - 3;
      const room = bodyWide() * 0.2;
      for (let i = 1; i < 14; i += 1) {
        const f = i / 14;
        const b = bodyAt(where(f));
        const body = { left: b.left + room, right: b.right - room, top: b.top, bottom: b.bottom - 4 };
        if (all.some((r) => meets(body, r) && !(f < 0.4 && is(r, ledge)) && !(f > 0.6 && is(r, l)))) return false;
      }
      return true;
    }
    // A jump to a ledge it can clear, { how, ledge, from, to }, or null. Off its own ledge's end to one
    // beside it; to a higher one that's over its own, from just outside that one's end.
    function jumpTo(l, field) {
      const own = stretch(ledge);
      const s = stretch(l);
      const up = ledge.top - l.top;
      // (As high as its own, only one that's beside it.)
      if (!own || !s || up > tall() * LEAP_UP) return null;
      const w = wide();
      const ends = [];
      if (s.from >= own.to) ends.push([own.to, s.from, 1]);
      if (s.to <= own.from) ends.push([own.from, s.to, -1]);
      if (up > 4) {
        for (const [from, to, dir] of [[l.left - w * 0.4, s.from, 1], [l.right + w * 0.4, s.to, -1]]) if (from >= own.from && from <= own.to) ends.push([from, to, dir]);
      }
      ends.sort((a, b) => Math.abs(a[0] - at.x) - Math.abs(b[0] - at.x));
      for (const [from, to, dir] of ends) {
        // Not always on the very end of it.
        for (const more of [between(0, 1.2), 0.6, 0]) {
          const x = clamp(to + dir * more * w, s.from, s.to);
          const across = Math.max(0, Math.abs(x - from) - w * 0.48) / (w * LEAP_ACROSS);
          const rise = Math.max(0, up) / (tall() * LEAP_UP);
          if (across * across + rise * rise > 1 || !clear(l, x, field) || !clear(ledge, from, field)) continue;
          if (clearWay(flight({ x: from, y: ledge.top }, { x, y: l.top }).where, l, field)) return { how: "jump", ledge: l, from, to: x };
        }
      }
      return null;
    }
    // Off its ledge's end, down to what's under that, however far; or null.
    function dropOff(dir, field) {
      const b = bounds();
      const end = dir > 0 ? ledge.right : ledge.left;
      const w = wide();
      const x = end + dir * between(0.5, 0.95) * w;
      if (ledge.floor || x < b.left + w / 2 || x > b.right - w / 2) return null;
      const l = below(x, ledge.top + 8, w * 0.4);
      if (!l || l.id === ledge.id) return null;
      const [from, to] = [end - dir * w * 0.02, placeOn(l, x)];
      if (!clear(l, to, field)) return null;
      const where = (f) => ({ x: from + (to - from) * (1 - (1 - f) ** 2), y: ledge.top + (l.top - ledge.top) * f * f });
      return clearWay(where, l, field) ? { how: "drop", ledge: l, from, to } : null;
    }
    // All it can do by itself, on foot and in the air.
    function ways() {
      if (!stretch(ledge)) return [];
      const field = fieldBox();
      return [...ledges.filter((l) => l.id !== ledge.id).map((l) => jumpTo(l, field)), dropOff(-1, field), dropOff(1, field)].filter(Boolean);
    }
    // There, by one of those.
    function take(way) {
      return go(way.from, {
        fast: true, beyond: way.how === "drop",
        then() {
          const l = again(way.ledge);
          if (!l || l.top !== way.ledge.top) return leftOver();
          return way.how === "drop" ? fall(l, way.to) : jump(l, way.to);
        },
      });
    }
    // (Where it was going has gone meanwhile. Past its ledge's end it can't stay.)
    function leftOver() {
      const s = stretch(ledge);
      return s && at.x >= s.from - 1 && at.x <= s.to + 1 ? stand() : lose();
    }

    // Whether there's a door for it. (Not where its pictures couldn't be had.)
    const hasDoor = () => !!doorSheet && !(files.has(doorSheet.src) && files.get(doorSheet.src).is === "none");
    // Where the door can stand on a ledge, and it beside it, or null: { x: where it stands, dir: the way
    // it goes in, mid: the door's middle, edge: the far post, inside: where nothing's left of it to
    // see }. All of the door on the screen, its top too (it's taller than the shugo), and it stands on
    // the ledge; and in front of nothing it's to keep off, if that can be. `near`: as near to there as
    // may be; without it's anywhere.
    function doorway(l, near = null) {
      if (!hasDoor() || !stretch(l)) return null;
      const b = bounds();
      const w = wide();
      const k = scale();
      const { way, foot = FEET } = doorSheet;
      if (l.top - foot * k < b.top) return null;
      const offMid = (way.x + way.w / 2 - FRAME.w / 2) * k;
      const places = spots(l);
      if (near !== null && clear(l, near)) places.push(placeOn(l, near));
      let best = null;
      for (const x of places) {
        for (const [dir, by] of [-1, 1].flatMap((d) => BESIDE.map((n) => [d, n]))) {
          const mid = x + dir * by * w;
          const door = { left: mid - w * DOORSTEP, right: mid + w * DOORSTEP, top: l.top - (foot - way.y) * k, bottom: l.top };
          if (mid - w / 2 < b.left || mid + w / 2 > b.right || door.left < l.left - 1 || door.right > l.right + 1) continue;
          const bad = (BESIDE[0] - by) * 12 + (offLimits().some((r) => meets(door, r)) ? 4 : 0) + (near === null ? random() * 2 : Math.abs(x - near) / w);
          // (It opens away from where the shugo comes: drawn so for one that comes from the right, and
          // mirrored for one that comes from the left.)
          if (!best || bad < best.bad) best = { bad, ledge: l, x, dir, mid, edge: Math.round(mid - dir * offMid + dir * (way.w / 2) * k) };
        }
      }
      return best && Object.assign(best, { inside: best.edge + best.dir * (w / 2 + 1) });
    }
    // The sides of the screen a ledge reaches: { dir, gap }.
    function sides(l) {
      const b = bounds();
      return [{ dir: -1, gap: Math.max(0, l.left - b.left) }, { dir: 1, gap: Math.max(0, b.right - l.right) }].filter((s) => s.gap <= SIDE_JUMP * wide());
    }

    function visit(l) {
      visits.delete(l.id);
      visits.set(l.id, (trips += 1));
      // (The launcher has many pages: the longest ago is forgotten.)
      if (visits.size > 200) visits.delete(visits.keys().next().value);
    }
    // How much it'd like to be there, 0 to 1: not where it's just been, and most where it's not been
    // for longest, so that it gets round to all of it.
    function fresh(l) {
      const n = visits.get(l.id);
      const others = Math.max(2, ledges.length - 1);
      return n === undefined ? 1 : 0.03 + 0.9 * clamp((trips - n - 1) / others, 0, 1) ** 1.5;
    }
    // Somewhere else: mostly what's near, on foot and in the air; now and then, or where that's only
    // where it's just been, a long way off by its door or by the side of the screen.
    function travel() {
      return having(travelFiles(), () => {
        const near = ways().map((way) => [fresh(way.ledge), way]);
        // (What's in reach it hardly ever goes to by the door.)
        const far = ledges.filter((l) => l.id !== ledge.id && (hasDoor() || sides(l).length) && spots(l).length).map((l) => [fresh(l) * (near.some(([, way]) => way.ledge.id === l.id) ? 0.25 : 1), l]);
        const exits = sides(ledge);
        const most = (list) => Math.max(0, ...list.map(([n]) => n));
        const how = likely([[6 * most(near), "near"], [hasDoor() || exits.length ? roam().far * most(far) : 0, "far"]]);
        if (how === "near") return take(likely(near));
        const l = likely(far);
        if (how === "far" && l) {
          if (exits.length && (!hasDoor() || random() < 0.4) && bySide(l)) return undefined;
          if (byDoor(l)) return undefined;
        }
        return near.length ? take(likely(near)) : leapOut();
      });
    }
    // None in reach and no door, or no room for it here (at the bottom, with all the others far up): one
    // great leap to the lowest.
    function leapOut() {
      const l = [...ledges].filter((o) => o.id !== ledge.id && o.top < ledge.top - 4 && spots(o).length).sort((a, b) => b.top - a.top)[0];
      if (!l || doorway(ledge)) return stand();
      const x = spots(l).sort((a, b) => Math.abs(a - at.x) - Math.abs(b - at.x))[0];
      return go(x, { fast: true, then: () => (again(l) ? jump(again(l), x) : stand()) });
    }

    // ---------------------------------------------------------------- by its door, and off the side

    // Its door: one, made when it's first wanted. `cue`: the wait for it to be open.
    let door = null;
    function doorAway() {
      if (!door) return;
      if (door.cue) door.cue.cancel();
      door.el.remove();
      door = null;
      drawn();
    }
    // It comes out of the edge at `w`, and opens; then `then`, as soon as one can go through.
    function doorComes(w, then) {
      doorAway();
      const el = make("mate-door");
      const own = make("mate-turn");
      const r = reel(doorSheet, Object.values(doorSheet.animations));
      own.classList.toggle("left", w.dir > 0);
      own.append(r.el);
      el.append(own);
      const k = scale();
      const corner = { x: Math.round(w.mid - wide() / 2), y: Math.round(w.ledge.top - (doorSheet.foot ?? FEET) * k) };
      Object.assign(el.style, { width: `${wide()}px`, height: `${FRAME.h * k}px`, transform: `translate(${corner.x}px, ${corner.y}px)` });
      door = { el, r, cue: null, box: { x: corner.x, y: corner.y, width: wide(), height: FRAME.h * k } };
      const mine = door;
      root.append(el);
      const { arrive: comes, open } = doorSheet.animations;
      const opens = () => {
        if (door !== mine) return;
        play(r, { ...open, loop: false });
        mine.cue = soon(el, ((open.opened ?? open.frames) / open.fps) * 1000, () => door === mine && then());
      };
      if (!play(r, { ...comes, loop: false }, { ended: opens })) opens();
      drawn();
    }
    // It shuts, and goes the way it came; then `then`.
    function doorGoes(then = () => {}) {
      const mine = door;
      if (!mine) return then();
      const { arrive: comes, open } = doorSheet.animations;
      const gone = () => {
        if (door !== mine) return;
        doorAway();
        then();
      };
      const goes = () => door === mine && (play(mine.r, { ...comes, loop: false }, { backwards: true, ended: gone }) || gone());
      return play(mine.r, { ...open, loop: false }, { backwards: true, ended: goes }) || goes();
    }
    // Whatever way it was going, it isn't any more. (Its door fades away, unless it's done with it.)
    function endTrip() {
      if (!trip) return;
      trip = null;
      box.classList.remove("through");
      if (out) {
        out = false;
        box.classList.remove("out");
        at = { x: placeOn(ledge, at.x), y: ledge.top };
      }
      touchable();
      const mine = door;
      if (!mine) return;
      if (mine.cue) mine.cue.cancel();
      mine.r.ended = null;
      mine.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "both" }).onfinish = () => door === mine && doorAway();
    }
    // The next part of the way, if it's still going it. (`ms`: how long that may be in coming.)
    function part(ms, fn) {
      const mine = trip;
      mine.until = now() + ms;
      return () => trip === mine && fn();
    }
    // Gone from the page, for as long; and then there.
    function vanish(l, ms, then) {
      hush();
      out = true;
      box.classList.add("out");
      box.classList.remove("through");
      if (l.id !== ledge.id) visit(l);
      ledge = l;
      doing = { name: "out", anim: "stand", ends: now() + ms, once: false, then: part(ms + DOOR_MS, then) };
      box.dataset.does = "out";
      shows.el.style.animation = "none";
      touchable();
      tellBox();
      plan();
    }
    function appear(p, way) {
      at = p;
      out = false;
      face(way);
      box.classList.remove("out");
      box.style.transform = shift(at);
      touchable();
    }
    function there(next = stand) {
      box.classList.remove("through");
      const { put: yours } = trip;
      trip = null;
      // (Told to stay meanwhile, this is where.)
      if (settings.quiet && !yours) kept = whereabouts();
      // (Yours only if it's come out where you put it: that may have gone meanwhile.)
      put = yours ? !!kept && kept.ledge === ledge.id : settings.quiet;
      touchable();
      next();
    }

    // By its door to a ledge: whether it goes. `x`: where it's to be there; `mine`: you put it there.
    function byDoor(l, x = null, mine = false) {
      const from = doorway(ledge, at.x);
      // (One that's only now shutting is still there.)
      if (door || !from || !doorway(l, x)) return false;
      having([doorSheet], () => {
        const w = doorway(ledge, at.x);
        if (!w) return stand();
        return go(w.x, {
          fast: true,
          then() {
            trip = { how: "door", put: mine, until: 0 };
            face(w.dir);
            act("stand", { ms: Infinity, then: null, on: true });
            doorComes(w, part(DOOR_MS, () => {
              trip.until = Infinity;
              go(w.inside, {
                beyond: true, clip: w, on: true,
                then() {
                  vanish(again(l) || ledge, DOOR_MS, () => outOf(l, x));
                  doorGoes(part(DOOR_MS, () => {
                    doing.ends = now() + between(500, 1400);
                    plan();
                  }));
                },
              });
            }));
            plan();
          },
        });
      });
      return true;
    }
    // Out of its door on a ledge; on another where that's gone, and with none at all on the bottom.
    function outOf(l, x = null) {
      const on = again(l) || likely(ledges.filter((o) => spots(o).length).map((o) => [fresh(o), o]));
      const w = on && doorway(on, x);
      if (!w) {
        ledge = on || floor();
        at = { x: placeOn(ledge, x ?? at.x), y: ledge.top };
        endTrip();
        return stand();
      }
      if (on.id !== ledge.id) visit(on);
      ledge = on;
      at = { x: w.inside, y: on.top };
      trip.comes = { on, x };
      doorComes(w, part(DOOR_MS, () => {
        trip.until = Infinity;
        appear(at, -w.dir);
        go(w.x, {
          beyond: true, clip: w, on: true,
          then() {
            doorGoes();
            if (x !== null && Math.abs(x - at.x) > 2) go(x, { on: true, then: () => there() });
            else there();
          },
        });
      }));
      return plan();
    }

    // Off the side of the screen that its ledge reaches, and back on at the side nearest where it's
    // going, or, where that one doesn't reach it, by its door. Whether it goes.
    function bySide(l) {
      const b = bounds();
      const exit = oneOf(sides(ledge));
      const mid = (Math.max(l.left, b.left) + Math.min(l.right, b.right)) / 2;
      const near = mid - b.left < b.right - mid ? -1 : 1;
      const entry = sides(l).find((s) => s.dir === near);
      if (!exit || (!entry && !doorway(l))) return false;
      const own = stretch(ledge);
      const w = wide();
      const field = fieldBox();
      const past = (dir, by) => (dir > 0 ? b.right : b.left) + dir * by * w;
      const steps = exit.gap <= SIDE_STEP * w;
      const spot = { x: past(exit.dir, 0.8), y: ledge.top };
      if (!steps && !clearWay(flight({ x: exit.dir > 0 ? own.to : own.from, y: ledge.top }, spot).where, ledge, field)) return false;
      const gone = () => vanish(again(l) || ledge, between(700, 2200), () => (entry ? onAt(l, entry.dir) : outOf(l)));
      const begin = () => (trip = { how: "side", until: Infinity });
      if (steps) {
        begin();
        go(past(exit.dir, 0.6), { fast: true, beyond: true, on: true, then: gone });
      } else {
        go(exit.dir > 0 ? own.to : own.from, {
          fast: true,
          then() {
            begin();
            jump(ledge, 0, { spot, on: true, then: gone });
          },
        });
      }
      return true;
    }
    // On again at a side.
    function onAt(l, dir) {
      const on = again(l);
      const s = on && stretch(on);
      const reach = s && sides(on).find((o) => o.dir === dir);
      if (!reach) return outOf(l);
      const w = wide();
      const edge = dir > 0 ? bounds().right : bounds().left;
      const places = spots(on).filter((x) => Math.abs(x - edge) < w * 3);
      const x = places.length ? oneOf(places) : dir > 0 ? s.to : s.from;
      if (on.id !== ledge.id) visit(on);
      ledge = on;
      trip.until = Infinity;
      const steps = reach.gap <= SIDE_STEP * w;
      appear({ x: edge + dir * (steps ? 0.6 : 0.8) * w, y: on.top }, -dir);
      if (steps) return go(x, { fast: true, on: true, then: () => there() });
      return jump(on, x, { on: true, then: () => there(land) });
    }

    // ---------------------------------------------------------------- what it does

    // Stopped where it can't stay (in its door, half off the side of the screen, over its ledge's
    // end): back to where it can. Whether it goes.
    function backOn() {
      const s = !waits && !press && again(ledge) && stretch(ledge);
      const x = s ? clamp(at.x, s.from, s.to) : at.x;
      if (Math.abs(x - at.x) < 2) return false;
      const was = put;
      if (reduced()) {
        at.x = x;
        return false;
      }
      go(x);
      put = was;
      return true;
    }
    function stand({ fade = 0 } = {}) {
      if (backOn()) return;
      act("stand", { ms: waits ? Infinity : between(2200, 5200) * roam().rest, then: decide, fade });
    }
    // Stopped on its way, and it stands there a while.
    function pause() {
      halt();
      if (backOn()) return;
      act("stand", { ms: PAUSE_MS, then: decide });
    }
    // Stands, then goes on with what comes to it.
    function decide() {
      if (waits) return stand();
      if (backOn()) return undefined;
      if (chatDue()) return chat();
      if (reduced()) return act("blink", { ms: 300 });
      if (!put && !clear(ledge, at.x) && stepAside()) return undefined;
      if (now() - quietSince > NAP_AFTER_MS) return nap();
      const wanders = !settings.quiet;
      const { stroll: strolls, travel: travels } = roam();
      const go = likely([
        [30, () => act("blink", { ms: 300 })],
        [12, () => (face(-facing), stand())],
        [11, () => act("busy", { ms: between(5000, 11000) })],
        [3, () => act("wave")],
        [canSit() ? 12 : 0, sit],
        [canGaze() && now() - gazedAt > GAZE_MS ? 24 : 0, gaze],
        [canFeed() && now() - fedAt > FEED_MS ? 24 : 0, feed],
        [wanders ? strolls : 0, stroll],
        [wanders ? travels : 0, travel],
      ]);
      return go ? go() : stand();
    }
    // (Not on the window's bottom, nor so near it that its legs would be out of sight.)
    const canSit = () => !ledge.floor && ledge.sit !== false && ledge.top + (FRAME.h - (sheet().seat ?? SEAT)) * scale() <= bounds().bottom;
    function sit() {
      act("sit", { then: () => act("sit-idle", { ms: between(12e3, 30e3) }) });
    }
    function nap() {
      act("sleep", { ms: between(90e3, 240e3) * Math.min(1, roam().rest), then: wake });
    }
    function wake() {
      quietSince = now();
      act("wake");
    }
    function stroll() {
      const far = spots(ledge).filter((x) => Math.abs(x - at.x) > wide() * 0.6);
      if (!far.length) return travel();
      const x = oneOf(far);
      if (Math.abs(x - at.x) < wide() * RUN_FAR || random() > 0.6) return walk(x);
      return having([sheet().animations.run], () => walk(x, { fast: true }));
    }

    // ---- what it does about the scene behind it

    const mood = () => (host.mood ? host.mood() : null);
    const canGaze = () => !!sheet().animations.gaze && mood() === "space";
    // At the stars, for a while. (The row begins looking up already: one fades into the other.)
    function gaze() {
      gazedAt = now();
      act("gaze", { ms: between(9e3, 20e3), fade: FADE_MS, then: () => ((gazedAt = now()), stand({ fade: FADE_MS })) });
    }
    const canFeed = () => !!sheet().animations.feed && mood() === "pond" && !!host.water && !!host.feeds && !!host.feeds();
    // Where the food's to come down: in the open water, a good throw away on the side that has more of
    // it; null: it's too far off.
    function water() {
      const w = host.water();
      if (!w) return null;
      if (Number.isFinite(w.x)) return Math.abs(w.x - at.x) < wide() * 8 ? { x: w.x, y: w.y } : null;
      const dir = Math.abs(w.right - at.x) >= Math.abs(at.x - w.left) ? 1 : -1;
      const x = clamp(at.x + dir * between(1.4, 4) * wide(), w.left, w.right);
      const y = clamp(at.y + between(-0.4, 1.6) * tall(), w.top, w.bottom);
      return Math.abs(x - at.x) < wide() * 8 && w.right > w.left && w.bottom > w.top ? { x, y } : null;
    }
    function feed() {
      fedAt = now();
      const to = water();
      if (!to) return stand();
      if (Math.abs(to.x - at.x) > 2) face(to.x - at.x);
      act("feed");
      const mine = doing;
      const a = animOf("feed");
      return soon(turn, ((a.release ?? a.frames / 2) / a.fps) * 1000, () => doing === mine && running && throwFood(a.hand || { x: 200, y: 120 }, to));
    }
    let crumbs = [];
    function throwFood(hand, to) {
      const c = cornerOf(at);
      const k = scale();
      const from = { x: c.x + (facing > 0 ? hand.x : FRAME.w - hand.x) * k, y: c.y + hand.y * k };
      let last = 0;
      for (let i = 0; i < CRUMBS; i += 1) {
        const end = { x: to.x + between(-0.16, 0.16) * wide(), y: to.y + between(-0.05, 0.05) * wide() };
        const way = flight(from, end);
        const el = make("mate-crumb");
        const dot = make("", "i");
        const y = (v) => `translateY(${Math.round(v - end.y)}px)`;
        const how = { duration: way.ms, delay: i * 35, fill: "both" };
        el.append(dot);
        el.style.transform = `translate(${Math.round(end.x)}px, ${Math.round(end.y)}px)`;
        root.append(el);
        crumbs.push(el);
        dot.animate([{ transform: y(from.y), offset: 0, easing: UP }, { transform: y(way.top), offset: way.share, easing: DOWN }, { transform: y(end.y), offset: 1 }], how);
        el.animate([{ transform: `translate(${Math.round(from.x)}px, ${Math.round(end.y)}px)` }, { transform: el.style.transform }], how).onfinish = () => {
          el.remove();
          crumbs = crumbs.filter((o) => o !== el);
        };
        last = Math.max(last, way.ms);
      }
      if (host.onFeed) host.onFeed({ x: to.x, y: to.y, ms: Math.round(last) });
    }

    // Nothing under it any more: down to the next one, or, with none below, onto the nearest.
    function lose() {
      halt();
      put = false;
      const l = below(at.x, at.y - 2);
      if (l || !ledges.length) return fall(l || floor());
      const n = nearest(at);
      if (!reduced()) return jump(n, at.x);
      visit(n);
      ledge = n;
      at = { x: placeOn(n, at.x), y: n.top };
      return stand();
    }

    // Out of the way of what it covers: along its ledge, or off it. Whether it went. (By no door: it's
    // to be gone at once.)
    function stepAside() {
      const nearer = (a, b) => Math.abs(a - at.x) - Math.abs(b - at.x);
      const x = spots(ledge).sort(nearer)[0];
      if (reduced()) {
        const l = x === undefined ? ledges.find((o) => spots(o).length) : ledge;
        if (!l) return false;
        ledge = l;
        at = { x: x ?? spots(l)[0], y: l.top };
        stand();
        return true;
      }
      if (x !== undefined) return walk(x), true;
      const [way] = ways();
      if (way) return take(way), true;
      const l = nearest(at, ledges.filter((o) => o.id !== ledge.id && spots(o).length));
      if (!l) return false;
      jump(l, spots(l).sort(nearer)[0]);
      return true;
    }

    // Quiet, not where you put it, and what that was on is there (again): back to where it was on
    // it. (Once the ledge is at rest, and unless a field that's being written in is there.) Whether
    // it went.
    function goBack() {
      const l = settings.quiet && !put && kept && ledges.find((o) => o.id === kept.ledge);
      const was = back;
      back = l ? JSON.stringify([l.left, l.right, l.top]) : "";
      if (!l || back !== was) return false;
      const to = { x: placeOn(l, l.left + kept.along * (l.right - l.left)), y: l.top };
      const field = fieldBox();
      if (field && ["stand", "sit"].some((as) => meets(pictureAt(to, as), field))) return false;
      if (reduced()) {
        ledge = l;
        at = to;
        stand();
      } else if (l.id === ledge.id) go(to.x);
      else if (jumpTo(l, field) || !byDoor(l, to.x, true)) jump(l, to.x);
      put = true;
      return true;
    }

    // ---------------------------------------------------------------- the timer

    function plan() {
      if (!running) return;
      clearTimeout(timer);
      const t = now();
      const next = Math.min(
        t < settleUntil ? t : readAt,
        doing.ends,
        moving ? moving.since + moving.ms + BEAT_MS : Infinity,
        trip ? trip.until : Infinity,
        bubbleUntil || Infinity,
        yields ? t : Infinity,
      );
      timer = setTimeout(beat, clamp(Math.ceil(next - t), BEAT_MS, EASY_MS));
    }
    function beat() {
      const t = now();
      if (bubbleUntil && t >= bubbleUntil) hush();
      if (press && t - pointer.at > LOST_MS) letGo();
      if (t < settleUntil || t >= readAt) look();
      if (yields) giveWay();
      // (Its own event says when it's there; this is for one that never came. The same for the door.)
      if (moving && t >= moving.since + moving.ms + BEAT_MS) arrive();
      if (trip && !moving && t >= trip.until) {
        endTrip();
        stand();
      }
      if (!moving && !press && !waits && !trip && atRest() && !goBack()) {
        const field = fieldBox();
        const covers = field && meets(pictureAt(at), field);
        // Quiet, it stays where it was put, and lets the pointer through (yields); never over a
        // field that's written in.
        if (covers || (yields && !settings.quiet)) stepAside();
      }
      if (!moving && !press && t >= doing.ends) over();
      plan();
    }
    const atRest = () => !["held", "talk", "land", "walk", "run", "fall", "leap", "air", "feed", "out"].includes(doing.name);

    // The ledges read again, and the one it's on gone by.
    function look() {
      read();
      if (doing.name === "held" || !ledge) return;
      if (out) {
        // (Gone by its door, it looks for itself where it comes out. What that door's on has moved: it
        // comes there anew.)
        const { on, x } = (trip && trip.comes) || {};
        const l = on && again(on);
        if (on && !(l && l.top === on.top && l.left === on.left && l.right === on.right)) outOf(on, x);
        return;
      }
      const on = moving ? moving.ledge : ledge;
      const l = ledges.find((o) => o.id === on.id) || (on.id === "floor" ? floor() : null);
      const same = l && l.top === on.top && l.left === on.left && l.right === on.right;
      if (same) return;
      if (airborne()) {
        if (l && l.top === on.top && Math.abs(placeOn(l, moving.where(1).x) - moving.where(1).x) < 1) moving.ledge = l;
        else lose();
        return;
      }
      const walking = !!moving;
      if (walking) halt();
      if (l && Math.abs(l.top - on.top) <= RIDE_PX && Math.abs(l.left - on.left) <= RIDE_PX) {
        // It goes along with it, if there's still room under its feet.
        const moved = l.right - l.left === on.right - on.left ? l.left - on.left : 0;
        const s = stretch(l);
        if (s && at.x + moved >= s.from - 2 && at.x + moved <= s.to + 2) {
          const was = shift(at);
          at = { x: placeOn(l, at.x + moved), y: l.top };
          ledge = l;
          stay();
          if (!reduced() && was !== shift(at)) motions = [box.animate([{ transform: was }, { transform: shift(at) }], { duration: 200, easing: "ease-out" })];
          tellBox();
          // (Its door is where the ledge was: not by that one, then.)
          if (walking || trip) stand();
          return;
        }
      }
      lose();
    }

    // ---------------------------------------------------------------- its words

    function hush() {
      bubbleUntil = 0;
      bubble.classList.remove("on");
    }
    function say(words, ms = 2200) {
      const b = bounds();
      const top = (doing.name === "held" ? at.y - lineOf("stand") * scale() : at.y - tall()) - b.top;
      // Over its head; beside it where there's no room for all of them; never off the page's side.
      bubble.textContent = words;
      bubble.dataset.side = top >= bubble.offsetHeight + BUBBLE_GAP ? "over" : at.x > (b.left + b.right) / 2 ? "left" : "right";
      bubble.dataset.lean = at.x - b.left < 110 ? "start" : b.right - at.x < 110 ? "end" : "middle";
      bubble.classList.add("on");
      bubbleUntil = now() + ms;
      lastLine = words;
    }
    function words() {
      const own = (host.lines && host.lines[settings.who]) || LINES[settings.who] || [];
      const list = doing.name === "sleep" || doing.name === "wake" ? WOKEN : clicks.length > 5 ? MANY : random() < 0.6 ? NYERKS : own.length ? own : NYERKS;
      const fresh = list.filter((l) => l !== lastLine);
      return oneOf(fresh.length ? fresh : list);
    }
    // One of its voices' of a kind: not what was heard last, and of its kind another than the last of
    // that, where there are two. undefined: there's none.
    function clipOf(kind) {
      const all = (host.voices && host.voices[settings.who] && host.voices[settings.who][kind]) || [];
      const some = all.filter((c) => c.file !== lastSound);
      const others = some.filter((c) => c.file !== lastOf[kind]);
      const list = others.length ? others : some;
      return list.length ? Object.assign({}, oneOf(list), { kind }) : undefined;
    }
    const hasVoice = () => !!(host.voices && host.voices[settings.who]);
    // One thing heard at a time: what's still going on stops as the next begins, and as it goes out of
    // sight. (`play` gives what can be stopped, or a promise of it.)
    let voice = null;
    function silence() {
      const was = voice;
      voice = null;
      const stops = (v) => v && v.pause && v.pause();
      if (was && was.then) was.then(stops, () => {});
      else stops(was);
    }
    function heard(file) {
      silence();
      if (settings.sound && host.play) voice = host.play(file) || null;
    }
    // It's heard (or, with its sound off, only to be read), as long as it takes; how long that is.
    function speak(clip) {
      const ms = clip.seconds * 1000;
      lastSound = lastOf[clip.kind] = clip.file;
      soundAt = now() + ms;
      say(clip.text, Math.max(READ_MS, ms));
      heard(clip.file);
      return ms;
    }
    // Clicked. With voices mostly a nyerk, sometimes a line, now and then a laugh.
    function nyerk() {
      if (!running || !ledge || out) return undefined;
      clicks = [...clicks.filter((c) => now() - c < 6000), now()];
      quietSince = now();
      const kinds = [[65, "nyerks"], [25, "lines"], [10, "laughs"]].map(([n, kind]) => [n, clipOf(kind)]).filter(([, c]) => c);
      let ms = 1700;
      if (kinds.length) ms = speak(likely(kinds));
      else {
        soundAt = now();
        say(words());
        heard((lastSound = oneOf(SOUNDS.filter((s) => s !== lastSound))));
      }
      // (In the air it goes on falling.)
      if (airborne()) return plan();
      halt();
      // (Where it can't stay it says it on its way back.)
      if (reduced() || backOn()) return reduced() ? stand() : undefined;
      return act("talk", { ms });
    }
    // Something it says by itself: when's the next.
    function chatNext(from) {
      const every = SPEAKS[settings.speaks] * 60e3;
      chatAt = every ? Math.max(from + every * between(0.6, 1.4), now()) : Infinity;
    }
    const chatDue = () => settings.sound && now() >= chatAt && now() - soundAt >= HUSH_MS && !!clipOf("lines");
    function chat() {
      const ms = speak(clipOf("lines"));
      // (From when it was due: having slept or walked meanwhile makes them no fewer.)
      chatNext(chatAt);
      return reduced() ? stand() : act("talk", { ms });
    }

    // ---------------------------------------------------------------- the pointer

    // The control under a point, whatever of its own lies over it: on this page, or on a page of
    // ours in a frame.
    function controlAt(x, y) {
      const el = (document.elementsFromPoint ? document.elementsFromPoint(x, y) : []).find((n) => !box.contains(n));
      if (!el) return false;
      if (String(el.tagName).toUpperCase() !== "IFRAME") return onControl(el);
      try {
        const r = el.getBoundingClientRect();
        return onControl(el.contentDocument.elementFromPoint(x - r.left, y - r.top));
      } catch {
        return false;
      }
    }
    // On a control, and it's in front of it or on its way there: every click is the control's.
    function giveWay() {
      let on = false;
      if (pointer && pointer.control && !press && !gone && !waits && !out) {
        const here = moving ? moving.where(shareGone()) : at;
        const there = moving ? moving.where(1) : at;
        const a = bodyAt(here);
        const b = bodyAt(there);
        on = holds({ left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) }, pointer, 2);
      }
      if (on === yields) return;
      yields = on;
      box.classList.toggle("yields", on);
      touchable();
      tellBox();
      if (on) plan();
    }
    const touchable = () => (hit.style.pointerEvents = settings.touch && !yields && !out ? "auto" : "none");
    function pointerAt(x, y, control) {
      // (With its menu open the pointer's in that, which lies over all this.)
      pointer = { x, y, at: now(), control: control && !waits };
      quietSince = pointer.at;
      if (!running || !ledge) return;
      giveWay();
      if (doing.name === "sleep") {
        const b = bodyAt(at);
        if (Math.hypot(x - (b.left + b.right) / 2, y - (b.top + b.bottom) / 2) < tall() * 1.1) wake();
      }
    }
    function onMove(e) {
      if (press) return drag(e);
      const t = e.target;
      const over = t && t.nodeType !== 9 && box.contains(t) ? controlAt(e.clientX, e.clientY) : onControl(t);
      return pointerAt(e.clientX, e.clientY, over);
    }

    function onDown(e) {
      if (e.button !== 0 || !running || !settings.touch || out) return;
      // (It came under a pointer that was on a control, unheard: the control's from here on.)
      if (controlAt(e.clientX, e.clientY)) return void pointerAt(e.clientX, e.clientY, true);
      pointer = { x: e.clientX, y: e.clientY, at: now(), control: false };
      press = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try {
        hit.setPointerCapture(e.pointerId);
      } catch {
        // A pointer that's gone again already.
      }
      if ((moving || trip) && !airborne()) {
        halt();
        stand();
      }
      tellBox();
    }
    function drag(e) {
      if (e.pointerId !== press.id) return;
      const by = e.clientX - pointer.x;
      pointer = { x: e.clientX, y: e.clientY, at: now(), control: false };
      if (doing.name !== "held") {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) <= CLICK_PX) return;
        halt();
        still();
        hush();
        act("held", { ms: Infinity, then: null });
        box.classList.add("held");
      }
      if (Math.abs(by) > 3) face(by);
      // It hangs from the pointer by its scruff.
      const b = bounds();
      const grip = sheet().grip || GRIP;
      at = {
        x: clamp(pointer.x, b.left, b.right) - (grip.x - FRAME.w / 2) * scale() * facing,
        y: clamp(pointer.y, b.top, b.bottom) + (lineOf("held") - grip.y) * scale(),
      };
      box.style.transform = shift(at);
      if (!bubbleUntil && !press.said) {
        press.said = true;
        // Startled: with voices it's always heard, else now and then a word.
        const clip = clipOf("nyerks");
        if (clip) {
          speak(clip);
          plan();
        } else if (!hasVoice() && random() < 0.4) say(oneOf(LIFTED), 1600);
      }
    }
    function letGo() {
      if (!press) return;
      const held = doing.name === "held";
      const { id } = press;
      press = null;
      try {
        hit.releasePointerCapture(id);
      } catch {
        // Let go of already.
      }
      box.classList.remove("held");
      if (!held) return void tellBox();
      quietSince = now();
      read();
      // What's below the pointer, not its feet: one held a little too low still lands on what you
      // held it over.
      const l = below(at.x, Math.min(pointer.y, bounds().bottom)) || floor();
      put = true;
      kept = { ledge: l.id, along: along(l, placeOn(l, at.x)) };
      fall(l);
      if (host.onPut) host.onPut({ ...kept });
    }
    function onUp(e) {
      if (!press || e.pointerId !== press.id) return;
      const click = doing.name !== "held";
      letGo();
      if (click && e.type === "pointerup") nyerk();
    }
    const along = (l, x) => clamp((x - l.left) / Math.max(1, l.right - l.left), 0, 1);
    // Where it is on its ledge, on its way along it too; in the air, where it's going to be.
    function whereabouts() {
      if (!ledge) return null;
      const l = moving ? moving.ledge : ledge;
      const p = moving ? moving.where(airborne() ? 1 : shareGone()) : at;
      return { ledge: l.id, along: along(l, p.x) };
    }

    // The host's word on where it takes the mouse: its box at rest, "all" for as long as it's
    // pressed or held (the pointer goes anywhere then), null when it takes none.
    function tellBox() {
      drawn();
      if (!host.onBox) return;
      let says = null;
      if (running && settings.touch && !yields) {
        if (press) says = "all";
        else if (!moving && !out) {
          const c = cornerOf(at);
          const b = sheet().body || BODY;
          const k = scale();
          says = { x: c.x + b.x * k, y: c.y + b.y * k, width: b.w * k, height: Math.max(0, lineOf(doing.anim) - b.y) * k };
        }
      }
      const key = JSON.stringify(says);
      if (key === boxTold) return;
      boxTold = key;
      host.onBox(says);
    }
    // Where it's drawn now: all of the way it's going, and its door.
    let drawnTold = "[]";
    function boxes() {
      if (box.hidden || gone) return [];
      const list = [];
      if (!out && running) {
        const ends = moving ? [moving.from, moving.where(1), { x: at.x, y: moving.top }] : [at];
        const all = ends.map((p) => pictureAt(p));
        const [left, top] = ["left", "top"].map((k) => Math.min(...all.map((r) => r[k])));
        list.push({ x: left, y: top, width: Math.max(...all.map((r) => r.right)) - left, height: Math.max(...all.map((r) => r.bottom)) - top });
      }
      if (door) list.push({ ...door.box });
      return list;
    }
    function drawn() {
      if (!host.onDrawn) return;
      const key = JSON.stringify(boxes());
      if (key === drawnTold) return;
      drawnTold = key;
      host.onDrawn();
    }

    // ---------------------------------------------------------------- there, or not

    const wanted = () => !gone && !away && settings.home === place && !document.hidden;
    // Whatever it's in the middle of is done with: it's where that would have taken it.
    function finish() {
      if (press) letGo();
      if (moving) {
        at = moving.where(1);
        ledge = moving.ledge;
        moving = null;
      }
      endTrip();
      doorAway();
      for (const el of crumbs) el.remove();
      crumbs = [];
      if (ledge) at = { x: placeOn(ledge, at.x), y: ledge.top };
      still();
    }
    function start() {
      if (running || !wanted()) return;
      running = true;
      box.classList.remove("stopped");
      box.hidden = false;
      quietSince = now();
      if (chatAt === Infinity) chatNext(now());
      else chatAt = Math.max(chatAt, now() + HUSH_MS);
      dress();
      read();
      if (!ledge) first();
      else {
        // Back: on what's there now, without a fuss.
        const l = ledges.find((o) => o.id === ledge.id) || below(at.x, at.y - 2) || nearest(at) || floor();
        ledge = l;
        at = { x: placeOn(l, at.x), y: l.top };
        stand();
      }
      touchable();
    }
    function first() {
      const kept = host.start && ledges.find((l) => l.id === host.start.ledge);
      const free = ledges.filter((l) => spots(l).length);
      const l = kept || oneOf(free.length ? free : ledges.length ? ledges : [floor()]);
      const s = spots(l);
      visit(l);
      ledge = l;
      put = !!kept;
      at = { x: placeOn(l, kept ? l.left + host.start.along * (l.right - l.left) : s.length ? oneOf(s) : (l.left + l.right) / 2), y: l.top };
      face(at.x > (l.left + l.right) / 2 ? -1 : 1);
      if (reduced()) stand();
      else act("wave");
    }
    function stop() {
      if (!running) return;
      finish();
      hush();
      silence();
      doing = { name: "stand", anim: "stand", ends: Infinity, then: null };
      stay();
      draw("stand");
      for (const r of reels) r.el.style.animation = "none";
      box.dataset.does = "stand";
      running = false;
      clearTimeout(timer);
      timer = 0;
      pointer = null;
      giveWay();
      box.classList.add("stopped");
      box.hidden = settings.home !== place || away || gone;
      tellBox();
    }
    const see = () => (wanted() ? start() : stop());

    const hears = [];
    const hear = (on, type, fn, options) => {
      on.addEventListener(type, fn, options);
      hears.push(() => on.removeEventListener(type, fn, options));
    };
    hear(hit, "pointerdown", onDown);
    hear(hit, "pointerup", onUp);
    hear(hit, "pointercancel", onUp);
    hear(hit, "lostpointercapture", onUp);
    // (A press on it leaves the keyboard where it is.)
    hear(hit, "mousedown", (e) => e.preventDefault());
    // The wheel is for what's behind it: it gives way as to a control, and the next turn gets there.
    hear(hit, "wheel", (e) => press || pointerAt(e.clientX, e.clientY, true), { passive: true });
    hear(hit, "contextmenu", (e) => {
      e.preventDefault();
      if (!host.onMenu || !running || doing.name === "held") return;
      // It doesn't walk off from under its menu.
      if ((moving || trip) && !airborne()) pause();
      host.onMenu({ x: e.clientX, y: e.clientY });
    });
    hear(document, "pointermove", onMove, { passive: true });
    hear(document, "visibilitychange", see);
    // (A field to write in, perhaps under it: looked at soon.)
    hear(document, "focusin", () => {
      readAt = 0;
      plan();
    });
    if (calm.addEventListener) hear(calm, "change", () => running && !press && (halt(), airborne() || stand()));

    box.hidden = true;
    root.append(box);
    see();

    return {
      // Settings changed: only what's given.
      set(more) {
        const was = settings;
        settings = { ...settings, ...more };
        if (was.speaks !== settings.speaks || was.who !== settings.who) chatNext(now());
        see();
        if (!running) {
          box.hidden = settings.home !== place || away;
          return;
        }
        // Another look, size or rate starts it over; the rest leaves it at what it's doing.
        if (["who", "size", "reduced", "rate"].some((k) => was[k] !== settings[k])) {
          finish();
          dress();
          // (A larger one may not fit where it is.)
          read();
          if (ledges.some((l) => l.id === ledge.id) || ledge.id === "floor") {
            at.x = placeOn(ledge, at.x);
            stand();
          } else lose();
        }
        if (press && !settings.touch) letGo();
        if (!settings.sound) silence();
        // Told to stay, it stays where it is now, as if you'd put it there. (Gone by its door or in
        // the air, where it comes down.)
        if (settings.quiet && !was.quiet) {
          kept = whereabouts() || kept;
          if (!airborne() && !out) {
            if (moving || trip) pause();
            put = true;
          }
        }
        giveWay();
        touchable();
        tellBox();
      },
      // Something on the page came, went or moved (a page turned, a panel scrolled, the window
      // sized). Said again and again meanwhile, it's no more work: the first set the pace.
      layoutChanged() {
        const settling = now() < settleUntil;
        settleUntil = now() + SETTLE_MS;
        if (!settling) plan();
      },
      // Out of sight, and nothing of it runs, until told otherwise.
      away(on) {
        away = !!on;
        see();
        box.hidden = !wanted() && (away || settings.home !== place);
      },
      // The pointer, from a page in a frame (its moves aren't heard here), and whether it's on
      // something to click there (Mate.onControl of the event's target).
      pointer: (x, y, control = false) => press || pointerAt(x, y, !!control),
      // Its menu is open: it stays where it is till that's closed again.
      hold(on) {
        if (waits === !!on) return;
        waits = !!on;
        if (!running || press) return;
        if (waits && pointer) pointer.control = false;
        if (waits && (moving || trip) && !airborne() && !out) halt();
        if (!moving && !out && ["stand", "walk", "run"].includes(doing.name)) stand();
        giveWay();
      },
      nyerk,
      // Does this now, if it can: walk, run, sit, busy, wave, nap, blink, gaze, feed, say; travel (as
      // it would by itself), or one way of it, to a ledge by its name if one's given: jump, drop, door,
      // side. Whether it does.
      ask(what, to) {
        const others = () => ledges.filter((l) => l.id !== ledge.id && (!to || l.id === to) && spots(l).length);
        const way = (how) => ways().filter((w) => (how === "hop" || w.how === how) && (!to || w.ledge.id === to));
        // (Looked for again once its files are here, and what's found then is what it takes.)
        const goes = (all) => (all.length ? take(oneOf(all)) : stand());
        const go = (how) => (way(how).length ? () => having(travelFiles(), () => goes(way(how))) : null);
        const far = (by) => () => [...others()].sort(() => random() - 0.5).some((l) => by(l));
        const run = () => having([sheet().animations.run], () => walk(spots(ledge).sort((a, b) => Math.abs(b - at.x) - Math.abs(a - at.x))[0] ?? at.x, { fast: true }));
        const all = {
          walk: stroll, run, busy: () => act("busy", { ms: 8000 }), wave: () => act("wave"), nap, blink: () => act("blink"), travel,
          sit: canSit() ? sit : null, gaze: canGaze() ? gaze : null, feed: canFeed() ? feed : null, say: clipOf("lines") ? chat : null,
        };
        if (!running || press || moving || trip || out || reduced() || backOn()) return false;
        if (what === "door") return far((l) => byDoor(l))();
        if (what === "side") return far((l) => sides(ledge).length > 0 && bySide(l))();
        const does = ["hop", "jump", "drop"].includes(what) ? go(what) || (what === "hop" && !hasDoor() ? leapOut : null) : all[what];
        if (!does) return false;
        does();
        return true;
      },
      // Where it is, to keep for next time (the host's `start`).
      place: whereabouts,
      // Where it's drawn, on its way too, and its door: a list of { x, y, width, height }.
      drawn: boxes,
      state: () => ({ does: doing.name, x: at.x, y: at.y, facing, ledge: ledge && ledge.id, moving: !!moving, running, yields, held: doing.name === "held", by: trip && trip.how, out, door: !!door }),
      destroy() {
        gone = true;
        stop();
        doorAway();
        for (const off of hears) off();
        box.remove();
      },
    };
  }

  return {
    create, onControl, SIZES, FRAME, FEET, SEAT, GRIP, BODY, LINES, SOUNDS,
    ANIMATIONS: ["stand", "blink", "walk", "sit", "sit-idle", "wave", "talk", "busy", "held", "fall", "land", "sleep", "wake", "gaze", "feed", "run", "leap", "air"],
    ROAMS: Object.keys(ROAMS), SPEAKS: ["touch", ...Object.keys(SPEAKS)],
  };
})();

if (typeof module !== "undefined") module.exports = Mate;
