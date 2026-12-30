// The market pins widget (marketpins.rs): the items you pin in the market window (📌), each
// with A2-Tracker's asks on the world shown as of your last click on ↻, and how they moved
// since the click before; the Kina chests' best deal as of that click, if you want it; your
// price alerts on them.
//
// ↻ is the only thing that asks A2-Tracker anything: never as the page loads (it loads with
// the overlay, hidden), never on a timer, never while held back (a wait, a refusal). The
// app answers a click from its memory, asking nothing, while its answer for the same ask
// (the same world, pins and figures chosen) is under 5 minutes old. What was read is the
// app's (in memory only); this page only draws it. A refresh that brings new figures
// checks the alerts: a row whose alert is met flashes a few seconds (opacity only), then
// keeps a mark until the next refresh, and a sound plays once if you want one; a pin past
// the rows shown that meets its alert is named on the "+n more" line, which flashes the
// same. Nothing repeats on a timer: the 5-second tick only rewrites "3m ago" texts (and
// lets a click's note go once it's out of date), and only while the widget shows.
//
// Clicks go through the widget to the game everywhere but on ↻: the page tells the
// overlay where it is (gc-hot). Text from A2-Tracker is set as text, never as markup.

const TICK_MS = 5000;
// How long a met alert's row flashes.
const FLASH_MS = 4000;
// How long a click that asked nothing says so.
const SAID_MS = 60_000;
const HEAD_TIP =
  "A2-Tracker's asks, 5 minutes behind, asks not sales (a2-tracker.com). ↻ asks it for your pins (one request; two with the World Market ask and the Kina row both on, when the board doesn't carry the chests). It asks nothing while its answer for the same pins and figures is under 5 minutes old, and shows that read; a pin added or taken off, or another figure chosen, asks again.";
// The figures a row can show, in the order they're shown: the first one on is the row's
// main figure (its change is shown), the others go on the line under it.
const FIGURES = [
  ["server", "server", "The lowest ask on the world shown"],
  ["world", "WM", "The World Market's own lowest ask"],
  ["median", "median", "The median ask over the World Market pool's worlds"],
  ["cheapest", "pool low", "The cheapest ask in the World Market pool"],
];

let view = null;
// What the last click came to, when it asked nothing or failed, as data (its words are made
// as it's drawn, so its ages and time left are as they are then): { kind: "kept", at,
// fetched_ms } or { kind: "error", at, error }. Gone at the next click, when the pins, the
// alerts, the look, the world or prices change, and by itself once out of date.
let said = null;
let clicking = false;
// The last refresh whose alerts were checked (its number): none until the first view.
let handled = null;
// Rows flashing, and until when.
const flashUntil = new Map();
let flashTimer = null;
// Each row's element, by item, kept while its item shows: a row drawn again changes in
// place, so a flash goes on through a redraw.
const rows = new Map();

// Prices are on, but another source than A2-Tracker is picked for them: this widget reads
// A2-Tracker's alone, so it asks nobody and shows the pins by name. (An app that doesn't tell the
// switch apart: `enabled` is the switch.)
const elsewhere = () => !!view && !view.enabled && view.switch_on === true;

const lookOf = () => (view && view.look) || { server: true, arrow: true, percent: true, flash: true, rows: 10 };

// ---------------------------------------------------------------- icons

// Each item's icon, asked of the app once and only while the widget shows (the page loads
// hidden): its first letter until it comes, or when there's none.
const iconUrls = new Map();
function icon(item, name, grade) {
  const g = grade ? ` grade-${String(grade).toLowerCase()}` : "";
  if (!iconUrls.has(item) && !document.hidden) {
    iconUrls.set(item, null);
    invoke("market_icon", { item })
      .then((url) => {
        if (!url) return;
        iconUrls.set(item, url);
        const li = rows.get(item);
        if (li) delete li.dataset.key;
        draw();
      })
      .catch(() => {});
  }
  const url = iconUrls.get(item);
  if (!url) return el("span", "icon blank" + g, name ? name[0] : "?");
  const img = el("img", "icon" + g);
  img.src = url;
  img.alt = "";
  return img;
}

