// The launcher (shell.html): one window with a menu, a strip with the window's controls and
// one page at a time. Home, widgets and themes are written in shell.html; the other fourteen
// are pages of their own, each in a frame (inshell.js is this page's other end in them). Any
// of the fourteen can be in a window of its own instead (popout.js): it isn't here then, and
// its entry in the menu is marked and brings that window forward.
//
// The app decides which page shows and which frames there are (src/shell.rs): this draws what
// it's told ("shell-state") and asks for changes. It never turns a page by itself: a page the
// app doesn't know of being shown would be refused what it asks for.
//
// Nothing is drawn or asked while the window is hidden or minimised. The page can't know
// that by itself (a hidden window still says it's visible), so the app says it: in that same
// event, and in `shell_state` as the page loads, which is all it asks then.
// Names come from network traffic, so everything is set with textContent, never innerHTML.
//
// Loaded after skin.js (the scene and the colours) and before themes.js and widgetspage.js.

const tauri = window.__TAURI__;
const invoke = tauri.core.invoke;

// The first thing to go wrong in the page, for the page walk (src/walk.rs): said with its being
// ready, or on its own if it comes later. In a promise too: most of what's read is awaited.
let problem = null;
let readySaid = false;
// (A layout that didn't settle within one frame is the browser's own note, and no error.)
const counts = (e) => !!e.message && !e.message.startsWith("ResizeObserver loop");
function errorOf(e) {
  if (e.message) return `${e.message} (${String(e.filename).split("/").pop()}:${e.lineno})`;
  return `unanswered: ${(e.reason && e.reason.message) || e.reason}`;
}
function wrong(what) {
  if (problem) return;
  problem = what;
  if (readySaid) report("home", 0, problem);
}
const report = (page, load, what) => invoke("page_ready", { page, load, problem: what }).catch(() => {});
window.addEventListener("error", (e) => counts(e) && wrong(errorOf(e)));
window.addEventListener("unhandledrejection", (e) => wrong(errorOf(e)));
const win = tauri.window.getCurrentWindow();
const $ = (id) => document.getElementById(id);

// Listened to as this window, by everything in it: without a target a script hears what the app
// says to any window, so what's for an Inspect in a window of its own would turn this one's too.
const here = win.label ? { target: win.label } : {};
const listen = (event, fn, options) => tauri.event.listen(event, fn, Object.assign({}, options, here));

const REFRESH_MS = 1000;

// ---------------------------------------------------------------- how the window stands

const up = { showing: false, focused: false, maximized: false, on_top: false };

function stands(now) {
  const was = up.showing;
  for (const k of Object.keys(up)) up[k] = !!now[k];
  $("win").classList.toggle("maximized", up.maximized);
  const max = up.maximized ? "Restore" : "Maximise";
  $("max").title = max;
  $("max").setAttribute("aria-label", max);
  drawPin();
  fold(!!now.menu_shut);
  Skin.stands(up);
  if (up.showing === was) return;
  if (up.showing) {
    startAsking();
    askRelease();
  } else stopAsking();
}

// The window's size, or the screen's scale (moved to another screen): the browser doesn't
// always say the second, so it's looked at with each refresh too.
let scale = window.devicePixelRatio;
function sized() {
  scale = window.devicePixelRatio;
  Skin.resize();
}
window.addEventListener("resize", sized);

// ---------------------------------------------------------------- the menu and the pages

// The pages in frames, by the menu's names. Home, widgets and themes are part of this page.
const FILES = {
  analysis: "analysis.html", history: "history.html", attempts: "attempts.html", bosscasts: "bosscasts.html",
  inspect: "inspect.html", arcana: "arcana.html", collection: "collection.html", checklist: "checklist.html",
  petmap: "petmap.html", legions: "legions.html", battles: "battles.html",
  market: "market.html", blackmarket: "blackmarket.html", settings: "settings.html",
};
const OWN = ["home", "widgets", "themes"];
const buttonOf = (name) => document.querySelector(`#menu [data-page="${name}"]`);
const nameOf = (name) => buttonOf(name).textContent.trim();

