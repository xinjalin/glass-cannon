// Shared by the launcher's pages in frames (history, attempts, the market…) and the overlay's
// side widgets (cooldowns, world timers, target frame, party cooldowns): the app's appearance
// and small helpers; for the pages, their close button and Esc. Loaded after theme.js.

// A widget's page (class "widget") is a frame in the HUD's page, which lends it the app
// (frames don't get it themselves). The settings show and hide it. What it listens to
// through the lent app stops with it: hud.js sees to that.
const WIDGET = document.documentElement.classList.contains("widget");
// (In the launcher's Widgets page a widget's settings have it from inshell.js, already.)
const tauri = WIDGET && !window.GCInShell ? window.parent.__TAURI__ : window.__TAURI__;
const invoke = tauri.core.invoke;
const $ = (id) => document.getElementById(id);
// A page that fits its content (the target frame) tells the overlay how tall it is.
if (WIDGET && document.body.hasAttribute("data-fit")) {
  document.documentElement.classList.add("fit");
  const wide = document.body.hasAttribute("data-fit-width");
  // Its full height (scrollHeight: what it would take, not the box it has now), whenever
  // its content changes.
  let sent = "";
  const report = () => {
    // With the box shorter than the content, the list scrolls inside it: count what's
    // scrolled away too, or the box could never grow back.
    const scroll = $("panel").querySelector(".scroll");
    const hidden = scroll ? scroll.scrollHeight - scroll.clientHeight : 0;
    // (A pixel spare: heights in fractions of one round down.)
    const h = Math.ceil($("panel").scrollHeight + hidden) + 1;
    // One that fits its width too (an action bar): as wide as what it shows.
    const w = wide ? Math.ceil($("panel").scrollWidth) + 1 : null;
    if (`${h}/${w}` === sent) return;
    sent = `${h}/${w}`;
    window.parent.postMessage({ type: "gc-fit", widget: document.body.dataset.panel, height: h, width: w }, "*");
  };
  new ResizeObserver(report).observe($("panel"));
  new MutationObserver(report).observe($("panel"), { childList: true, subtree: true, characterData: true, attributes: true });
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// Makes `parent`'s children what `kids` are, changing only what differs (an attribute, a
// text, a node of another kind) rather than putting the new ones in the old ones' place.
// A list built again for every reading (an action bar, ten times a second) then costs the
// page only what moved: its icons stay as they are, and what's animating goes on. For
// what's built of elements, attributes and text alone (a listener on a new node is lost).
// An icon (iconFor) is left alone when it's the same one, and changes places with the new
// one when it isn't: its picture is never read, compared or set again.
function morph(parent, kids) {
  const old = [...parent.childNodes];
  kids.forEach((kid, i) => {
    const was = old[i];
    if (!was) parent.append(kid);
    else if (was.nodeType !== kid.nodeType || was.nodeName !== kid.nodeName || was.iconKey !== kid.iconKey) was.replaceWith(kid);
    else if (was.iconKey !== undefined) return;
    else if (was.nodeType !== 1) {
      if (was.data !== kid.data) was.data = kid.data;
    } else {
      for (const a of [...was.attributes]) if (!kid.hasAttribute(a.name)) was.removeAttribute(a.name);
      for (const a of kid.attributes) {
        // Its style goes through the element's own style, not the attribute: the app's
        // content security policy refuses a style attribute set as text, so a bar's width
        // or a sweep's angle written that way changed on paper and never on screen (a bar
        // stayed as wide as when it was first drawn, whatever its countdown said).
        if (a.name === "style") {
          if (was.style.cssText !== kid.style.cssText) was.style.cssText = kid.style.cssText;
        } else if (was.getAttribute(a.name) !== a.value) was.setAttribute(a.name, a.value);
      }
      morph(was, [...kid.childNodes]);
    }
  });
  for (const gone of old.slice(kids.length)) gone.remove();
}

// An amount, as the meter writes one (fmt in app.js): seven characters at most, and a dash for one
// that can't be.
function fmt(n) {
  if (!(n >= 0 && n < 999.995e12)) return "–";
  for (const [from, one, sign] of [[999.995e9, 1e12, "T"], [999.995e6, 1e9, "B"], [999.95e3, 1e6, "M"]]) if (n >= from) return (n / one).toFixed(2) + sign;
  if (n >= 1e4) return (n / 1e3).toFixed(1) + "K";
  return Math.round(n).toLocaleString("en-US");
}

// Where a shield sits on an HP bar, as shares of the bar: [start, length]. On from the
// HP's end; when HP and shield together pass the end, over the bar's last part instead,
// so it stays as long as it is. None without HP, a max, or a shield.
function shieldSpan(hp, max, shield) {
  if (hp == null || !max || !shield) return null;
  const len = Math.min(1, shield / max);
  const at = Math.max(0, Math.min(1, hp / max));
  return [Math.min(at, 1 - len), len];
}

function clock(s) {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

function timeOfDay(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function dayAndTime(ms) {
  const d = new Date(ms);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? timeOfDay(ms) : `${d.toLocaleDateString([], { weekday: "short" })} ${timeOfDay(ms)}`;
}

// Skill icons by key, loaded once each.
const icons = new Map();
// The <img>s made of each, used again. An icon is a data URL of 10 to 25 KB, and each new
// <img> given one has the browser take the whole of it in again: with a full overlay's
// widgets building their lists ten times a second, some 680 a second. One is free again
// once it's off the page (the list it was on was replaced, or morph kept the old one), but
// not in the turn it was handed out in, where it's still on its way there. So a list has
// two of each icon, one shown and one for the next drawing, and no more. (So an icon goes
// on the page in the turn it's asked for, and is left as it comes.)
const iconImages = new Map();
const ICON_IMAGES_KEPT = 40;
let iconTurn = 0;
let iconTurnEnds = false;
function iconImage(key, url) {
  if (!iconTurnEnds) {
    iconTurnEnds = true;
    queueMicrotask(() => {
      iconTurn += 1;
      iconTurnEnds = false;
    });
  }
  let made = iconImages.get(key);
  if (!made) iconImages.set(key, (made = []));
  let img = made.find((i) => !i.isConnected && i.iconTurn !== iconTurn);
  if (!img) {
    img = el("img", "icon");
    img.src = url;
    img.alt = "";
    img.iconKey = key;
    if (made.length < ICON_IMAGES_KEPT) made.push(img);
  }
  img.iconTurn = iconTurn;
  return img;
}
function iconFor(key, label, onLoad) {
  if (key != null && !icons.has(key)) {
    icons.set(key, null);
    invoke("skill_icon", { skill: key })
      .then((url) => {
        icons.set(key, url);
        if (url && onLoad) {
          lastSeen.clear();
          onLoad();
        }
      })
      .catch(() => {});
  }
  const url = key != null ? icons.get(key) : null;
  if (url) return iconImage(key, url);
  return el("span", "icon blank", label && !/^[#\d]/.test(label) ? label[0] : "");
}

// A class as the app names it, where a site has its own word for it. For what's written on
// screen: what's asked for and compared goes by the site's word.
const CLASS_WORDS = { Spiritmaster: "Elementalist", Fighter: "Brawler" };
const classWord = (c) => CLASS_WORDS[c] || c;

// aion2index's "31 minutes ago", short enough for a column: "31m ago" (anything else
// as it's written). For Legions and the ranking in Inspect.
const AGO = { second: ["s", 1], minute: ["m", 60], hour: ["h", 3600], day: ["d", 86400], week: ["w", 604800], month: ["mo", 2592000], year: ["y", 31536000] };
const agoParts = (text) => /^(\d+)\s*(second|minute|hour|day|week|month|year)s?\s+ago$/i.exec(String(text || "").trim());
function ago(text) {
  const m = agoParts(text);
  return m ? `${m[1]}${AGO[m[2].toLowerCase()][0]} ago` : text || "";
}

invoke("appearance").then(applyAppearance).catch(() => {});
tauri.event.listen("appearance", (e) => applyAppearance(e.payload));

// A page's close button and Esc: back to where you came from, in the launcher (inshell.js's
// stand-in for its window); in a window of its own (the black market's) they hide it.
if (!WIDGET) {
  const hide = () => tauri.window.getCurrentWindow().hide();
  $("close").addEventListener("click", hide);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide();
  });
}

// The action bar's bar colours (settings → action bar): a name, or a colour picked.
const BAR_COLOURS = { green: "#79dcaa", blue: "#6aa8f0", red: "#f87070", amber: "#f1c073", lavender: "#c8b4f7", rose: "#f2a8a4", mono: "#dcdcdc" };
const barColour = (c) => (c === "theme" ? "var(--bar, var(--accent-fill))" : BAR_COLOURS[c] || c);

// The cooldown widgets' bars in the action bar's colours and background (settings →
// cooldowns → action bar's colours), or, with none, their own: cooling in its cooling
// colour, ready full in its ready colour.
function applyCooldownBars(l) {
  const s = document.body.style;
  for (const [k, v] of [["--cd-cooling", l && l.cooling], ["--cd-ready", l && l.ready]]) {
    if (v) s.setProperty(k, barColour(v));
    else s.removeProperty(k);
  }
  document.body.classList.toggle("cd-bar-look", !!l);
  document.body.classList.toggle("cd-no-track", !!l && !l.background);
}

// A widget's note (#empty: "not in a party", "all your skills are ready", "your HP and MP
// show once you're in game"…): with settings → hide empty notes, the note's text never
// shows (panel.css). The widget itself goes only when that note is all it has to show (no
// empty box left on the screen): what else it has showing is anything drawn (an icon, a
// canvas, a shape) or text, outside the note. Told to the overlay, which hides it then.
if (WIDGET) {
  const note = document.getElementById("empty");
  if (note) {
    let sent = null;
    let timer = null;
    const shows = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
    // The note's up, as the widget has it (whether hidden by the setting or not).
    const noteUp = () => !note.hidden && !!note.textContent.trim() && (!note.parentElement || shows(note.parentElement));
    const DRAWN = new Set(["IMG", "CANVAS", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "image"]);
    const somethingElse = () => {
      for (const e of document.body.querySelectorAll("*")) {
        if (e === note || note.contains(e) || e.tagName === "SCRIPT" || e.firstElementChild) continue;
        const drawn = DRAWN.has(e.tagName) || !!e.textContent.trim();
        if (!drawn || !shows(e)) continue;
        const r = e.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return true;
      }
      return false;
    };
    const tell = () => {
      timer = null;
      const empty = noteUp() && !somethingElse();
      if (empty === sent) return;
      sent = empty;
      window.parent.postMessage({ type: "gc-empty", widget: document.body.dataset.panel || "meter", empty }, "*");
    };
    // At most every quarter second (a widget redraws often).
    const soon = () => {
      if (!timer) timer = setTimeout(tell, 250);
    };
    new MutationObserver(soon).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "class", "style", "d"] });
    window.addEventListener("load", soon);
    soon();
  }
}

// A widget's settings panel beside it on the overlay (#bs: action bars, timer pins, party
// frames): as tall as what it shows, up to the most the overlay gives it.
if (WIDGET && document.getElementById("bs")) {
  const box = document.getElementById("bs");
  let sent = 0;
  const tell = () => {
    let bottom = 0;
    for (const k of box.children) {
      if (!k.getClientRects().length) continue;
      bottom = Math.max(bottom, k.getBoundingClientRect().bottom + box.scrollTop + parseFloat(getComputedStyle(k).marginBottom || 0));
    }
    const h = Math.ceil(bottom + parseFloat(getComputedStyle(box).paddingBottom || 0) + 2);
    if (Math.abs(h - sent) < 2) return;
    sent = h;
    window.parent.postMessage({ type: "gc-panel-height", height: h }, "*");
  };
  new ResizeObserver(tell).observe(box);
  new MutationObserver(() => requestAnimationFrame(tell)).observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden", "open"] });
  window.addEventListener("load", tell);
  tell();
}
