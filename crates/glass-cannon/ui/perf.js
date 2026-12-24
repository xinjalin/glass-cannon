// The overlay's performance log, this page's side of it. An overlay that got slow after
// hours of play said nothing of when it began, or of what grew: once a minute, while it's
// shown, this gathers how busy the page and each widget's page were and how much each one
// holds, and the app adds it as a line to overlay-perf.log (the perf_note command).
// Numbers, and the names of widgets and of the overlay's own animations and functions:
// nothing from the game, no player's name.
//
// It mustn't cost what it measures: nothing here runs between two samples but the
// browser's own notice of a long task, and no part of it may throw into the page.
//
// A sample (what's zero is left out, but for ticks and elements):
//   up      seconds since the page loaded; span: seconds this sample covers (more than a
//           minute after the overlay was hidden: nothing is sent then, and it adds up)
//   late    how late the minute's own timer came, ms
//   hid     [times shown or hidden, seconds hidden] in the span
//   free    how much of a second the page had nothing to do in, %, at the most: near 0, it's
//           pinned
//   frames  [ms until the next frame, shortest, longest gap of the ones after it]: the
//           shortest is the screen's refresh when the page keeps up
//   long    tasks over 50 ms: [how many, ms in all, the worst]
//   slow    frames over 50 ms: [how many, ms in all, the worst, ms of it in scripts, ms of it
//           in style, layout and drawing]
//   by      where those slow frames spent the most: widget, file and function, ms
//   heap    [used, taken] MB of script memory for all the pages (what's used falls with each
//           collection: its lows over the hours say whether it grows)
//   pages   [widget frames, those with a page in them, pages of frames since taken away
//           that are still in memory]
//   asks    the widgets' questions waiting for the next batch; boss: 1 in a boss fight;
//   faded   1 while the fight widgets are faded
//   ct      combat text numbers on the page
//   listed  [ms to list the pages' animations, pages it was done for]: the longer a page
//           takes, the more animations long over are still in memory
//   anims   what's animating on those pages, by name (~ before a transition's property)
//   all     the pages' numbers below, summed (the worst: the worst of them; animations:
//           those of the pages listed)
//   w       by widget ("hud" is this page, "panel" the settings beside a widget):
//           t, ms, late, worst, skip: its ticks since the last sample (theme.js's onTick):
//           how many, ms in them, ms late, the worst one's ms, how many it left out;
//           el: elements; an: animations (none said: none, or not this page's turn to be
//           listed); held: those over but still holding their last look; ct: combat text
//           numbers; cv: [canvases, thousands of pixels]; img: images; long: [tasks over
//           50 ms of its own, ms]; off: 1 when it isn't shown
//   cost    ms it took to gather all this
//   cut     how much detail was left out to keep within the app's limit (see fit)
(() => {
  const MINUTE_MS = 60_000;
  // The app takes 16 KB a sample; a little under it, should it write a number longer.
  const MAX_BYTES = 15_000;
  // The time for listing the pages' animations, ms: a page more once it's up, and no more.
  const ANIMATIONS_MS = 0.8;
  // The most animations looked at by name on one page (they're all counted), and the most
  // names kept.
  const MAX_NAMED = 200;
  const MAX_NAMES = 12;
  // How long to look at the page's rest, and to wait for its frames.
  const WAIT_MS = 1000;
  // This many notes refused in a row, and there's no use in more of them.
  const MAX_REFUSED = 3;

  // hud.js's own way to the app, not the one it gives the widgets (that one gathers their
  // questions into batches, and the note would be measured with what it measures).
  let send;
  try {
    send = invoke;
  } catch {
    return;
  }

  const round = (v) => Math.round(v * 10) / 10;
  // A part of the sample that can't be had is left out.
  const attempt = (fn) => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };

  // ---- what happens between two samples

  // The long tasks and slow frames since the last sample.
  const noTime = () => ({ n: 0, ms: 0, worst: 0 });
  const add = (sum, ms) => {
    sum.n += 1;
    sum.ms += ms;
    sum.worst = Math.max(sum.worst, ms);
  };
  let long;
  let slow;
  let longBySrc;
  let slowBy;
  const forget = () => {
    long = noTime();
    slow = { ...noTime(), script: 0, render: 0 };
    longBySrc = new Map();
    slowBy = new Map();
  };
  forget();

  // A long task: in all, and by the frame it was in (known by its address).
  function longTask(e) {
    add(long, e.duration);
    const src = e.attribution?.[0]?.containerSrc;
    if (!src) return;
    if (!longBySrc.has(src)) longBySrc.set(src, noTime());
    add(longBySrc.get(src), e.duration);
  }
  // The widget a page is, "" when it's gone.
  function widgetOf(win) {
    if (win === window) return "hud";
    const el = attempt(() => win.frameElement);
    return attempt(() => el.closest(".widget").dataset.widget) || (el && el.id === "widget-panel-frame" ? "panel" : "");
  }
  // A slow frame: how much of it was scripts, how much drawing, and which functions.
  function slowFrame(e) {
    add(slow, e.duration);
    if (e.renderStart) slow.render += e.startTime + e.duration - e.renderStart;
    for (const s of e.scripts || []) {
      slow.script += s.duration;
      const file = String(s.sourceURL || "").split(/[?#]/)[0].split("/").pop();
      const where = [widgetOf(s.window), file, s.sourceFunctionName].filter(Boolean).join(" ").slice(0, 80);
      if (where) slowBy.set(where, (slowBy.get(where) || 0) + s.duration);
    }
  }
  const observers = [];
  function observe(type, each) {
    attempt(() => {
      const hear = (list) => attempt(() => list.forEach(each));
      const o = new PerformanceObserver((list) => hear(list.getEntries()));
      o.observe({ type, buffered: true });
      observers.push({ o, hear });
    });
  }
  observe("longtask", longTask);
  observe("long-animation-frame", slowFrame);

  // Shown and hidden since the last sample.
  let changes = 0;
  let hiddenMs = 0;
  let hiddenAt = document.hidden ? performance.now() : null;
  function seen() {
    changes += 1;
    const now = performance.now();
    if (hiddenAt != null) hiddenMs += now - hiddenAt;
    hiddenAt = document.hidden ? now : null;
  }
  document.addEventListener("visibilitychange", seen);

  // ---- a sample

  // The pages seen in the widgets' frames, not kept in memory by this: one whose frame is
  // gone and that's still there a few samples on is being held by something.
  let pages = [];
  function pagesGone(now) {
    const known = new Set();
    let gone = 0;
    pages = pages.filter((ref) => {
      const d = ref.deref();
      if (!d) return false;
      known.add(d);
      if (!now.has(d)) gone += 1;
      return true;
    });
    for (const d of now) if (!known.has(d)) pages.push(new WeakRef(d));
    return gone;
  }

  // One page's numbers; its counters start again from nothing.
  function readPage(win, doc) {
    const p = {};
    attempt(() => {
      const c = win.__gcPerf;
      if (!c) return;
      p.t = c.ticks || 0;
      p.ms = round(c.ms || 0);
      p.late = round(c.late_ms || 0);
      p.worst = round(c.worst_ms || 0);
      p.skip = c.skipped || 0;
      for (const k of ["ticks", "ms", "late_ms", "worst_ms", "skipped"]) c[k] = 0;
    });
    attempt(() => (p.el = doc.getElementsByTagName("*").length));
    attempt(() => (p.ct = doc.getElementsByClassName("ct-line").length));
    attempt(() => {
      const list = [...doc.getElementsByTagName("canvas")];
      if (list.length) p.cv = [list.length, Math.round(list.reduce((sum, c) => sum + c.width * c.height, 0) / 1000)];
    });
    attempt(() => (p.img = doc.images.length));
    return p;
  }

  // The pages' animations, as many pages as the time for it allows, the next ones the next
  // minute: to list even a page with none, the browser goes through every animation still in
  // its memory, the ones long over too, and with hours of combat text's that's no small
  // number. How long it took says how many those are.
  let turn = 0;
  const lookedAt = new Map();
  function readAnimations(list, names) {
    turn += 1;
    const began = performance.now();
    let looked = 0;
    // (The sort leaves pages waiting as long as each other in the order they came.)
    for (const [name, doc, p] of [...list].sort((a, b) => (lookedAt.get(a[0]) || 0) - (lookedAt.get(b[0]) || 0))) {
      if (looked && performance.now() - began >= ANIMATIONS_MS) break;
      looked += 1;
      lookedAt.set(name, turn);
      attempt(() => {
        const found = doc.getAnimations();
        p.an = found.length;
        p.held = 0;
        for (const a of found.slice(0, MAX_NAMED)) {
          if (a.playState === "finished") p.held += 1;
          const what = a.animationName || (a.transitionProperty ? `~${a.transitionProperty}` : "script");
          names.set(what, (names.get(what) || 0) + 1);
        }
      });
    }
    return [round(performance.now() - began), looked];
  }

  // The most of a map's entries by their number, as an object.
  const most = (map, n) => Object.fromEntries([...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, round(v)]));
  // Without what says nothing: a zero (but the counts a reader would miss), nothing at all.
  const KEEP = new Set(["t", "el"]);
  const lean = (o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => v != null && (v !== 0 || KEEP.has(k))));

  let from = 0;
  function gather(late) {
    const began = performance.now();
    // (What the observers haven't handed over yet.)
    for (const { o, hear } of observers) attempt(() => hear(o.takeRecords()));
    const s = { up: Math.round(began / 1000), span: round((began - from) / 1000), late: round(late) };
    from = began;
    attempt(() => {
      if (changes) s.hid = [changes, Math.round(hiddenMs / 1000)];
    });
    if (long.n) s.long = [long.n, Math.round(long.ms), Math.round(long.worst)];
    if (slow.n) s.slow = [slow.n, Math.round(slow.ms), Math.round(slow.worst), Math.round(slow.script), Math.round(slow.render)];
    if (slowBy.size) s.by = most(slowBy, 6);
    attempt(() => {
      const m = performance.memory;
      if (m) s.heap = [round(m.usedJSHeapSize / 1e6), round(m.totalJSHeapSize / 1e6)];
    });

    const w = { hud: readPage(window, document) };
    const list = [["hud", document, w.hud]];
    const docs = new Set();
    let frames = 0;
    for (const el of attempt(() => [...document.querySelectorAll(".widget")]) || []) {
      attempt(() => {
        const f = el.querySelector("iframe");
        if (!f) return;
        frames += 1;
        const doc = f.contentDocument;
        if (doc) docs.add(doc);
        const p = doc ? readPage(f.contentWindow, doc) : {};
        const own = longBySrc.get(f.src) || longBySrc.get(f.getAttribute("src"));
        if (own) p.long = [own.n, Math.round(own.ms)];
        if (el.hidden) p.off = 1;
        w[el.dataset.widget] = p;
        if (doc) list.push([el.dataset.widget, doc, p]);
      });
    }
    // The settings beside a widget: closed, their page is still there for a moment.
    attempt(() => {
      const f = document.getElementById("widget-panel-frame");
      if (!f || !f.getAttribute("src") || f.getAttribute("src") === "about:blank" || !f.contentDocument) return;
      w.panel = readPage(f.contentWindow, f.contentDocument);
      list.push(["panel", f.contentDocument, w.panel]);
      if (document.getElementById("widget-panel").hidden) w.panel.off = 1;
    });
    const names = new Map();
    s.listed = readAnimations(list, names);
    s.pages = [frames, docs.size, attempt(() => pagesGone(docs)) || 0];
    // (hud.js's own; not worth the sample should they be gone.)
    attempt(() => (s.asks = asked.size));
    attempt(() => (s.boss = boss ? 1 : 0));
    attempt(() => (s.faded = document.documentElement.classList.contains("faded") ? 1 : 0));
    for (const k of ["asks", "boss", "faded"]) if (!s[k]) delete s[k];

    const all = { t: 0, ms: 0, late: 0, worst: 0, skip: 0, el: 0, an: 0, held: 0, img: 0 };
    let ct = 0;
    for (const p of Object.values(w)) {
      for (const k of Object.keys(all)) all[k] = k === "worst" ? Math.max(all[k], p[k] || 0) : round(all[k] + (p[k] || 0));
      ct += p.ct || 0;
    }
    if (ct) s.ct = ct;
    if (names.size) s.anims = most(names, MAX_NAMES);
    s.all = lean(all);
    s.w = Object.fromEntries(Object.entries(w).map(([name, p]) => [name, lean(p)]));
    forget();
    changes = 0;
    hiddenMs = 0;
    if (hiddenAt != null) hiddenAt = began;
    s.cost = round(performance.now() - began);
    return s;
  }

  // What `ask` comes to, or null when it takes too long (a hidden page has no frames).
  const within = (ms, ask) =>
    new Promise((ok) => {
      const giveUp = setTimeout(() => ok(null), ms);
      attempt(() =>
        ask((v) => {
          clearTimeout(giveUp);
          ok(v);
        }),
      );
    });
  // How much of a second the page had nothing to do in: with many short tasks none of them
  // is a long one, and only this tells a page that's never done. The browser says, each time
  // it comes to rest, how long it expects to; it isn't kept from resting by being asked.
  const freeShare = () => {
    const until = performance.now() + WAIT_MS;
    let ms = 0;
    return new Promise((ok) => {
      const done = () => ok(Math.min(100, Math.round((100 * ms) / WAIT_MS)));
      const giveUp = setTimeout(done, WAIT_MS);
      const next = (d) => {
        const now = performance.now();
        if (now >= until) return;
        ms += Math.min(d.timeRemaining(), until - now);
        requestIdleCallback(next);
      };
      attempt(() => requestIdleCallback(next)) ?? (clearTimeout(giveUp), ok(null));
    });
  };
  // Four frames, once a minute, for the screen's refresh and whether the page keeps up.
  const nextFrames = () => {
    const at = performance.now();
    return within(WAIT_MS, (ok) => {
      const times = [];
      const next = () => {
        times.push(performance.now());
        if (times.length < 4) return requestAnimationFrame(next);
        const gaps = times.slice(1).map((t, i) => t - times[i]);
        // Once that frame's drawn: what's read next then finds the pages laid out already,
        // and doesn't have it done for it.
        setTimeout(() => ok([round(times[0] - at), round(Math.min(...gaps)), round(Math.max(...gaps))]), 0);
      };
      requestAnimationFrame(next);
    });
  };

  // Within the app's limit: first the names go, then each widget's lesser numbers, then the
  // widgets that did the least. What's for the whole page always stays.
  const bytes = (s) => new TextEncoder().encode(JSON.stringify(s)).length;
  function fit(s) {
    if (bytes(s) <= MAX_BYTES) return s;
    s.cut = 1;
    delete s.anims;
    delete s.by;
    if (bytes(s) <= MAX_BYTES) return s;
    s.cut = 2;
    const FEW = ["t", "ms", "worst", "el", "an"];
    const w = Object.entries(s.w).map(([name, p]) => [name, Object.fromEntries(FEW.filter((k) => k in p).map((k) => [k, p[k]]))]);
    w.sort((a, b) => (b[1].ms || 0) - (a[1].ms || 0) || (b[1].el || 0) - (a[1].el || 0));
    s.w = Object.fromEntries(w);
    while (w.length && bytes(s) > MAX_BYTES) {
      s.cut = 3;
      w.length = Math.floor(w.length / 2);
      s.w = Object.fromEntries(w);
    }
    return s;
  }

  // ---- once a minute

  let timer = 0;
  let due = 0;
  let out = false;
  let refused = 0;
  function stop() {
    clearTimeout(timer);
    for (const { o } of observers) attempt(() => o.disconnect());
    document.removeEventListener("visibilitychange", seen);
    pages = [];
    forget();
  }
  function wait() {
    due = performance.now() + MINUTE_MS;
    timer = setTimeout(minute, MINUTE_MS);
  }
  async function minute() {
    const late = performance.now() - due;
    wait();
    // Hidden, or the last note not taken yet: what's counted goes into the next sample.
    if (document.hidden || out) return;
    out = true;
    try {
      const free = await freeShare();
      const frames = await nextFrames();
      if (document.hidden) return;
      const sample = gather(late);
      if (free != null) sample.free = free;
      if (frames) sample.frames = frames;
      await send("perf_note", { sample: fit(sample) });
      refused = 0;
    } catch (e) {
      // An app without the command (an older one, a preview) won't have it later either.
      refused += 1;
      if (refused >= MAX_REFUSED || /perf_note|not found|not allowed/i.test(String(e?.message || e))) stop();
    } finally {
      out = false;
    }
  }
  wait();
})();