let page = null;
// Each frame there is, by page: its box, which making of it the app counts it as, how it's
// told, and what it was told last.
const frames = new Map();
// The pages that are part of this one are told as the frames are: fn(shown, left), `left`
// when it's another page now, not only the launcher put away.
const own = new Map();
function shellPage(name, fn) {
  own.set(name, { fn, told: false });
}
// A row of choices in one of them works as one stop of the Tab key: the arrows go along it
// and choose, as a radio group does.
function roving(box) {
  box.addEventListener("keydown", (e) => {
    const all = [...box.querySelectorAll("[role=radio]:not(:disabled)")];
    const at = all.indexOf(document.activeElement);
    if (at < 0) return;
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = all[(to + all.length) % all.length];
    next.focus();
    next.click();
  });
}
// Marks what's chosen in such a row (null: nothing in it is).
function mark(box, chosen) {
  const all = [...box.querySelectorAll("[role=radio]")];
  const on = all.find((b) => b.dataset.value === chosen);
  for (const b of all) {
    b.setAttribute("aria-checked", String(b === on));
    b.tabIndex = b === (on || all[0]) ? 0 : -1;
  }
}
// A frame that's part of one of those (a widget's settings), and whether it's seen now.
let parts = [];
function shellFrame(frame, seen) {
  parts.push({ frame, seen, part: true, tell: null, told: false });
}
// By its window and not its page's name: the settings page can be there twice, as itself and
// as a widget's settings.
const placeOf = (w) => [...frames.values(), ...parts].find((f) => f.frame.contentWindow === w) || null;

function makeFrame(name, load) {
  const box = document.createElement("section");
  box.id = `page-${name}`;
  box.className = "page framed away";
  box.setAttribute("aria-label", nameOf(name));
  const frame = document.createElement("iframe");
  frame.title = nameOf(name);
  frame.className = "loading";
  frames.set(name, { name, box, frame, load, tell: null, told: false });
  box.append(frame);
  $("pages").append(box);
  frame.src = FILES[name];
}

// What a page does as it's told is its own: an error in it mustn't keep the launcher from
// turning to the next one.
function safely(fn) {
  try {
    fn();
  } catch (e) {
    console.error(e);
  }
}
// `came`: it's shown because it was turned to, not because the window came up again.
function tellPage(f, now, came = false) {
  if (!f.tell || f.told === now) return;
  f.told = now;
  safely(() => f.tell(now, came));
}
function tellOwn(name, now, left = false) {
  const p = own.get(name);
  if (!p || p.told === now) return;
  p.told = now;
  safely(() => p.fn(now, left));
}
function tellParts() {
  // (One let go has nothing left to be told with.)
  parts = parts.filter((p) => p.frame.isConnected);
  for (const p of parts) tellPage(p, !!p.seen());
}

// The keys go to the page: digits, / and Esc are its own. They never stay with what went
// with its page: the frame of one left goes on having them though it can't be seen, and a
// button of one hidden leaves them nowhere.
function giveFocus() {
  const f = frames.get(page);
  const at = document.activeElement;
  if (f) {
    if (at && at.tagName === "IFRAME" && at !== f.frame) at.blur();
    if (document.hasFocus() && !$("closing").open) f.frame.contentWindow.focus();
  } else if (at && at.closest && at.closest(".page.away, [hidden]")) {
    at.blur();
    if (document.hasFocus()) buttonOf(page).focus();
  }
}
// Nothing of the launcher's own that can be seen has them: not a button of the menu or the strip.
function keysFree() {
  const at = document.activeElement;
  return !at || at === document.body || at.tagName === "IFRAME" || !!at.closest(".page.away, [hidden]");
}
// (Brought to the front with nothing of it having had the keys: a page opened from the game.)
window.addEventListener("focus", () => {
  if (up.showing && document.activeElement === document.body) giveFocus();
});

// A page's panels come in as it's turned to. A page in a frame has its own do it (inshell.js).
function enter(box) {
  box.classList.remove("enter");
  void box.offsetWidth;
  box.classList.add("enter");
}