// ---------------------------------------------------------------- figures

// A figure as the row shows it: short ("12.5k", "1.23M"), "no data" for none (never 0).
const figText = (n) => (isAmount(n) ? shortKina(n) : "no data");

// An item's figures in a refresh, if it has them.
const figuresOf = (reading, item) => (reading ? reading.items.find((f) => f.item === item) || null : null);

// How a figure moved from the refresh before to the last: up, down or level, by how much
// and by what part. None when either has no figure, or the one before was another world's.
function change(key, item) {
  const L = view && view.last;
  const B = view && view.before;
  if (!L || !B || L.world !== B.world) return null;
  const a = figuresOf(L, item);
  const b = figuresOf(B, item);
  const x = a ? a[key] : null;
  const y = b ? b[key] : null;
  if (!isAmount(x) || !isAmount(y)) return null;
  const d = x - y;
  return { d, pct: y > 0 ? (d / y) * 100 : null, dir: d > 0 ? "up" : d < 0 ? "down" : "level" };
}

function changeText(c, look) {
  const parts = [];
  if (look.arrow) parts.push(c.dir === "up" ? "▲" : c.dir === "down" ? "▼" : "▬");
  if (look.amount) parts.push(c.d === 0 ? "0" : `${c.d > 0 ? "+" : "−"}${shortKina(Math.abs(c.d))}`);
  if (look.percent && c.pct != null) parts.push(pctText(c.pct));
  return parts.join(" ");
}

// Whether a refresh's figures meet an item's alert: its ask on the world the refresh read
// (the "server" figure: the market window's world, the one picked there or else yours)
// current (seen within the stale time, as of when the refresh landed), at or below or at
// or above (marketdata.js priceAlertMet: the Market page's Favourites checks its list
// by the same rule).
function alertMet(a, reading) {
  if (!a || !reading) return false;
  const f = figuresOf(reading, a.item);
  return !!f && priceAlertMet(a, f.server, f.observed_ms, reading.landed_ms, reading.stale_after_s);
}
const alertFor = (item) => (view && Array.isArray(view.alerts) ? view.alerts.find((a) => a.item === item) || null : null);
const alertText = priceAlertText;

// ---------------------------------------------------------------- holds

// What holds every ask back now (A2-Tracker's wait, its refusal), with the time left.
function holdNow() {
  const h = view && view.held;
  if (!h) return null;
  const left = isAmount(h.wait_s) ? h.wait_s - (Date.now() - view.now_ms) / 1000 : null;
  if (left != null && left <= 0) return null;
  return { kind: h.kind, left, ref: refOf(h), step: h.step, message: h.message || "" };
}
const refOf = (e) => e.ref || e.reference || null;
// Refused again (`step`: which in a row, when the app says), the wait is longer each time.
const refusedText = (h) => `A2-Tracker refused the app's asks${Number(h.step) >= 2 ? " again" : ""}${h.ref ? ` (ref ${h.ref})` : ""}`;

function holdText(h) {
  const left = h.left != null ? spanText(h.left) : null;
  if (h.kind === "refused") return `${refusedText(h)}${left ? `: ↻ asks nothing for ${left}${Number(h.step) >= 2 ? ", longer each time up to 10 min" : ""}` : ""}`;
  if (h.kind === "wait") return `A2-Tracker asked the app to wait${left ? `: ↻ asks nothing for ${left}` : ""}`;
  return h.message;
}

// Why an old read stands in, said once no hold is (a refusal's wait is over by then).
const warningSaid = (w) => (w.kind === "refused" ? refusedText({ ref: refOf(w), step: w.step }) : w.message);

