// A page inside the launcher (shell.html), in a frame: the former windows' pages, and a
// widget's settings in the Widgets page. Loaded before anything else in the page. In the black
// market's small window, where it's no frame of one of ours, it does nothing at all.
//
// There are three homes a page can have: the launcher; a window of its own (popout.html),
// which has it in a frame as well and offers it the same GCShell; and, for a widget's
// settings, the panel beside the widget on the overlay, which offers one while arranging
// (hud.js). "The launcher" below is any of them; in the other two a page has `popped` on its
// <html> and in GCInShell.
//
// In the launcher it lends the page the app (frames don't get it themselves) with a stand-in
// for the page's window: the window it would get is the launcher itself, and its own Esc and
// close button would then hide the whole of it. Here both go back to where you came from: a step
// back in the page, while it has one (below), and then the page before it.
// It also tells the page when it's shown and left, which a frame isn't told by the browser,
// has it take the launcher's colours (theme.js asks for them), and tells the launcher when
// the page has loaded and listens. A page in the launcher's look (pagekit.css: the class kit
// on its <html>) gets the launcher's fonts from here as well, and the scene's own colours.
(() => {
  let shell = null;
  try {
    if (window.parent !== window) shell = window.parent.GCShell || null;
  } catch {
    // Some other page's frame.
  }
  if (!shell) return;

  const name = location.pathname.split("/").pop().replace(/\.html$/, "");
  let shown = false;

  // The page's window, as far as the pages use one. Pinning and sizing are the launcher's
  // own, so here they do nothing.
  const nothing = () => Promise.resolve();
  // (Not from a page that isn't shown: it would take the one that is away.)
  const back = () => Promise.resolve(shown ? shell.back() : undefined);
  const standIn = {
    label: name,
    hide: back,
    close: back,
    show: nothing,
    minimize: nothing,
    unminimize: nothing,
    toggleMaximize: nothing,
    startDragging: nothing,
    setFocus: nothing,
    setAlwaysOnTop: nothing,
    isVisible: () => Promise.resolve(shown),
    isMinimized: () => Promise.resolve(false),
    isMaximized: () => Promise.resolve(false),
  };
  // What the page listens to, asked through the launcher (which stops it as the page goes).
  // What it has for a new appearance is kept as well, to be run again when the launcher's
  // own colours change: a chart is drawn again by it.
  const listening = [];
  const looks = [];
  const listen = (event, handler, options) => {
    if (event === "appearance") looks.push(handler);
    const asked = shell.listen(window, event, handler, options);
    listening.push(asked.catch(() => {}));
    return asked;
  };
  const app = shell.app;
  // A lookup is refused while its page can't be seen, in these words (shell.rs, NOT_SHOWING):
  // sent just as the page was left. It isn't gone wrong: it's asked again once the page shows,
  // and the page goes on waiting for it meanwhile. One the page may have let go of by then
  // (another character was opened) is asked with how to tell, and then gets the refusal:
  // invoke(command, its arguments, { wanted: () => … }).
  const NOT_SHOWING = "this page isn't showing";
  const SETTLE_MS = 300;
  const TRIES = 5;
  const seen = () =>
    new Promise((ok) => {
      const look = () => {
        if (!shown) return;
        document.removeEventListener("visibilitychange", look);
        ok();
      };
      document.addEventListener("visibilitychange", look);
      // (Refused before this page heard it was left, or after it was shown again.)
      setTimeout(look, SETTLE_MS);
    });
  const ask = (tries, wanted, ...what) =>
    app.core.invoke(...what).catch(async (e) => {
      if (e !== NOT_SHOWING || tries <= 1) throw e;
      await seen();
      if (!wanted()) throw e;
      return ask(tries - 1, wanted, ...what);
    });
  const invoke = (cmd, args, { wanted = () => true } = {}) => ask(TRIES, wanted, cmd, args);
  window.__TAURI__ = Object.assign({}, app, {
    core: Object.assign({}, app.core, { invoke }),
    window: Object.assign({}, app.window, { getCurrentWindow: () => standIn }),
    event: Object.assign({}, app.event, { listen }),
  });
  // A page in the launcher's look: its panels are its own glass, so it's to have what the
  // launcher's have (the scene's colours as they are, more ground over a scene that's light
  // behind the text), and the one sheet of glass behind the other pages goes (shell.css, by
  // the frame's box).
  const root = document.documentElement;
  const kit = root.classList.contains("kit");
  // (And a guild's or one of Atreia's ornaments, while the launcher wears them: skin.js's data-house and
  // its sheet, another house's in the place of the last one's.)
  let dressing = null;
  let dressed = null;
  const wear = (house) => {
    const first = !dressing;
    if (house && first) {
      dressing = document.createElement("link");
      dressing.rel = "stylesheet";
    }
    if (house && dressed !== house) dressing.href = `themes/${(dressed = house)}-launcher.css`;
    if (house && first) document.head.append(dressing);
    if (house) root.dataset.house = house;
    else delete root.dataset.house;
    // (By its media, as in skin.js, which says why.)
    if (dressing) dressing.media = house ? "all" : "not all";
  };
  const scene = () => {
    try {
      const from = window.parent.document;
      const its = window.parent.getComputedStyle(from.documentElement);
      for (const name of ["--acc", "--acc2", "--acc-ink", "--ground"]) root.style.setProperty(name, its.getPropertyValue(name).trim());
      // (The overlay has none, and its ground is solid.)
      const win = from.getElementById("win");
      root.classList.toggle("bright", !!win && win.classList.contains("bright"));
      wear(from.documentElement.dataset.house);
    } catch {
      // (Its colours are then the page's own, by pagekit.css.)
    }
  };
  if (kit) {
    const box = window.frameElement && window.frameElement.closest(".framed");
    if (box) box.classList.add("kit");
  }
  // The saved appearance in the launcher's colours. For theme.js's applyAppearance and
  // nothing else: the settings page has to have what's saved as it's saved. The font you
  // chose is the overlay's: a page in the launcher's look has the launcher's, JetBrains Mono
  // for figures here (charts are drawn in it too) and Sora for words by pagekit.css. The size
  // you chose holds in both.
  let given = null;
  const dress = (a) => {
    given = a;
    if (!kit) return shell.dress(a);
    scene();
    return Object.assign({}, shell.dress(a), { font: "JetBrains Mono" });
  };
  // What's drawn on a canvas doesn't wait for a font, and isn't drawn again as it comes: the
  // page is given its appearance once more then, as at a change of colours. `fonts` is for one
  // that draws by something else. Asked for as the page first shows, not while it's away.
  let come;
  const fonts = new Promise((ok) => (come = ok));
  let asked = false;
  const askFonts = () => {
    if (asked || !kit || !document.fonts || !document.fonts.load) return;
    asked = true;
    Promise.all(['400 12px "JetBrains Mono"', '600 12px "JetBrains Mono"', '400 12px "Sora"', '600 12px "Sora"'].map((f) => document.fonts.load(f)))
      .then(() => {
        if (given) for (const f of looks) f({ event: "appearance", payload: given });
        come();
      })
      .catch(() => {});
  };
  // The launcher's settings at one of their tabs, for a page that says what's switched off there.
  // (Null while the launcher has no such way: no button then.)
  const settings = shell.settings ? (tab) => shown && shell.settings(tab) : null;
  // The steps taken in the page (someone clicked in a list, say), the last at the end: what takes
  // each back. The launcher's back arrow and Esc do that first, and leave the page only when
  // there's none left; the arrow is there for these too. They go with the page's document, and
  // the oldest when there are too many.
  const STEPS = 20;
  const steps = [];
  const stepped = () => shell.steps && shell.steps(window, steps.length);
  // The last of them, taken back (false: there was none).
  const stepBack = () => {
    const undo = steps.pop();
    if (!undo) return false;
    stepped();
    undo();
    return true;
  };
  // What the page has saved where it is with, for when it's asked to without being left.
  let keeps = null;
  // `saved`: the overlay's own appearance, as last given. `say(text)`: a sentence in the strip,
  // for a moment. `title(text)`: what the page is on, for the strip of a window of its own; ""
  // for nothing. `keep(fn)`: fn() saves where the page is.
  // `step(undo)`: a step was taken in the page, and undo() takes it back. `stepBack()`: does that
  // now, for a button of the page's own. `noSteps()`: they lead nowhere any more. `oneStep(undo)`,
  // for a page that's a list and what's opened from it: said at each drawing, with what goes back
  // to the list, or null on the list itself.
  window.GCInShell = {
    dress,
    fonts,
    settings,
    saved: () => given,
    popped: !!shell.popped,
    say: (text) => shown && shell.say && shell.say(text),
    title: (text) => shell.title && shell.title(window, text),
    keep: (fn) => (keeps = fn),
    step(undo) {
      steps.push(undo);
      if (steps.length > STEPS) steps.shift();
      stepped();
    },
    stepBack,
    noSteps() {
      steps.length = 0;
      stepped();
    },
    oneStep(undo) {
      const had = steps.length;
      steps.splice(0, had, ...(undo ? [undo] : []));
      if (steps.length !== had) stepped();
    },
  };

  // Esc held down is one Esc. Its repeats would go to each page it comes back to, all the way
  // back and then the launcher away. (Before anything of the page's own hears it.)
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !e.repeat) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );

  // The pages stop asking while their document is hidden: here that's whenever the page
  // isn't the one shown, or the launcher itself can't be seen.
  Object.defineProperty(document, "hidden", { configurable: true, get: () => !shown });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (shown ? "visible" : "hidden") });
  // What it does every so often stands still meanwhile: all of that is asking anew, which a
  // hidden page leaves out anyway, and a page left is to wake nothing up.
  const every = window.setInterval.bind(window);
  const stop = window.clearInterval.bind(window);
  const polls = new Map();
  let made = 0;
  const go = (p) => (p.id = shown ? every(p.run, p.ms) : null);
  window.setInterval = (f, ms, ...more) => {
    const p = { run: () => f(...more), ms, id: null };
    // (Below nought, where the browser's own numbers never are.)
    polls.set((made -= 1), p);
    go(p);
    return made;
  };
  window.clearInterval = (n) => {
    stop(polls.has(n) ? polls.get(n).id : n);
    polls.delete(n);
  };
  // Its blocks rise as you come to it (inshell.css), for a moment only: a list drawn again
  // later mustn't.
  const RISE_MS = 1000;
  let risen = 0;
  const rise = () => {
    root.classList.remove("enter");
    void root.offsetWidth;
    root.classList.add("enter");
    clearTimeout(risen);
    risen = setTimeout(() => root.classList.remove("enter"), RISE_MS);
  };
  let focused = false;
  window.addEventListener("focus", () => (focused = true));
  window.addEventListener("blur", () => (focused = false));
  const joined = shell.join(
    window,
    (now, came) => {
      if (now === shown) return;
      // A field being typed in is left first: the pages keep or drop it then.
      const at = document.activeElement;
      if (!now && at && at !== document.body) at.blur();
      shown = now;
      if (now && kit) {
        askFonts();
        // (The launcher's glass may have been set otherwise meanwhile, the colours being the same.)
        scene();
      }
      for (const p of polls.values()) {
        stop(p.id);
        go(p);
      }
      document.dispatchEvent(new Event("visibilitychange"));
      // They read what may have changed again as their window gets the focus, and save or
      // let go what they hold as it loses it. A page left without having lost it is told so
      // here; one shown again, unless the browser has by then.
      if (!now) window.dispatchEvent(new Event("blur"));
      else setTimeout(() => shown && !focused && window.dispatchEvent(new Event("focus")));
      if (now && came) rise();
    },
    (saved) => looks.forEach((f) => f({ event: "appearance", payload: saved })),
    () => keeps && keeps(),
    stepBack,
  );
  shown = joined.shown;
  if (shown) askFonts();

  // A widget's settings have no Esc of their own to go back with (on the overlay, that
  // closes their panel). One that closes a list opened in them does that alone.
  if (joined.part) {
    let open = false;
    window.addEventListener("keydown", (e) => (open = e.key === "Escape" && !!document.querySelector('[aria-expanded="true"]')), true);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !open && !e.defaultPrevented) back();
    });
  }

  // The first thing to go wrong in it, for the page walk (src/walk.rs): with its being ready,
  // or on its own if it comes later (most pages do their reading once they've loaded).
  let problem = null;
  let said = false;
  const wrong = (what) => {
    if (problem) return;
    problem = what;
    if (said) shell.wrong(window, problem);
  };
  window.addEventListener("error", (e) => shell.counts(e) && wrong(shell.errorOf(e)));
  window.addEventListener("unhandledrejection", (e) => wrong(shell.errorOf(e)));

  // See-through, with no lights: the glass and the window's controls are the launcher's.
  root.classList.add("in-shell");
  root.classList.toggle("popped", !!shell.popped);
  const sheet = document.createElement("link");
  sheet.rel = "stylesheet";
  sheet.href = "inshell.css";
  document.head.append(sheet);
  // Ready once it hears: what was waiting for it is told at once. (The page's own load waits
  // for that stylesheet too.)
  window.addEventListener("load", () => {
    // (Not beside a widget on the overlay: the panel there is as tall as the page says it is,
    // and measured as it rises it said 14 px too much, and kept them.)
    if (shown && !(joined.part && shell.popped)) rise();
    Promise.all(listening).then(() => {
      said = true;
      shell.ready(window, problem);
    });
  });
})();