// How things stand, as the app says.
function turned(now) {
  const was = up.showing;
  stands(now);
  const there = new Map(now.frames.map((f) => [f.page, f.load]));
  // (Its frame made anew is a page come to as well: an Inspect window put back on it.)
  const came = page !== now.page || (frames.get(page) || {}).load !== there.get(page);
  drawOut(now);
  // What's left hears of it first: it may have something to save, or to let go.
  for (const [name, f] of frames) if (!up.showing || name !== now.page || there.get(name) !== f.load) tellPage(f, false);
  for (const name of OWN) if (!up.showing || name !== now.page) tellOwn(name, false, name !== now.page);
  tellParts();
  for (const [name, f] of [...frames]) {
    if (there.get(name) === f.load) continue;
    f.box.remove();
    frames.delete(name);
  }
  for (const [name, load] of there) if (!frames.has(name)) makeFrame(name, load);
  if (came) {
    if (page) $(`page-${page}`)?.classList.add("away");
    page = now.page;
    const box = $(`page-${page}`);
    box.classList.remove("away");
    enter(box);
    $("pages").classList.toggle("on-frame", !!FILES[page]);
    for (const b of document.querySelectorAll("#menu [data-page]")) {
      if (b.dataset.page === page) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    $("crumb").textContent = nameOf(page);
    drawPop();
  }
  pageBefore = !!now.back;
  drawBack();
  if (up.showing) {
    // (The focus first: then the page needn't be told of one it has.)
    if (came || (frames.has(page) && (!was || keysFree()))) giveFocus();
    if (frames.has(page)) tellPage(frames.get(page), true, came);
    else tellOwn(page, true);
    tellParts();
    // Before any of it is painted: one that wasn't seen as the colours changed has them now.
    Skin.dress();
  } else {
    closeEntryMenu();
    // (Minimised with the question up: the app has dropped it, and asks again next time.)
    if ($("closing").open) $("closing").close();
  }
}

const visit = (name) => invoke("visit_page", { page: name }).catch(() => {});
// Back (the arrow, Esc, a page's close): a step taken in the page shown first (someone clicked in
// its list: inshell.js), and with none left the page before it, which the app has.
let pageBefore = false;
const stepsHere = () => (frames.get(page) || {}).steps || 0;
function goBack() {
  if (!stepsHere()) return invoke("page_back").catch(() => {});
  safely(frames.get(page).stepBack);
  return Promise.resolve();
}
function drawBack() {
  $("back").hidden = !pageBefore && !stepsHere();
}
$("back").addEventListener("click", () => {
  goBack();
  // (Its last step back: the arrow is gone, and the keys go on in the page.)
  if ($("back").hidden) giveFocus();
});
for (const b of document.querySelectorAll("#menu [data-page]")) {
  // (Its label is its name folded too, when only the tip would be left.)
  b.setAttribute("aria-label", nameOf(b.dataset.page));
  b.addEventListener("click", () => {
    if (b.dataset.page === page) giveFocus();
    else visit(b.dataset.page);
  });
  // (The Menu key and Shift+F10 come as this too.)
  if (FILES[b.dataset.page]) b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openEntryMenu(b, e);
  });
}
document.addEventListener("keydown", (e) => {
  // (Held down, Esc is one step: not back through every page and then away.)
  if (e.key === "Escape" && !e.repeat && !e.defaultPrevented && !$("closing").open) goBack();
});

// To the settings on one of their tabs, wherever they are: the page is told which ("settings-tab").
const openSettings = (tab) => invoke("open_settings", { tab }).catch(sayStrip);

// ---------------------------------------------------------------- pages in windows of their own

// A sentence in the strip, for a few seconds: why no window opened, what a page has to say.
const SAID_MS = 6000;
let saidTimer = 0;
function sayStrip(text) {
  text = String(text || "");
  clearTimeout(saidTimer);
  say("strip-said", text);
  hint("strip-said", text);
  if (text) saidTimer = setTimeout(() => sayStrip(""), SAID_MS);
}

// The pages that are out, as the app last said. Inspect never is: its windows are copies.
let out = [];
function drawOut(now) {
  out = now.out || [];
  const inspects = now.inspects || 0;
  for (const b of document.querySelectorAll("#menu [data-page]")) {
    const name = b.dataset.page;
    const isOut = out.includes(name);
    const windows = name === "inspect" ? inspects : 0;
    b.classList.toggle("out", isOut);
    if (windows) b.dataset.windows = String(windows);
    else delete b.dataset.windows;
    const label = nameOf(name) + (isOut ? ", in its own window" : windows ? `, ${windows} window${windows === 1 ? "" : "s"} open` : "");
    if (b.getAttribute("aria-label") !== label) b.setAttribute("aria-label", label);
  }
}
function drawPop() {
  $("pop").hidden = !FILES[page];
  const what = page === "inspect" ? "Open in a new window" : "Open in its own window";
  hint("pop", what);
  $("pop").setAttribute("aria-label", what);
}