// A click's error, in the widget's words, `ms` after it came; none once a wait or a refusal
// it told of is over.
function errorSaid(e, ms) {
  const kind = e && typeof e === "object" ? e.kind : null;
  const message = e && typeof e === "object" ? e.message || "" : String(e);
  if (kind === "wait" || kind === "refused") {
    const left = isAmount(e.wait_s) ? e.wait_s - ms / 1000 : null;
    if (left == null || left <= 0) return null;
    return { text: holdText({ kind, left, ref: refOf(e), step: e.step, message }), cls: "warn" };
  }
  if (kind === "off" && elsewhere()) return null;
  if (kind === "off") return { text: "market prices are off (settings → general)", cls: "" };
  return { text: message || "couldn't be read", cls: kind === "busy" || kind === "hidden" || kind === "no_pins" ? "" : "bad" };
}

// What the last click came to, as it reads now, if it's still to be said.
function saidNow(now) {
  if (!said) return null;
  if (said.kind === "error") return errorSaid(said.error, now - said.at);
  if (now - said.at > SAID_MS) return null;
  return { text: `asked nothing: A2-Tracker was asked for these ${agoText(said.fetched_ms, now)}, and its answer is kept 5 minutes`, cls: "" };
}

// ---------------------------------------------------------------- drawing

function pinName(p) {
  const f = figuresOf(view.last, p.item) || figuresOf(view.before, p.item);
  return p.name || (f && f.name) || `item ${p.item}`;
}

// A row, as what it shows: its key tells whether it must be drawn again.
function rowSpec(p, now) {
  const look = lookOf();
  const L = view.last;
  const name = pinName(p);
  const spec = { item: p.item, name, grade: p.grade_class || null, fig: "", figTitle: "", chg: null, sub: [], cls: "mp-row" };
  if (!view.enabled) return spec;
  const asked = L && L.asked.includes(p.item);
  const f = asked ? figuresOf(L, p.item) : null;
  const on = FIGURES.filter(([k]) => look[k]);
  const shown = on.length ? on : [FIGURES[0]];
  const [mainKey, mainLabel, mainTip] = shown[0];
  const value = (key) => (key === "world" && L && L.route !== "board" ? undefined : f ? f[key] : null);
  if (!L || !asked) {
    spec.fig = "not read";
    spec.cls += " none";
  } else {
    const v = value(mainKey);
    spec.fig = v === undefined ? "not read" : figText(v);
    spec.figTitle = `${mainTip}${isAmount(v) ? `: ${kinaText(v)}` : ""}`;
    if (!isAmount(v)) spec.cls += " none";
    const c = change(mainKey, p.item);
    if (c && (look.arrow || look.amount || look.percent)) spec.chg = { cls: c.dir, text: changeText(c, look), title: `${mainLabel}: ${signedKinaText(c.d)}${c.pct != null ? ` (${pctText(c.pct)})` : ""} since the refresh before` };
    for (const [key, label] of shown.slice(1)) {
      const x = value(key);
      spec.sub.push({ text: `${label} ${x === undefined ? "not read" : figText(x)}`, cls: "" });
    }
    if (f && isAmount(f.server) && f.observed_ms != null) spec.sub.push({ text: `seen ${agoText(f.observed_ms, now)}`, cls: "" });
    if (f && isStale(f.server, f.observed_ms, now, L.stale_after_s)) {
      spec.sub.push({ text: "stale", cls: "stale" });
      spec.cls += " stale";
    }
  }
  const a = alertFor(p.item);
  if (a) {
    const met = alertMet(a, L);
    // An alert is checked against the "server" ask: the row's own figure is marked only
    // when it's that one; else the ask that met it is said beside the alert.
    const mf = met ? figuresOf(L, p.item) : null;
    const which = met && mainKey !== "server" ? `: server ${figText(mf.server)}` : "";
    // (Met: first on the line, which is cut at its end.)
    spec.sub[met ? "unshift" : "push"]({ text: `alert ${alertText(a)}${which}`, cls: met ? "met" : "" });
    if (met) spec.cls += mainKey === "server" ? " met met-fig" : " met";
  }
  if ((flashUntil.get(p.item) || 0) > now) spec.cls += " flash";
  return spec;
}

