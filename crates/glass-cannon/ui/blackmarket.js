// The black market (a page of the launcher, and the small window at the merchant): what the Black Cloud Merchant offers each character this hour
// (each page as the game last sent it), what each offer is (with its icon), and in one tag
// how it stands with you: a pet, skin, outfit or wings you don't have yet, one you have,
// something seldom on offer. How far along each pet is, a Theostone's effect, and how often
// you've seen it on offer. Item and character names are set with
// textContent, never innerHTML.

const POLL_MS = 3000;
// Seen this many times or fewer (all your characters' pages): rare, as far as you know.
const RARE_SEEN = 2;
// A page needs this many looks before "rare" means anything.
const RARE_AFTER_LOOKS = 10;
// The merchant's pages, by the names the app gives them (blackmarket.rs).
const SHELVES = ["special", "pets", "skins"];
// More characters than this are a list to pick from: a tab each would take the small window.
const MOST_TABS = 6;
// A page of the launcher (inshell.js), or the small window that comes up at the merchant.
const inLauncher = document.documentElement.classList.contains("in-shell");

let data = null;
let character = null;
let show = "all";
let lastKey = "";
let lastLeft = "";

function stored(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered, then.
  }
}
let hideMaxed = false;
// The page and the small window share what's chosen: it's read again with every poll.
function readChoices() {
  show = stored("black-market-show") || show;
  const hide = stored("black-market-hide-maxed");
  if (hide !== null) hideMaxed = hide === "1";
}
readChoices();
// Who was picked, for when the launcher lets the page go meanwhile or it moves to another
// window (carry.js). The merchant's small window opens on whoever plays.
const CHARACTER_KEY = "black-market-character";
try {
  if (inLauncher) character = sessionStorage.getItem(CHARACTER_KEY);
} catch {
  // Nobody picked, then.
}

const label = (name) => name || "Unnamed";
const kinah = (n) => Math.round(n).toLocaleString("en-US");
const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);