// The page saves where it is and that goes along. It's left by that; Inspect's stays, and its
// window is on who this one is on. Refused, it's shown as it was.
async function popOut(name) {
  const f = frames.get(name);
  if (f && name !== "inspect") tellPage(f, false);
  else if (f && f.keep) safely(f.keep);
  try {
    await invoke("pop_out", { page: name, carried: GCCarry.take(name) });
  } catch (e) {
    sayStrip(e);
    if (f && frames.get(name) === f && page === name) tellPage(f, up.showing);
  }
}
// (Once for a double click: by its second one the launcher is on another page, and that would
// go out too.)
$("pop").addEventListener("click", (e) => e.detail > 1 || popOut(page));

// Where a page was in its window, just before the app gives it back. (An Inspect that's here
// is left first: it saves whom it was on, and is to come back on whom the window was.)
function takeBack({ page: name, keys }) {
  const f = frames.get(name);
  if (f) tellPage(f, false);
  GCCarry.put(name, keys);
}

// What an entry of the menu has more than a click: a small menu of its own, by the right
// button or the Menu key.
const entryMenu = $("entry-menu");
let entryOf = null;
function openEntryMenu(b, e) {
  const name = b.dataset.page;
  const choices = name === "inspect"
    ? [["Open a new Inspect window", () => popOut(name)]]
    : out.includes(name)
      ? [["Bring its window forward", () => visit(name)], ["Put it back in the launcher", () => invoke("put_page_back", { page: name }).catch(sayStrip)]]
      : [["Open in its own window", () => popOut(name)]];
  entryMenu.replaceChildren(...choices.map(([text, act]) => {
    const one = document.createElement("button");
    one.type = "button";
    one.tabIndex = -1;
    one.setAttribute("role", "menuitem");
    one.textContent = text;
    one.addEventListener("click", () => {
      closeEntryMenu(true);
      act();
    });
    return one;
  }));
  entryMenu.setAttribute("aria-label", nameOf(name));
  entryMenu.hidden = false;
  entryOf = b;
  // At the pointer where that's on the entry (a key's has no such place), and in the window.
  const at = b.getBoundingClientRect();
  const on = e.clientX > at.left && e.clientX < at.right && e.clientY >= at.top && e.clientY <= at.bottom;
  const [x, y] = on ? [e.clientX, e.clientY] : [at.left + 34, at.bottom];
  entryMenu.style.left = `${Math.max(6, Math.min(x, window.innerWidth - entryMenu.offsetWidth - 6))}px`;
  entryMenu.style.top = `${Math.max(6, Math.min(y, window.innerHeight - entryMenu.offsetHeight - 6))}px`;
  entryMenu.children[0].focus();
}
// `back`: the keys go back to the entry.
function closeEntryMenu(back = false) {
  if (entryMenu.hidden) return;
  entryMenu.hidden = true;
  if (back && entryOf) entryOf.focus();
  entryOf = null;
}
entryMenu.addEventListener("keydown", (e) => {
  const all = [...entryMenu.children];
  const at = all.indexOf(document.activeElement);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
  if (to !== undefined) {
    e.preventDefault();
    all[(to + all.length) % all.length].focus();
  } else if (e.key === "Escape" || e.key === "Tab") {
    // (Kept to itself: that Esc is no step back.)
    e.preventDefault();
    closeEntryMenu(true);
  }
});
document.addEventListener("pointerdown", (e) => entryMenu.contains(e.target) || closeEntryMenu(), true);
window.addEventListener("blur", () => closeEntryMenu());