function fillRow(li, s) {
  const line = el("div", "mp-line");
  line.append(icon(s.item, s.name, s.grade));
  const n = el("span", "mp-name" + (s.grade ? ` grade-${s.grade.toLowerCase()}` : ""), s.name);
  n.title = s.name;
  line.append(n);
  if (s.fig) {
    const fig = el("span", "mp-fig", s.fig);
    if (s.figTitle) fig.title = s.figTitle;
    line.append(fig);
  }
  if (s.chg) {
    const c = el("span", `mp-chg ${s.chg.cls}`, s.chg.text);
    c.title = s.chg.title;
    line.append(c);
  }
  const parts = [line];
  if (s.sub.length) {
    const sub = el("div", "note mp-sub");
    s.sub.forEach((x, i) => {
      if (i) sub.append(" · ");
      const said = x.cls ? el("span", x.cls, x.text) : x.text;
      if (x.cls === "met") said.prepend(sign("flag"));
      sub.append(said);
    });
    parts.push(sub);
  }
  li.replaceChildren(...parts);
}

// A box's content put in place only when it says something else (the tick redraws often;
// an icon isn't made again for nothing).
function setKids(box, parts) {
  const key = JSON.stringify(parts.map((n) => [n.className, n.textContent, n.title, n.src || ""]));
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(...parts);
}

// The Kina chests' row: the cheapest per million Kina as of the last refresh.
function drawKina(now) {
  const box = $("mp-kina");
  const look = lookOf();
  const L = view && view.last;
  if (!view || !view.enabled || !look.kina) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const label = el("span", "mp-klabel", "Kina");
  label.title = "The Kina chests: which is the cheapest per 1,000,000 Kina, as of the last refresh (each chest's lowest ask on the world shown, in its own currency)";
  if (!L || (!L.chests && !L.chests_error)) return setKids(box, [label, el("span", "note", "not read yet")]);
  if (L.chests_error) return setKids(box, [label, el("span", "note bad", L.chests_error.message || "couldn't be read")]);
  const k = kinaPricing(L.chests, view.chests, L.landed_ms, L.stale_after_s);
  const best = k.chests.filter((c) => c.cheapest);
  if (!best.length) return setKids(box, [label, el("span", "note", k.mixed ? "the chests' asks aren't in one currency" : "no current ask to compare")]);
  const c = best[0];
  const name = c.name || `${kinaText(c.kinah)} Kina chest`;
  const what = el("span", "mp-kbest", name);
  what.title = `${name}: lowest ask ${kinaText(c.ask)}${c.currency ? ` ${c.currency}` : ""}, holds ${kinaText(c.kinah)} Kina${best.length > 1 ? ` (as cheap: ${best.slice(1).map((x) => x.name || x.item).join(", ")})` : ""}`;
  const fig = el("span", "mp-fig", hundredthsText(c.perMillionX100));
  fig.title = "What 1,000,000 Kina costs in it";
  const parts = [label, icon(c.item, name, c.grade), what, fig, el("span", "note mp-kunit", `${c.currency ? `${c.currency} ` : ""}per 1M`)];
  // The best deal's figure against the refresh before's best.
  const B = view.before;
  if (B && B.chests && B.world === L.world) {
    const kb = kinaPricing(B.chests, view.chests, B.landed_ms, B.stale_after_s);
    const was = kb.chests.find((x) => x.cheapest);
    if (was && was.perMillionX100 != null && c.perMillionX100 != null && was.currency === c.currency) {
      const d = c.perMillionX100 - was.perMillionX100;
      const pct = was.perMillionX100 > 0 ? (d / was.perMillionX100) * 100 : null;
      const look2 = lookOf();
      const bits = [];
      if (look2.arrow) bits.push(d > 0 ? "▲" : d < 0 ? "▼" : "▬");
      if (look2.amount) bits.push(d === 0 ? "0" : `${d > 0 ? "+" : "−"}${hundredthsText(Math.abs(d))}`);
      if (look2.percent && pct != null) bits.push(pctText(pct));
      if (bits.length) {
        const chg = el("span", `mp-chg ${d > 0 ? "up" : d < 0 ? "down" : "level"}`, bits.join(" "));
        chg.title = `The best deal per 1M: ${hundredthsText(was.perMillionX100)} at the refresh before${was.item !== c.item ? ` (${was.name || was.item})` : ""}`;
        parts.push(chg);
      }
    }
  }
  setKids(box, parts);
}

