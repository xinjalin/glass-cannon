// One of the launcher's pages in a window of its own (popout.html): a strip with its name and
// the window's controls, and the page's own html in one frame, as the launcher has it. The
// page's other end is inshell.js, which finds the same window.GCShell here as in the launcher:
// so a page works the same in both, and is told in both when it's seen and when it's left.
//
// The app makes the window (src/popout.rs) hidden, says which page it's for and where that
// page was (`popout_state`), and shows it once it's drawn (`popout_drawn`). Several of these
// can be open, six of them Inspect's, each on a character of its own.
//
// Going back is one way for all: the put-back button, the x, Alt+F4 and the launcher's menu
// end in go(), which has the page save where it is and hands that to the app (`put_back`);
// the app takes the window away.
//
// Everything listened to is listened to as this window ({ target }): without that a script
// hears what the app says to any other window too, another Inspect's character among it.
//
// It asks for nothing by itself after that, and has no clock but the one that takes a message
// off the strip again. Names come from network traffic: textContent, never innerHTML.

const tauri = window.__TAURI__;
const invoke = tauri.core.invoke;
const win = tauri.window.getCurrentWindow();
const $ = (id) => document.getElementById(id);

const target = win.label ? { target: win.label } : {};
const listen = (event, fn, options) => tauri.event.listen(event, fn, Object.assign({}, options, target));

const SAID_MS = 6000;

// Who this window is, as `popout_state` said: { page, name, slot, load, … }.
let me = null;
// The page's frame: how it's told, and what it was told last.
const page = { frame: null, tell: null, told: false, came: false, steps: 0, stepBack: null };

// ---------------------------------------------------------------- what goes wrong

// The first thing to go wrong, in the page or in this around it: told with the page's being
// ready, or on its own if it comes later. (As in shell.js.)
let problem = null;
let readySaid = false;
const counts = (e) => !!e.message && !e.message.startsWith("ResizeObserver loop");
function errorOf(e) {
  if (e.message) return `${e.message} (${String(e.filename).split("/").pop()}:${e.lineno})`;
  return `unanswered: ${(e.reason && e.reason.message) || e.reason}`;
}
const report = (what) => me && invoke("page_ready", { page: me.page, load: me.load, problem: what }).catch(() => {});
function wrong(what) {
  if (problem) return;
  problem = what;
  if (readySaid) report(problem);
}
window.addEventListener("error", (e) => counts(e) && wrong(errorOf(e)));
window.addEventListener("unhandledrejection", (e) => wrong(errorOf(e)));

// ---------------------------------------------------------------- the strip

let saidTimer = 0;
function say(text) {
  text = String(text || "");
  clearTimeout(saidTimer);
  $("said").textContent = text;
  $("said").title = text;
  if (text) saidTimer = setTimeout(() => say(""), SAID_MS);
}

// What the page is on (Inspect: who), after its name; the taskbar says it too.
let about = "";
function title(text) {
  text = String(text || "");
  if (!me || about === text) return;
  about = text;
  $("about").textContent = text;
  $("about").title = text;
  const whole = `Glass Cannon: ${me.name}${text ? ` / ${text}` : ""}`;
  document.title = whole;
  if (win.setTitle) win.setTitle(whole).catch(() => {});
}

// Back, as far as there's a way here: a step taken in the page (someone clicked in its list:
// inshell.js). With none left the arrow is gone, and Esc does nothing: never the window.
function goBack() {
  if (page.steps) page.stepBack();
}
const backHere = () => {
  goBack();
  // (Its last step back: the arrow is gone, and the keys go on in the page.)
  if ($("back").hidden && page.frame) page.frame.contentWindow.focus();
};
$("back").addEventListener("click", backHere);
// (With the keys on the strip, on that arrow say: in the page Esc is the page's, inshell.js.)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.repeat && !e.defaultPrevented) backHere();
});
$("min").addEventListener("click", () => win.minimize().catch(() => {}));
// (As Alt+F4: the app asks this page for where it is first, "popout-closing" below.)
$("exit").addEventListener("click", () => win.close().catch(() => {}));
$("put-back").addEventListener("click", () => go(true));
// A double click where the window is dragged by, and its edges: as the launcher's (shell.js).
for (const at of document.querySelectorAll("[data-tauri-drag-region]")) {
  at.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.detail !== 2 || e.target.closest("button")) return;
    e.preventDefault();
    e.stopPropagation();
    win.toggleMaximize().catch(() => {});
  }, true);
}
for (const at of document.querySelectorAll("#edges [data-edge]")) {
  at.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (!up.maximized) win.startResizeDragging(at.dataset.edge).catch(() => {});
  });
}