// The menu, whole or folded to its icons; saved for next time.
const RAIL_WIDTHS = [224, 68];
function fold(shut) {
  $("win").classList.toggle("shut", shut);
  const what = shut ? "Expand menu" : "Collapse menu";
  $("collapse").title = what;
  $("collapse").setAttribute("aria-label", what);
  $("collapse").setAttribute("aria-expanded", String(!shut));
}
// A page takes the width it's to have at once, not each on the way there as the menu folds:
// the analysis would be drawn again for every one. (Two quick clicks measure a width half
// way there: the end puts it right.)
let holding = 0;
function holdFrames(shut) {
  const [open, folded] = RAIL_WIDTHS;
  const width = `${$("pages").clientWidth + (shut ? open - folded : folded - open) - 2}px`;
  for (const f of frames.values()) f.frame.style.width = width;
  clearTimeout(holding);
  holding = setTimeout(() => {
    for (const f of frames.values()) f.frame.style.width = "";
  }, 450);
}
$("collapse").addEventListener("click", () => {
  const shut = !$("win").classList.contains("shut");
  holdFrames(shut);
  fold(shut);
  invoke("set_launcher_menu", { shut }).catch(() => {});
});

// What a page in a frame has of the launcher (inshell.js).
window.GCShell = {
  // (In a window of its own a page has the same from popout.js, there with `popped` true.)
  popped: false,
  app: tauri,
  // A page joins as it loads, by its window: `tell(shown, came)` is called whenever `shown`
  // changes from what it's answered now (`came`: the page was turned to), and `redress(saved)`
  // when it's to take the launcher's colours again. `part`: it's a widget's settings. `keep()`
  // has it save where it is without being left, `stepBack()` take back a step taken in it.
  join(w, tell, redress, keep, stepBack) {
    const f = placeOf(w);
    if (!f) return { shown: false, part: false };
    f.tell = tell;
    f.keep = keep;
    f.stepBack = stepBack;
    // (Loaded again, it has none.)
    this.steps(w, 0);
    f.told = up.showing && (f.part ? !!f.seen() : page === f.name);
    Skin.join(w, redress, () => f.told);
    return { shown: f.told, part: !!f.part };
  },
  // It has loaded and listens. (A frame's `load` goes back with it: the app doesn't take an
  // old frame's word for a new one's.)
  ready(w, wrong) {
    const f = placeOf(w);
    if (!f) return;
    f.frame.classList.remove("loading");
    if (f.part) {
      if (wrong) this.wrong(w, wrong);
      return;
    }
    if (f.name === page && up.showing) giveFocus();
    report(f.name, f.load, wrong);
  },
  // Something went wrong in it after that. (A widget's settings are part of the Widgets page.)
  wrong(w, what) {
    const f = placeOf(w);
    if (f) report(f.part ? "widgets" : f.name, f.part ? 0 : f.load, what);
  },
  counts,
  errorOf,
  back: goBack,
  // So many steps were taken in it that can be taken back.
  steps(w, n) {
    const f = placeOf(w);
    if (!f || f.part) return;
    f.steps = n;
    if (f.name === page) drawBack();
  },
  // The appearance a page gets for the overlay's: the scene's colours on it.
  dress: Skin.page,
  // Listening through here stops as the page goes: from the frame's own code it couldn't be
  // stopped any more, and the whole page would be kept for it (see hud.js, which does the
  // same for the overlay's widgets).
  listen(from, event, handler, options) {
    let held = handler;
    const listening = listen(event, (e) => held && held(e), options);
    from.addEventListener("pagehide", () => {
      held = null;
      listening.then((stop) => stop()).catch(() => {});
    });
    return listening.then((stop) => () => {
      held = null;
      return stop();
    });
  },
  up,
  // The settings at one of their tabs, for a page that says what's switched off there.
  settings: openSettings,
  // A sentence of the page's in the strip. (Whom it's on, `title`, is for a window's strip.)
  say: sayStrip,
  title() {},
};

// ---------------------------------------------------------------- the window's controls

function drawPin() {
  $("pin").setAttribute("aria-pressed", String(up.on_top));
  $("pin").title = up.on_top ? "Kept on top · click to let other windows cover it" : "Keep on top";
}
// (Saved by the app, which says how it came out in the next "shell-state".)
$("pin").addEventListener("click", () => invoke("set_launcher_on_top", { on: !up.on_top }).catch(() => {}));
$("min").addEventListener("click", () => win.minimize().catch(() => {}));
$("max").addEventListener("click", () => win.toggleMaximize().catch(() => {}));
// A double click where the window is dragged by does the same, as on any title bar. (Tauri has
// one of its own, on the document, for windows that can be resized: both, and it would be
// maximised and back at once. So this one hears it first and keeps it to itself.)
for (const at of document.querySelectorAll("[data-tauri-drag-region]")) {
  at.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.detail !== 2 || e.target.closest("button")) return;
    e.preventDefault();
    e.stopPropagation();
    win.toggleMaximize().catch(() => {});
  }, true);
}
// Its edges and corners: Windows does the resizing from there. (The focus stays where it is.)
for (const at of document.querySelectorAll("#edges [data-edge]")) {
  at.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (!up.maximized) win.startResizeDragging(at.dataset.edge).catch(() => {});
  });
}
// (As Alt+F4: the app ends, or asks first, or minimises it: see "closing" below.)
$("exit").addEventListener("click", () => win.close().catch(() => {}));