function note(text, cls) {
  const n = $("mp-note");
  n.hidden = !text;
  n.className = "note mp-note" + (cls ? ` ${cls}` : "");
  setText(n, text || "");
}

function draw() {
  if (!view) return;
  const now = Date.now();
  const look = lookOf();
  const L = view.last;
  const hold = view.enabled ? holdNow() : null;
  // The heading: the world, how old the figures are, ↻.
  setText($("mp-world"), view.enabled ? (L ? L.world_name || `world ${L.world}` : view.world_name || (view.world != null ? `world ${view.world}` : "world not known")) : "market pins");
  setText($("mp-ago"), !view.enabled ? "" : clicking || view.asking ? "asking A2-Tracker…" : L ? `read ${agoText(L.fetched_ms, now)}` : "not read yet");
  $("mp-head").title = HEAD_TIP;
  const b = $("mp-refresh");
  b.hidden = !view.enabled;
  b.title = hold ? holdText(hold) : HEAD_TIP;
  b.classList.toggle("held", !!hold);
  b.classList.toggle("asking", clicking || view.asking);
  b.setAttribute("aria-disabled", String(!!hold || clicking));
  // What's to say: prices off, a hold, the last click, an old read standing in.
  const clicked = saidNow(now);
  if (!view.enabled) note(elsewhere() ? `this widget shows A2-Tracker's asks, and the market page's prices are set to come from ${view.price_source_name || "elsewhere"}: the pins by name only` : "market prices are off (settings → general): the pins by name only", "");
  else if (!view.pins.length && !look.kina) note("nothing pinned yet: pin an item on the market page", "");
  else if (hold) note(holdText(hold), "warn");
  else if (clicked) note(clicked.text, clicked.cls);
  else if (L && L.warning) note(`asks as read ${agoText(L.fetched_ms, now)}: ${warningSaid(L.warning)}`, "warn");
  else note("", "");
  // The rows.
  const shown = view.pins.slice(0, Math.max(1, look.rows || 10));
  const kids = shown.map((p) => {
    const s = rowSpec(p, now);
    let li = rows.get(p.item);
    if (!li) {
      li = el("li", "mp-row");
      li.dataset.item = String(p.item);
      rows.set(p.item, li);
    }
    const key = JSON.stringify([s.name, s.grade, s.fig, s.figTitle, s.chg, s.sub, iconUrls.get(p.item) ? 1 : 0]);
    if (li.dataset.key !== key) {
      fillRow(li, s);
      li.dataset.key = key;
    }
    if (li.className !== s.cls) li.className = s.cls;
    return li;
  });
  for (const item of [...rows.keys()]) if (!shown.some((p) => p.item === item)) rows.delete(item);
  const list = $("mp-list");
  if (kids.length !== list.children.length || kids.some((k, i) => list.children[i] !== k)) list.replaceChildren(...kids);
  // The pins past the rows shown: how many, and any whose alert the last refresh met (named,
  // marked and flashed as a row would be: the sound always has something to see with it).
  const more = view.pins.length - shown.length;
  const hiddenMet = view.enabled ? view.pins.slice(shown.length).filter((p) => alertMet(alertFor(p.item), L)) : [];
  const moreBox = $("mp-more");
  moreBox.hidden = more <= 0;
  const moreText = more > 0 ? `+${more} more pinned (rows shown: the widget's settings)` : "";
  const metText = more > 0 && hiddenMet.length ? `alert met: ${hiddenMet.map(pinName).join(", ")}` : "";
  if (moreBox.dataset.key !== moreText + metText) {
    moreBox.dataset.key = moreText + metText;
    moreBox.replaceChildren(moreText, ...(metText ? [" · ", sign("flag"), metText] : []));
  }
  const moreCls = "note mp-more" + (hiddenMet.length ? " met" : "") + (hiddenMet.some((p) => (flashUntil.get(p.item) || 0) > now) ? " flash" : "");
  if (moreBox.className !== moreCls) moreBox.className = moreCls;
  drawKina(now);
  // How far apart the two refreshes compared are.
  const B = view.before;
  const apart = L && B ? L.fetched_ms - B.fetched_ms : 0;
  const since = view.enabled && L && B ? (B.world === L.world ? `changes: since the refresh ${apart < 60_000 ? "under a minute" : agoText(0, apart, true)} before` : "the refresh before was another world's: no change shown") : "";
  $("mp-since").hidden = !since || !(look.arrow || look.amount || look.percent);
  setText($("mp-since"), since);
  tellHot();
}

