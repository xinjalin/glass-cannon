// The launcher's look as it stands: the scene behind it, its colours on the launcher itself
// and on every page in it, and saving what the Themes page changes. Loaded after scene.js,
// theme.js and looks.js, and before shell.js. A page's own window (popout.html) has it too:
// the same colours, over a plain ground. It has no #scene, and so no engine is made.
//
//   Skin.start(invoke, listen)  how to ask the app and hear from it. The look and the overlay's
//                               appearance are asked for as the window first shows, not here
//   Skin.stands(up)             the window's state changed ({ showing, focused }): draw, or rest
//   Skin.resize()               the window's size or the screen's scale did
//   Skin.change(change, slowly) a change to the look (looks.js): drawn at once, and saved,
//                               in a moment if `slowly` (a colour being dragged in its picker)
//   Skin.now()                  { look, scenes, colours, saved, engine }
//   Skin.follow(fn)             fn() after every change that's drawn, whoever made it
//   Skin.page(a)                the appearance a page in the launcher gets for the overlay's
//   Skin.join(window, redo, seen)  a frame's page: redo(saved) when it's to take its colours
//                               again, while seen() says it can be seen; left out once its
//                               frame has gone
//   Skin.dress()                a page has come to be seen: its colours, if they changed since

const Skin = (() => {
  const SAVE_MS = 400;
  // Where the engine gives none (it couldn't be made): the plain gradient's.
  const PLAIN = { acc: "#9aa6c8", acc2: "#ccd4e8" };
  const NIGHT = "#07080f";
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const root = document.documentElement;

  const scenes = window.GCScene ? window.GCScene.list() : [];
  let look = GCLooks.settle(null, scenes);
  let saved = null;
  let colours = null;
  let engine = null;
  let given = "";
  let showing = false;
  let resized = false;
  let invoke = null;
  let asked = false;
  let known = false;
  // The look as last saved, or read; and the wait before a colour being dragged is saved.
  let kept = null;
  let timer = null;
  const followers = [];
  const frames = new Map();

  const matching = () => look.scene === GCLooks.MATCH;

  // The engine is made when the window first shows with a scene to draw, not at the start.
  function startEngine() {
    if (engine || matching() || !window.GCScene || !document.getElementById("scene")) return;
    const options = GCLooks.engineOptions(look, scenes, still.matches);
    try {
      engine = window.GCScene.create(document.getElementById("scene"), options);
      given = JSON.stringify(options);
      resized = false;
    } catch (e) {
      // The gradient under it stays.
      console.error("the scene can't be drawn", e);
    }
  }

  // The scene's two colours: the engine's own, or by the same sums where there's to be no
  // engine (popout.html has no #scene).
  function accents() {
    if (engine) return engine.accents();
    return window.GCScene && !document.getElementById("scene") ? window.GCScene.accents(GCLooks.engineOptions(look, scenes, true)) : PLAIN;
  }

  function draw() {
    // Out of sight nothing is drawn: what changes meanwhile is caught up with as it shows.
    if (!showing) {
      if (engine) engine.rest(true);
      waits();
      return;
    }
    // (Not known yet, the look or the appearance: the plain gradient under the scene shows until
    // both are. An appearance told before the look came had the first look's scene drawn, whoever
    // had saved another.)
    if (!saved || !known) return;
    // (Before the engine: a canvas that isn't laid out has no size to draw at.)
    const win = document.getElementById("win");
    win.classList.toggle("match", matching());
    startEngine();
    if (engine) {
      // Only what's new: each set draws a frame, resting or not.
      const options = GCLooks.engineOptions(look, scenes, still.matches);
      const key = JSON.stringify(options);
      if (key !== given) {
        given = key;
        engine.set(options);
      }
      if (resized) engine.resize();
      resized = false;
      engine.rest(matching() || waits());
    }
    const c = GCLooks.colours(look, scenes, accents(), saved);
    const fresh = JSON.stringify(c) !== JSON.stringify(colours);
    colours = c;
    if (fresh) {
      for (const [name, v] of [["--acc", c.acc], ["--acc2", c.acc2], ["--ground", c.base], ["--acc-ink", c.ink], ["--glow", c.glow || c.acc]]) root.style.setProperty(name, v);
    }
    win.classList.toggle("bright", GCLooks.bright(look, scenes));
    wear(GCLooks.house(look, scenes));
    dress();
    for (const f of followers) f();
  }

  // A clip costs about twice what a still picture does: while the overlay is over the game and the
  // launcher isn't the window you're in, it waits where it is, and goes on as you come back. Where
  // the overlay stands isn't said, so it's asked, and only then: with that scene on and moving, and
  // the window in sight without the focus.
  const ASK_MS = 1000;
  let focused = true;
  let over = false;
  let asking = null;
  function waits() {
    const scene = GCLooks.sceneOf(look, scenes);
    const aside = showing && !focused && !!scene && !!scene.clip && look.motion !== "still" && !still.matches;
    if (!aside) {
      if (asking) clearInterval(asking);
      asking = null;
      over = false;
    } else if (!asking) {
      asking = setInterval(askOver, ASK_MS);
      askOver();
    }
    return aside && over;
  }
  async function askOver() {
    const mine = asking;
    const s = await invoke("launcher_state").catch(() => null);
    if (!s || asking !== mine) return;
    over = !!s.overlay_showing;
    if (engine) engine.rest(over);
  }

  // A guild's preset has ornaments of its own, and so has each of Atreia's three: a sheet more,
  // linked the first time one is drawn, another's in its place with that one's house, and out of
  // use in any other look. data-house says which, and data-crest and data-emblem, "off",
  // what of it you've left out; a page in a frame has the house from here (inshell.js), and
  // neither of those two. (Not in arrangelook.html, which nobody sees: it has no pages.)
  let dressing = null;
  let dressed = null;
  function wear(house) {
    if (!document.getElementById("pages")) return;
    const first = !dressing;
    if (house && first) {
      dressing = document.createElement("link");
      dressing.rel = "stylesheet";
    }
    if (house && dressed !== house) dressing.href = `themes/${(dressed = house)}-launcher.css`;
    if (house && first) document.head.append(dressing);
    const put = (name, value) => (value ? (root.dataset[name] = value) : delete root.dataset[name]);
    put("house", house);
    put("crest", house && !look.crest && "off");
    put("emblem", house && !look.emblem && "off");
    // (By its media, never `disabled`: put out while it's still loading, it would never come back.)
    if (dressing) dressing.media = house ? "all" : "not all";
  }

  // (Before the look is known: in the dark, plain colours, never the overlay's own theme,
  // which may be a light one.)
  function page(a) {
    return a ? GCLooks.pageAppearance(a, look, scenes, colours || { ...PLAIN, base: NIGHT }) : a;
  }
  // Each page takes what it was last given again, by its own way of taking a new appearance
  // (some redraw a chart by it), only when it comes to something else, and only while it can
  // be seen: a colour being dragged would have every page there is drawn again.
  function dress() {
    const key = JSON.stringify(page(saved));
    for (const [w, f] of frames) {
      if (w.closed || !w.frameElement || !w.frameElement.isConnected) frames.delete(w);
      else if (f.key !== key && f.seen()) {
        f.key = key;
        // (An error in one page is that page's: the others get theirs.)
        try {
          f.redo(saved);
        } catch (e) {
          console.error(e);
        }
      }
    }
  }

  function take(l) {
    clearTimeout(timer);
    timer = null;
    known = true;
    kept = l;
    look =GCLooks.settle(l, scenes);
    draw();
  }
  function save() {
    clearTimeout(timer);
    timer = null;
    kept = GCLooks.saving(kept, look, scenes);
    invoke("set_launcher_look", { look: kept }).catch(() => {});
  }
  function change(c, slowly) {
    look = GCLooks.changed(look, c, scenes);
    draw();
    if (!slowly) save();
    else if (!timer) timer = setTimeout(save, SAVE_MS);
  }

  still.addEventListener("change", draw);

  return {
    start(ask, listen) {
      invoke = ask;
      // (By a reset or a setup taken in: what's changed here isn't sent back.)
      listen("launcher-look", (e) => asked && take(e.payload));
      listen("appearance", (e) => {
        saved = e.payload;
        draw();
      });
    },
    async stands(up) {
      showing = up.showing;
      focused = up.focused !== false;
      if (showing && !asked) {
        asked = true;
        const [l, a] = await Promise.all([invoke("launcher_look").catch(() => null), invoke("appearance").catch(() => null)]);
        // (One it was sent meanwhile is the newer.)
        saved = saved || a || {};
        take(l);
        return;
      }
      // A colour still in its picker as the window goes: kept.
      if (!showing && timer) save();
      draw();
    },
    resize() {
      if (engine && showing) engine.resize();
      else resized = true;
    },
    change,
    now: () => ({ look, scenes, colours, saved, engine }),
    follow: (f) => followers.push(f),
    page,
    join(w, redo, seen) {
      frames.set(w, { redo, seen, key: JSON.stringify(page(saved)) });
    },
    dress,
  };
})();