// ---------------------------------------------------------------- a newer release

// What the app knows of a newer release on GitHub ({ version, url }, or null): it asks there
// and says so (src/update.rs), and this only shows it. Nothing here goes online.
let releaseTold = false;
let releaseAsked = false;
function takeRelease(now) {
  if (now) say("update-words", `v${now.version} available`);
  const b = $("update");
  const had = !now && document.activeElement === b;
  b.hidden = !now;
  if (had) giveFocus();
}
// Once, as the window first shows: after that the app says it of itself ("update-release").
function askRelease() {
  if (releaseAsked) return;
  releaseAsked = true;
  // (Told meanwhile, the answer is the older of the two.)
  invoke("update_release").then((now) => releaseTold || takeRelease(now)).catch(() => {});
}
$("update").addEventListener("click", () => invoke("open_update_page").catch(() => {}));

// ---------------------------------------------------------------- home

const PHASES = {
  idle: ["idle", ""],
  starting: ["starting", "is-warn"],
  waiting: ["waiting", "is-warn"],
  capturing: ["capturing", "is-ok"],
  replay: ["replay", "is-ok"],
  error: ["error", "is-bad"],
};
const LEVELS = ["is-ok", "is-warn", "is-bad"];
let state = null;
let timer = null;

function fmt(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e4) return (n / 1e3).toFixed(1) + "K";
  return Math.round(n).toLocaleString("en-US");
}
function clock(s) {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
// Only what changed is set: text set again is drawn again, and the glass over it.
function say(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text;
}
function hint(id, text) {
  if ($(id).title !== text) $(id).title = text;
}
function level(e, cls) {
  for (const c of LEVELS) e.classList.toggle(c, c === cls);
}

// The overlay in words: running or stopped, or why it isn't to be seen.
function overlayWords(s) {
  if (s.arranging) return ["Overlay being arranged", "is-ok"];
  if (!s.overlay_on) return ["Overlay stopped", ""];
  if (s.hidden) return [`Overlay hidden · ${s.hide_keys.replace(/Key(.)/, "$1").replace(/Digit(.)/, "$1")} shows it`, "is-warn"];
  if (s.step_aside === "menu") return ["Overlay hidden for a game menu", "is-ok"];
  if (s.step_aside === "arena") return ["Overlay hidden for an arena screen", "is-ok"];
  if (s.step_aside === "loading") return ["Overlay hidden for a loading screen", "is-ok"];
  if (!s.overlay_showing) return [s.game ? "Overlay on, not over the game now" : "Overlay on, waiting for the game", "is-warn"];
  return ["Overlay running", "is-ok"];
}

const END = { kill: ["kill", "is-ok"], wipe: ["wipe", "is-bad"], manual: ["ended", ""], zone: ["left the map", ""], idle: ["went quiet", ""] };
const HISTORY_TIP = buttonOf("history").title;
// The rest of the group's part in a fight: their DPS, your share of it, and how many they were.
function fightMore(f) {
  const n = `${f.players} player${f.players === 1 ? "" : "s"}`;
  if (f.my_dps == null || f.players < 2 || !(f.total_dps > 0)) return n;
  return `${fmt(f.total_dps)} party · ${Math.round((f.my_dps / f.total_dps) * 100)}% yours · ${n}`;
}

function drawHome(s) {
  const [overlay, overlayLevel] = overlayWords(s);
  say("overlay-state", overlay);
  level($("overlay-state").parentElement, overlayLevel);
  const [phase, phaseLevel] = PHASES[s.status.phase] || [s.status.phase, ""];
  say("capture-text", `Status: ${phase}`);
  hint("capture", s.status.message);
  level($("capture"), phaseLevel);
  say("ping", s.ping_ms != null ? `${s.ping_ms} ms` : "");
  // Its window is up; connected once its messages come in.
  say("game-text", !s.game ? "Game not running" : s.status.phase === "capturing" ? "Game connected" : "Game running");
  level($("game"), !s.game ? "" : s.status.phase === "capturing" ? "is-ok" : "is-warn");
  // Two game connections taking turns (two copies of the game, or a ping reducer passing it
  // on twice): said here, with the messages since the capture started. Nothing is dropped.
  const twice = s.status.overlapping || 0;
  $("twice").hidden = !twice;
  say("twice-text", twice ? `Two connections at once: ${fmt(twice)} messages` : "");
  // What's wrong, in full: the only place that says so (Npcap missing, say).
  const wrong = s.status.phase === "error";
  $("problem").hidden = !wrong;
  say("problem", wrong ? s.status.message : "");

  const action = s.hidden && s.overlay_on ? "Show overlay" : s.overlay_on ? "Stop overlay" : "Launch overlay";
  say("toggle", action);
  // Home's button and the Widgets page's.
  for (const [id, off] of [["arrange", "Arrange widgets"], ["wd-arrange", "Arrange"]]) {
    $(id).disabled = !s.overlay_showing && !s.arranging;
    $(id).setAttribute("aria-pressed", String(!!s.arranging));
    say(id, s.arranging ? "Save the layout" : off);
    hint(id, s.arranging ? "Save the layout and stop arranging" : s.overlay_showing ? "Move and resize the widgets over the game" : "Move and resize the widgets (the overlay must be over the game)");
  }

  // In the menu: the version, how many fights are kept, and in its card the same in short.
  say("version", s.version);
  const tip = `${HISTORY_TIP} · ${s.fights} fight${s.fights === 1 ? "" : "s"}`;
  if (buttonOf("history").title !== tip) buttonOf("history").title = tip;
  $("win").classList.toggle("overlay-on", s.overlay_on && !s.hidden);
  say("card-state", overlay);
  hint("card-state", overlay);
  level($("card-state").parentElement, overlayLevel);
  level($("card-toggle"), overlayLevel);
  const count = `${s.widgets} widget${s.widgets === 1 ? "" : "s"}`;
  say("card-widgets", s.overlay_showing ? `${count} on screen` : count);
  hint("card-toggle", action);
  if ($("card-toggle").getAttribute("aria-label") !== action) $("card-toggle").setAttribute("aria-label", action);

  const f = s.fight;
  hint("tile-fight", f ? "Open its analysis" : "Open the history");
  say("fight-label", f && f.live ? "This fight" : "Last fight");
  say("fight-name", f ? f.target || "Unknown target" : "None yet");
  const [end, endLevel] = !f ? ["", ""] : f.live ? ["in combat", ""] : END[f.end] || END.manual;
  say("fight-figures", f ? `${clock(f.duration_s)} · ${f.my_dps != null ? `${fmt(f.my_dps)} your DPS` : `${fmt(f.total_dps)} DPS`} · ` : "");
  say("fight-end", end);
  level($("fight-end"), endLevel);
  say("fight-more", f ? fightMore(f) : "");
  say("widgets-count", `${s.widgets} on`);
  say("widgets-line", s.overlay_showing ? "over the game" : s.overlay_on ? "not over the game now" : "the overlay is stopped");
  say("capture-word", phase.charAt(0).toUpperCase() + phase.slice(1));
  say("capture-line", s.status.message);
  hint("capture-line", s.status.message);
}

async function refresh() {
  if (!up.showing) return;
  try {
    state = await invoke("launcher_state");
  } catch {
    return;
  }
  drawHome(state);
  if (scale !== window.devicePixelRatio) sized();
}
function startAsking() {
  if (timer) return;
  timer = setInterval(refresh, REFRESH_MS);
  refresh();
}
function stopAsking() {
  clearInterval(timer);
  timer = null;
}

async function toggleOverlay() {
  // (Hidden by the hotkey, it's brought back, as if it was off.)
  await invoke("set_overlay", { on: !(state && state.overlay_on && !state.hidden) }).catch(() => {});
  refresh();
}
async function arrangeWidgets() {
  await invoke("hud_edit", { on: !(state && state.arranging) }).catch(() => {});
  refresh();
}
$("toggle").addEventListener("click", toggleOverlay);
$("card-toggle").addEventListener("click", toggleOverlay);
$("arrange").addEventListener("click", arrangeWidgets);
// (The fight going on, or the last one: by the command every link to the analysis uses.)
$("tile-fight").addEventListener("click", () => (state && state.fight ? invoke("open_analysis", { fight: null, run: null, player: null }).catch(() => {}) : visit("history")));
$("tile-widgets").addEventListener("click", () => visit("widgets"));
$("tile-capture").addEventListener("click", () => openSettings("general"));
$("th-to-settings").addEventListener("click", () => openSettings("appearance"));

const NYERKS = 7;
let lastNyerk = 0;
$("shugo").addEventListener("click", () => {
  let n;
  do n = 1 + Math.floor(Math.random() * NYERKS);
  while (n === lastNyerk);
  lastNyerk = n;
  const sound = new Audio(`sounds/nyerk-${n}.wav`);
  sound.volume = 0.8;
  sound.play().catch(() => {});
  const b = $("shugo");
  b.classList.remove("nyerk");
  void b.offsetWidth;
  b.classList.add("nyerk");
});

// Food for the koi: only while they're there and swim, as the scene says after each change of it.
function drawFeed() {
  const b = $("feed");
  const { engine } = Skin.now();
  const had = document.activeElement === b;
  b.hidden = !(engine && engine.feeds());
  if (had && b.hidden) giveFocus();
}
Skin.follow(drawFeed);
// It falls where Home leaves the most of the water free: over what's written on the left, or beside
// it, in shares of the window.
function openPart() {
  const box = (e) => e.getBoundingClientRect();
  const all = box($("scene"));
  const [page, words, tiles] = [box($("page-home")), box($("hero").children[0]), box($("tile-fight"))];
  const top = box($("feed")).bottom;
  const over = { x0: page.left, y0: top, x1: page.right, y1: words.top };
  const beside = { x0: words.right, y0: top, x1: page.right, y1: tiles.top };
  const size = (r) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0);
  const { x0, y0, x1, y1 } = size(beside) > size(over) ? beside : over;
  return { x0: (x0 - all.left) / all.width, y0: (y0 - all.top) / all.height, x1: (x1 - all.left) / all.width, y1: (y1 - all.top) / all.height };
}
$("feed").addEventListener("click", () => {
  const { engine } = Skin.now();
  if (engine) engine.feed(openPart());
  drawFeed();
});