// ---------------------------------------------------------------- a refresh landing

// A refresh with new figures: each pin whose alert they meet flashes (if wanted), and one
// sound plays for them all (if wanted). Only once for each refresh.
function landed() {
  const L = view.last;
  const look = lookOf();
  const met = view.pins.filter((p) => alertMet(alertFor(p.item), L)).map((p) => p.item);
  if (!met.length) return;
  if (look.flash) {
    const until = Date.now() + FLASH_MS;
    for (const item of met) flashUntil.set(item, until);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashTimer = null;
      flashUntil.clear();
      draw();
    }, FLASH_MS + 50);
  }
  const sound = priceAlertSound(look);
  if (sound) window.parent.postMessage({ type: "gc-sound", choice: sound, chime: "price" }, "*");
}

function take(v) {
  if (!v) return;
  view = v;
  const seq = view.last ? view.last.seq : 0;
  // The first view only notes where things stand: what was read before the page loaded
  // flashes nothing.
  if (handled == null) handled = seq;
  else if (seq > handled) {
    handled = seq;
    landed();
  }
  draw();
}

async function load() {
  try {
    take(await invoke("market_pins_view"));
  } catch {
    // Next time, then.
  }
}

// ↻: one ask (the app answers from memory while its answer for the same ask is under 5
// minutes old), never during a hold.
async function refresh() {
  if (!view || !view.enabled || clicking) return;
  if (holdNow()) return draw();
  const before = view.last ? view.last.seq : 0;
  clicking = true;
  said = null;
  draw();
  let got = null;
  try {
    got = await invoke("market_pins_refresh");
    // The same figures, or served from the app's memory: nothing was asked (whoever asked
    // for it before, the widget or the market window).
    const L = got && got.last;
    if (L && (L.cached || L.seq === before)) said = { kind: "kept", at: Date.now(), fetched_ms: L.fetched_ms };
  } catch (e) {
    said = { kind: "error", at: Date.now(), error: e };
    got = await invoke("market_pins_view").catch(() => null);
  } finally {
    clicking = false;
  }
  if (got) take(got);
  else draw();
}

$("mp-refresh").addEventListener("click", refresh);

// Where ↻ is, for the overlay to take the mouse there and nowhere else on the widget (a
// little past its edges, to be easy to hit).
let hotSent = "";
function tellHot() {
  const b = $("mp-refresh");
  let rect = null;
  if (!b.hidden && b.getClientRects().length) {
    const r = b.getBoundingClientRect();
    rect = { x: Math.floor(r.left) - 3, y: Math.floor(r.top) - 3, width: Math.ceil(r.width) + 6, height: Math.ceil(r.height) + 6 };
  }
  const key = JSON.stringify(rect);
  if (key === hotSent) return;
  hotSent = key;
  window.parent.postMessage({ type: "gc-hot", widget: "market-pins", rect }, "*");
}
new ResizeObserver(tellHot).observe($("panel"));

// Only the "3m ago" texts, a hold's time left and a click's note change by themselves:
// rewritten every few seconds while the widget shows, never asking anything.
onTick(TICK_MS, () => {
  if (!document.hidden) draw();
});
// Shown again: its icons (none were asked for while hidden), and its ages as they are now.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  for (const li of rows.values()) delete li.dataset.key;
  draw();
});
// A pin, an alert, its look, the world, prices on or off: the view again (asks nothing), and
// what the last click came to no longer said (it was about what was asked then).
tauri.event.listen("market-pins", () => {
  said = null;
  load();
});
load();