// ---------------------------------------------------------------- how the window stands

const up = { showing: false, focused: false, maximized: false, on_top: false };
// It has its colours: until then the look isn't told how the window stands, as it would let
// them wait for the window to show.
let dressed = false;

function stands(now) {
  for (const k of Object.keys(up)) up[k] = !!now[k];
  $("win").classList.toggle("maximized", up.maximized);
  if (dressed) Skin.stands(up);
  tellPage();
  if (up.showing) Skin.dress();
}

// The page is told what's so now: seen while the window can be, and not any more once it's on
// its way back. (`came`: the first time, when its blocks come in.)
function tellPage() {
  const now = up.showing && !going;
  if (!page.tell || page.told === now) return;
  page.told = now;
  const came = now && !page.came;
  if (now) page.came = true;
  try {
    page.tell(now, came);
  } catch (e) {
    console.error(e);
  }
  if (now) giveFocus();
}

// The keys go to the page: digits, / and Esc are its own.
function giveFocus() {
  const at = document.activeElement;
  if (up.showing && page.frame && document.hasFocus() && (!at || at === document.body)) page.frame.contentWindow.focus();
}
window.addEventListener("focus", giveFocus);

// ---------------------------------------------------------------- going back

// The page is left, where it is goes along, and the app takes the window away. Once: asked
// again meanwhile it's on its way; refused, it's here still and can be asked again.
let going = false;
async function go(show) {
  if (going) return;
  going = true;
  tellPage();
  try {
    await invoke("put_back", { carried: me ? GCCarry.take(me.page) : {}, show });
  } catch (e) {
    going = false;
    say(e);
    tellPage();
  }
}

// ---------------------------------------------------------------- the page

function makeFrame() {
  const box = document.createElement("section");
  box.id = `page-${me.page}`;
  box.className = "page framed";
  box.setAttribute("aria-label", me.name);
  const frame = document.createElement("iframe");
  frame.title = me.name;
  frame.className = "loading";
  page.frame = frame;
  box.append(frame);
  $("pages").append(box);
  frame.src = `${me.page}.html`;
}

const mine = (w) => !!page.frame && page.frame.contentWindow === w;

// What the page has of this window: the launcher's own names for it all (shell.js says more
// of each).
window.GCShell = {
  popped: true,
  app: tauri,
  join(w, tell, redress, keep, stepBack) {
    if (!mine(w)) return { shown: false, part: false };
    page.tell = tell;
    page.stepBack = stepBack;
    this.steps(w, 0);
    page.told = up.showing && !going;
    if (page.told) page.came = true;
    Skin.join(w, redress, () => page.told);
    return { shown: page.told, part: false };
  },
  ready(w, wrongs) {
    if (!mine(w)) return;
    page.frame.classList.remove("loading");
    giveFocus();
    problem = problem || wrongs;
    readySaid = true;
    report(problem);
  },
  wrong(w, what) {
    if (mine(w)) report(what);
  },
  counts,
  errorOf,
  // There's no page before it: Esc closes what's open in the page or takes a step in it back,
  // and never the window.
  back: goBack,
  steps(w, n) {
    if (!mine(w)) return;
    page.steps = n;
    $("back").hidden = !n;
  },
  dress: Skin.page,
  // (Stopped as the page goes: see shell.js.)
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
  settings: (tab) => invoke("open_settings", { tab }).catch(say),
  say,
  title(w, text) {
    if (mine(w)) title(text);
  },
};

// ---------------------------------------------------------------- at load

// The colours first and then the page: the window is shown once it's told it's drawn, and is
// never seen in others. Told so whatever goes wrong before it: there's a window to close then.
document.addEventListener("DOMContentLoaded", async () => {
  try {
    Skin.start(invoke, listen);
    let told = null;
    await Promise.all([
      listen("popout-state", (e) => stands((told = e.payload))),
      listen("popout-closing", (e) => go(!!(e.payload && e.payload.show))),
    ]);
    const start = await invoke("popout_state");
    GCCarry.put(start.page, start.carried);
    me = start;
    $("crumb").textContent = me.name;
    document.title = `Glass Cannon: ${me.name}`;
    await Skin.stands({ showing: true });
    dressed = true;
    // (Told meanwhile, the answer is the older of the two.)
    stands(told || me.state);
    makeFrame();
  } catch (e) {
    console.error("this window doesn't know what it's for", e);
    say(e);
  } finally {
    invoke("popout_drawn").catch(() => {});
  }
});