// ---------------------------------------------------------------- closing

// The x, Alt+F4 and the taskbar's Close all go by way of the app, which asks before ending
// while the overlay is on ("close-asked"): the answer goes back, with whether to keep it.
// Esc and Cancel stay, and that's never kept.
const closing = $("closing");
function askClosing() {
  if (closing.open) return;
  $("closing-kept").checked = false;
  closing.showModal();
}
function answer(what) {
  const remember = what !== "stay" && $("closing-kept").checked;
  closing.close();
  invoke("close_answer", { answer: what, remember }).catch(() => {});
  if (what === "stay") giveFocus();
}
$("closing-end").addEventListener("click", () => answer("end"));
$("closing-minimise").addEventListener("click", () => answer("minimise"));
$("closing-stay").addEventListener("click", () => answer("stay"));
closing.addEventListener("cancel", (e) => {
  e.preventDefault();
  answer("stay");
});

// ---------------------------------------------------------------- at load

// Once every script has run (each page of this one's has its say by then): how things stand,
// once, and then the pages that are part of this one say they're ready.
document.addEventListener("DOMContentLoaded", () => {
  Skin.start(invoke, listen);
  let told = false;
  Promise.all([
    listen("shell-state", (e) => {
      told = true;
      turned(e.payload);
    }),
    listen("page-carried", (e) => takeBack(e.payload)),
    listen("strip-said", (e) => sayStrip(e.payload.text)),
    listen("close-asked", askClosing),
    listen("update-release", (e) => {
      releaseTold = true;
      takeRelease(e.payload);
    }),
  ])
    .then(() => invoke("shell_state"))
    .then((now) => {
      // (Told meanwhile, the answer is the older of the two.)
      if (!told) turned(now);
      readySaid = true;
      for (const name of OWN) report(name, 0, name === "home" ? problem : null);
    })
    .catch((e) => console.error("the launcher doesn't know how it stands", e));
});