// "23m", "1h 5m".
function until(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

// Words with all of it, or more, in the title.
function said(className, text, title) {
  const s = el("span", className, text);
  if (title) s.title = title;
  return s;
}

// The whole name, with what a Theostone does.
const whole = (o) => [o.name, o.effect].filter(Boolean).join(": ");

// Each offer's icon (a pet's portrait, a skin's or Theostone's icon), loaded once each;
// a letter for its kind until it comes, or when the data has none.
const offerIcons = new Map();
function itemIcon(o) {
  if (!offerIcons.has(o.item)) {
    offerIcons.set(o.item, null);
    invoke("shop_icon", { item: o.item })
      .then((url) => {
        offerIcons.set(o.item, url);
        // (In its letter's place, and nothing else drawn again: a page of them comes at once.)
        if (url) for (const was of document.querySelectorAll(`[data-item="${o.item}"]`)) was.replaceWith(itemIcon(o));
      })
      .catch(() => {});
  }
  const url = offerIcons.get(o.item);
  // Framed in its grade's colour, as the game colours them.
  const grade = o.grade ? ` grade-${o.grade.toLowerCase()}` : "";
  const icon = url ? el("img", `bm-art${grade}`) : el("span", `gk-face blank bm-art${grade}`, o.kind ? capital(o.kind)[0] : "?");
  if (url) {
    icon.src = url;
    icon.alt = "";
  }
  icon.dataset.item = String(o.item);
  // (Its grade: "Rare" alone is also what the tag says of what's seldom offered.)
  const about = [o.grade && `${capital(o.grade)} grade`, o.effect].filter(Boolean).join(". ");
  if (about) icon.title = about;
  return icon;
}

// A pet at its highest level: nothing more to get from it.
const maxed = (o) => o.pet != null && o.pet_level > 0 && o.pet_next == null;
// Nothing to get: a maxed pet, or a skin, outfit or wings one of your characters has.
const done = (o) => maxed(o) || o.owned === true;
const rare = (o, looks) => looks >= RARE_AFTER_LOOKS && o.seen <= RARE_SEEN;

// Worth a look: a pet, skin or wings you don't have, or something you've rarely seen offered.
function worth(o, looks) {
  return (o.pet != null && o.pet_level === 0) || o.owned === false || rare(o, looks);
}

const seenTitle = (o, page) => `On offer in ${o.seen} of the ${page.looks} hourly ${page.name} pages you've opened (all characters), first ${dayAndTime(o.first_ms)}`;

// How it stands with you, in one tag: the first of these that holds. What's still to get
// stands out, unless the offer is an old hour's.
function stateTag(o, page) {
  const tag = (text, more, title) => said(`gk-tag${more && !page.stale ? ` ${more}` : ""}`, text, title);
  if (o.sold_out) return tag("Bought", "", "Bought already (as the game last sent this page)");
  if (maxed(o)) return tag("Highest level", "", "At its highest level on one of your characters (as the game last sent your pets)");
  if (o.owned) return tag("Have", "", `${o.detail === "Set" ? "Your characters have every piece of it" : "One of your characters has it"} (as the game last sent your collection)`);
  if (o.pet != null && o.pet_level === 0) return tag("Not yet", "fill", "None of your characters has it yet (as the game last sent your pets)");
  if (o.owned === false) return tag("Missing", "fill", "None of your characters has it yet (as the game last sent your collection)");
  if (rare(o, page.looks)) return tag("Rare", "gold", `Seldom on offer. ${seenTitle(o, page)}`);
  return null;
}

// A pet's souls toward its next level (a bar, "25/75"), or the last one it's at.
function petSouls(o) {
  const have = o.pet_level > 0;
  const progress = el("span", "bm-souls");
  if (maxed(o)) {
    progress.textContent = `Level ${o.pet_level}`;
    progress.title = "At its highest level on one of your characters (as the game last sent your pets)";
    return progress;
  }
  const souls = o.pet_souls || 0;
  const next = o.pet_next || 0;
  const bar = el("span", "gk-meter");
  const fill = el("i");
  fill.style.setProperty("--at", String(next ? Math.min(100, (souls / next) * 100) : 0));
  bar.append(fill);
  progress.append(bar, el("span", "gk-n", `${souls}/${next}`));
  progress.title = have
    ? `Level ${o.pet_level}: ${souls} of the ${next} souls the next level takes (your characters' highest, as the game last sent your pets)`
    : `None of your characters has it yet: ${souls} of the ${next} souls it takes to summon (as the game last sent your pets)`;
  return progress;
}

function offerRow(o, page) {
  const li = el("li", `gk-r bm-row${o.sold_out || done(o) || page.stale ? " gk-low" : ""}`);
  // (What a Theostone does, wherever the pointer is on it.)
  if (o.effect) li.title = whole(o);
  li.append(itemIcon(o));
  const text = el("div", "bm-text");
  // (Its kind stands under the name: a Theostone's isn't said twice.)
  const name = o.name ? o.name.replace(/^Theostone: (?=.)/, "") : "Unnamed";
  text.append(said("gk-cut who bm-title", name, o.name ? whole(o) : `Item ${o.item}: not in the item data`));
  const lines = el("div", "bm-lines");
  const what = el("div", "bm-line");
  const tag = stateTag(o, page);
  if (tag) what.append(tag);
  const level = o.pet != null && o.pet_level > 0 && !maxed(o) ? `level ${o.pet_level}` : null;
  const kind = [o.name ? o.kind && capital(o.kind) : `Item ${o.item}`, o.detail, level].filter(Boolean).join(", ");
  const many = o.count > 1 ? `×${o.count}` : "";
  if (kind || many) what.append(said("", [kind, many].filter(Boolean).join(" "), many ? `${o.count} of them for this price` : ""));
  const how = el("div", "bm-line");
  if (o.pet != null) how.append(petSouls(o));
  const seen = said("bm-seen", o.seen <= 1 ? "First time seen" : `Seen ${o.seen}×`, seenTitle(o, page));
  // (Left out in the small window: it's in the title.)
  if (o.seen > 1) seen.append(el("span", "bm-looks", ` in ${page.looks} looks`));
  how.append(seen);
  lines.append(what, how);
  text.append(lines);
  // A Theostone: what it does. In sight where there's the room, always in the name's title.
  if (o.effect) text.append(said("bm-effect", o.effect));
  li.append(text);
  const cost = el("div", "gk-num bm-sum");
  cost.append(said("main", kinah(o.discounted_price), "Kinah"));
  if (o.percent_off) {
    const before = `${kinah(o.price)} before the discount`;
    cost.append(said("gk-ok", `−${o.percent_off}%`, before), said("bm-was", `was ${kinah(o.price)}`, before));
  }
  li.append(cost);
  return li;
}

// One of the merchant's pages; null when there's nothing of it to show.
function shelf(page) {
  const shown = page.offers.filter((o) => show === "all" || worth(o, page.looks));
  const offers = hideMaxed ? shown.filter((o) => !done(o)) : shown;
  const hidden = shown.length - offers.length;
  if (!offers.length && !hidden && show !== "all") return null;
  const box = el("section", "gk-panel bm-shelf");
  const head = el("header", "gk-rhead bm-shead");
  head.append(el("h2", "gk-label", page.name));
  if (!page.stale) head.append(el("span", "gk-note", `Opened ${timeOfDay(page.seen_ms)}`));
  box.append(head);
  if (page.stale) {
    const old = el("p", "gk-said warn");
    old.append(said("gk-state warn", `From ${dayAndTime(page.seen_ms)}. Open it again.`, "Its offers have changed since: these are an old hour's"));
    box.append(old);
  }
  const ol = el("ol", "gk-rows");
  ol.append(...offers.map((o) => offerRow(o, page)));
  if (offers.length) box.append(ol);
  else if (!hidden) box.append(el("p", "gk-note bm-none", "Nothing on this page"));
  if (hidden) box.append(el("p", "gk-note bm-none", `${hidden} hidden: you have ${hidden === 1 ? "it" : "them"}`));
  return box;
}

// The pages this character hasn't opened yet, and how they come to be here.
function unopened(c) {
  const names = SHELVES.filter((n) => !c.pages.some((p) => p.name === n));
  if (!names.length) return null;
  const box = el("section", "gk-panel bm-unopened");
  box.append(
    el("h2", "gk-label", "Not opened yet"),
    el("p", "gk-text", `${capital(names.join(" and "))} ${names.length > 1 ? "show" : "shows"} here once you open ${names.length > 1 ? "them" : "it"} at the Black Cloud Merchant in the shop (H), with the meter open.`),
  );
  return box;
}

// Who they're for. Made once, as long as they're the same characters: a list that's open, or
// a tab being pressed, isn't taken away by what's read meanwhile.
let charactersKey = "";
function drawCharacters(chars) {
  const box = $("characters");
  const many = chars.length > MOST_TABS;
  const key = JSON.stringify([data.you, chars.map((c) => c.name)]);
  const pick = (name) => {
    character = name;
    try {
      if (inLauncher) sessionStorage.setItem(CHARACTER_KEY, name);
    } catch {
      // Not remembered, then.
    }
    draw(true);
  };
  if (key !== charactersKey) {
    charactersKey = key;
    box.setAttribute("role", many ? "group" : "tablist");
    GCKit.keep(box, () => {
      if (!many) {
        box.replaceChildren(
          ...chars.map((c) => {
            const b = el("button");
            b.type = "button";
            b.dataset.key = c.name;
            b.setAttribute("role", "tab");
            b.append(said("gk-cut", label(c.name), c.name === data.you ? `${label(c.name)}: playing now` : label(c.name)));
            b.addEventListener("click", () => pick(c.name));
            return b;
          }),
        );
        return;
      }
      const list = el("select", "gk-select");
      list.dataset.key = "characters";
      list.setAttribute("aria-label", "Character");
      list.append(
        ...chars.map((c) => {
          const one = el("option", "", c.name === data.you ? `${label(c.name)}, playing now` : label(c.name));
          one.value = c.name;
          return one;
        }),
      );
      list.addEventListener("change", () => pick(list.value));
      box.replaceChildren(list);
    });
  }
  if (many) box.children[0].value = character;
  else chars.forEach((c, i) => box.children[i].setAttribute("aria-selected", String(c.name === character)));
  box.hidden = chars.length < 2;
}

function sayEmpty(title, why, button) {
  const box = $("empty");
  box.replaceChildren(el("b", "", title), el("p", "", why));
  if (!button) return;
  const b = el("button", "gk-btn", button.text);
  b.type = "button";
  b.addEventListener("click", button.act);
  box.append(b);
}

function draw(force) {
  if (!data) return;
  // (Before the check below: it counts down with nothing else changed.)
  const left = until(data.next_refresh_ms);
  if (left !== lastLeft) {
    lastLeft = left;
    const figure = el("b", "gk-n", left);
    // (The small window is dragged by it too.)
    figure.dataset.tauriDragRegion = "";
    $("count").replaceChildren(`${inLauncher ? "" : "· "}new offers in `, figure);
  }
  $("count").title = `Every character's offers change on the hour (${timeOfDay(data.next_refresh_ms)})`;
  const key = JSON.stringify([data, character, show, hideMaxed]);
  if (!force && key === lastKey) return;
  lastKey = key;
  const chars = data.characters;
  if (character == null || !chars.some((c) => c.name === character)) {
    const you = chars.find((c) => c.name === data.you);
    character = you ? you.name : chars.length ? chars[0].name : null;
  }
  drawCharacters(chars);
  for (const b of document.querySelectorAll("#show [data-show]")) b.setAttribute("aria-selected", String(b.dataset.show === show));
  $("hide-maxed").setAttribute("aria-pressed", String(hideMaxed));
  const c = chars.find((x) => x.name === character);
  const pages = c ? c.pages : [];
  // (As many as that choice would show.)
  const count = pages.reduce((n, p) => n + p.offers.filter((o) => worth(o, p.looks) && !(hideMaxed && done(o))).length, 0);
  $("worth-count").textContent = c ? String(count) : "";
  const boxes = pages.map(shelf).filter(Boolean);
  const more = boxes.length ? unopened(c) : null;
  $("pages").replaceChildren(...boxes, ...(more ? [more] : []));
  $("pages").hidden = !boxes.length;
  $("empty").hidden = boxes.length > 0;
  if (!c) sayEmpty("No offers yet", "Open the Black Cloud Merchant in the shop (H) with the meter open: its offers show here. They change every hour, and differ per character.");
  else if (show === "worth") sayEmpty("Nothing worth a look", "On the pages you've opened there's nothing you don't have yet, and nothing you've seldom seen on offer.", { text: "Show all", act: showAll });
  else sayEmpty("No pages yet for this character", "Open the Black Cloud Merchant in the shop (H) with the meter open.");
}
// For what was read again by itself: not while something's being pressed (pagekit.js).
const drawRead = () => draw(false);

async function load() {
  try {
    data = await invoke("black_market");
    readChoices();
    GCKit.redraw(drawRead);
  } catch {
    // Next time, then.
  }
}

function choose(what) {
  show = what;
  store("black-market-show", show);
  draw(true);
}
const choices = [...document.querySelectorAll("#show [data-show]")];
for (const b of choices) b.addEventListener("click", () => choose(b.dataset.show));
// (From the empty state's button, which is gone then: the keys go to the choice it picks.)
function showAll() {
  choose("all");
  const all = choices.find((b) => b.dataset.show === "all");
  if (all) all.focus();
}

$("hide-maxed").addEventListener("click", () => {
  hideMaxed = !hideMaxed;
  store("black-market-hide-maxed", hideMaxed ? "1" : "0");
  draw(true);
});

load();
setInterval(() => {
  if (!document.hidden) load();
}, POLL_MS);
// Shown again (a page of the launcher): at once, not at the next poll.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
});
