// The collection page: every skin, outfit and wing in the data, and the Pantheon's pieces, by
// kind and slot: how far along each is, and which your characters have (in colour, with a tick,
// and with the game's count, or a wing's enchant) or are missing (standing back). The game
// sends your collection at login; the app keeps it per character, and they count together.
// Skins you have that the data has no name for are one line with their number.
// Names are set with textContent, never innerHTML.

const POLL_MS = 5000;
// A kind, its name, and what its slots are called (none: it isn't parted).
const KINDS = [
  ["weapon", "Weapons", "Slot"],
  ["armour", "Armour", "Slot"],
  ["accessory", "Accessories", "Slot"],
  ["outfit", "Outfits", ""],
  ["wings", "Wings", "Faction"],
  ["pantheon", "Pantheon", "Kind"],
];

let data = null;
let lastRead = "";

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
let kind = stored("collection-kind") || "weapon";
if (!KINDS.some(([k]) => k === kind)) kind = "weapon";
let slot = stored("collection-slot") || "";
let show = stored("collection-show") || "all";
// What's searched for, should the launcher have let the page go since (for this run of the app).
const SEARCH_KEY = "collection-search";
let query = "";
try {
  $("search").value = sessionStorage.getItem(SEARCH_KEY) || "";
  query = $("search").value.trim().toLowerCase();
} catch {
  // Not remembered, then.
}

// Icons by name, loaded when what they're of scrolls into view.
const iconUrls = new Map();
const pending = new Map();
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    seen.unobserve(e.target);
    loadIcon(e.target.dataset.icon);
  }
});
function loadIcon(name) {
  if (iconUrls.has(name) || pending.has(name)) return;
  pending.set(name, true);
  invoke("collection_icon", { icon: name })
    .then((url) => {
      iconUrls.set(name, url || null);
      if (!url) return;
      for (const ph of document.querySelectorAll(`.icon.blank[data-icon="${CSS.escape(name)}"]`)) ph.replaceWith(picture(url));
    })
    .catch(() => iconUrls.set(name, null))
    .finally(() => pending.delete(name));
}
function picture(url) {
  const img = el("img", "icon");
  img.src = url;
  img.alt = "";
  return img;
}
// Its picture, or its first letter till that's come (or for good, if there's none).
function icon(e) {
  const url = e.icon ? iconUrls.get(e.icon) : null;
  if (url) return picture(url);
  const ph = el("span", "icon blank", (e.name || e.slot || e.kind || "?")[0].toUpperCase());
  if (e.icon && !iconUrls.has(e.icon)) {
    ph.dataset.icon = e.icon;
    seen.observe(ph);
  }
  return ph;
}

// Whether the game has said what you have of a kind.
const known = (k = kind) => !!(k === "wings" ? data.wings_known : k === "pantheon" ? data.decorations_known : data.skins_known);
const of = (k) => data.entries.filter((e) => e.kind === k);
const slotOf = (e) => (e.kind === "wings" ? e.faction : e.slot) || "";
const had = (list) => list.filter((e) => e.owned).length;
const count = (n) => n.toLocaleString("en-US");
const tally = (list) => `${count(had(list))} of ${count(list.length)}`;

// The game writes some names with a part in brackets, a god's or a season: "Destiny
// [Marchutan]", "Submerged Emon [Season 2]". It's drawn without them, and that part said
// beside it.
const inBrackets = (s) => [...s.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
const bare = (s) => s.replace(/\s*\[[^\]]*\]/g, "").trim() || s;

const finds = (name) => !!name && name.toLowerCase().includes(query);
const searched = (e) => !query || [e.name, ...e.also].some(finds);
// (Before the game has said what you have, there's no have and no missing.)
const picked = (e) => !known() || show === "all" || (show === "have") === e.owned;

// Some of the game's are alike in all but their number (21 pairs of the Pantheon's artworks):
// which of them it is, "1 of 2 alike", by the thing itself.
let alike = new Map();
function findAlike(all) {
  const same = new Map();
  for (const e of all) {
    if (!e.name) continue;
    const key = [e.slot, e.name, e.grade, e.faction, e.detail].join("|");
    same.set(key, [...(same.get(key) || []), e]);
  }
  alike = new Map();
  for (const list of same.values()) if (list.length > 1) list.forEach((e, i) => alike.set(e, [i + 1, list.length]));
}

// All there is to say of it, for its title.
function whole(e) {
  const lines = [e.name ? [bare(e.name), ...inBrackets(e.name)].join(", ") : `Unnamed, number ${e.id}`];
  lines.push([e.slot, e.faction === "All" ? "" : e.faction, e.grade].filter(Boolean).join(", "));
  if (e.detail) lines.push(e.detail.replace(/\s*\[([^\]]*)\]/g, " ($1)").split(" · ").join(", "));
  if (e.also.length) lines.push(`Looks like ${e.also.join(", ")}`);
  if (alike.has(e)) lines.push(`The game has ${alike.get(e)[1]} of these, alike but for their number. This one is ${e.id}`);
  if (known()) lines.push(!e.owned ? missing(e) : have(e));
  return lines.filter(Boolean).join("\n");
}
// An outfit is missing till you have every piece of it ([have, of how many; 0: not known]).
const some = (e) => !e.owned && e.pieces?.[0];
function missing(e) {
  if (!some(e)) return "Missing: none of your characters has it yet";
  const [n, all] = e.pieces;
  return all ? `Missing: your characters have ${n} of its ${all} pieces` : `Your characters have ${n} of its pieces, and the data doesn't say how many there are`;
}
function have(e) {
  if (e.kind === "wings") return `Have: one of your characters has it${e.count ? `, enchanted to +${e.count} at most` : ""}`;
  if (e.kind === "pantheon") return e.count ? `Have: in your Pantheon, slot ${e.count}` : "Have: one of your characters has it, not placed in the Pantheon";
  // (Its pieces count whoever has them.)
  if (e.kind === "outfit") return "Have: your characters have every piece of it";
  return `Have: one of your characters has it${e.count > 1 ? `, ×${e.count} by the game's count` : ""}`;
}

// The line under its name: what sets it apart from the others here. `flat`: no slot's name
// stands over it, so it's said here.
function under(e, flat) {
  const line = el("small");
  const parts = flat && slotOf(e) ? [slotOf(e)] : [];
  // (Found by what looks like it: that, or the find looks wrong.)
  const look = query && !finds(e.name) && e.also.find(finds);
  if (look) parts.push(`Looks like ${look}`);
  else {
    if (e.kind === "pantheon" && e.owned && e.count) parts.push(el("b", "", "Placed"));
    if (e.name) parts.push(...inBrackets(e.name));
    if (e.grade) parts.push(e.grade);
    if (some(e)) parts.push(`${e.pieces.filter(Boolean).join("\u00a0of\u00a0")}\u00a0${e.pieces.some((n) => n > 1) ? "pieces" : "piece"}`);
    if (e.kind === "pantheon" && e.faction && e.faction !== "All") parts.push(e.faction);
    if (e.detail) parts.push(...e.detail.split(" · ").map((s) => bare(s).replace(/ (?=\S+$)/, "\u00a0")));
    if (e.owned && e.kind === "wings" && e.count) parts.push(el("b", "gk-n", `+${e.count}`));
    if (e.owned && e.kind !== "wings" && e.kind !== "pantheon" && e.count > 1) parts.push(el("b", "gk-n", `×${e.count}`));
  }
  if (alike.has(e)) parts.push(`${alike.get(e).join("\u00a0of\u00a0")}\u00a0alike`);
  parts.forEach((p, i) => line.append(...(i ? [", ", p] : [p])));
  return line;
}

function tile(e, flat) {
  const li = el("li", `gk-pic${known() && !e.owned ? " missing" : ""}`);
  li.title = whole(e);
  const art = el("span", `art${e.grade ? ` grade-${e.grade.toLowerCase()}` : ""}`);
  art.append(icon(e));
  if (known()) {
    art.setAttribute("role", "img");
    art.setAttribute("aria-label", e.owned ? "Have" : "Missing");
    if (e.owned) {
      const tick = el("span", "gk-tick");
      tick.append(GCKit.icon("check", "small"));
      art.append(tick);
    }
  }
  const words = el("span", "cl-words");
  words.append(el("span", "cl-name", e.name ? bare(e.name) : "Unnamed"));
  const line = under(e, flat);
  if (line.textContent) words.append(line);
  li.append(art, words);
  return li;
}

// How far along, as a thin bar and in words.
function meter(list) {
  const box = el("span", "gk-meter");
  const at = el("i");
  at.style.setProperty("--at", list.length ? (100 * had(list)) / list.length : 0);
  box.append(at);
  return box;
}
function along(list) {
  const n = had(list);
  return n === list.length ? "All of them collected" : `${Math.floor((100 * n) / list.length)}% collected, ${count(list.length - n)} missing`;
}

function drawKinds() {
  $("kinds").replaceChildren(
    ...KINDS.map(([k, label]) => {
      const list = of(k);
      const b = el("button", "gk-cell");
      b.type = "button";
      b.dataset.key = k;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(k === kind));
      b.tabIndex = k === kind ? 0 : -1;
      const nums = el("span", "nums");
      if (known(k)) nums.append(el("b", "", count(had(list))), el("span", "", `of ${count(list.length)}`));
      else nums.append(el("span", "", `${count(list.length)} to collect`));
      b.append(el("span", "gk-cut", label), nums);
      if (known(k) && list.length) {
        b.append(meter(list));
        b.title = along(list);
      }
      b.addEventListener("click", () => {
        kind = k;
        slot = "";
        store("collection-kind", kind);
        store("collection-slot", slot);
        draw(true);
      });
      return b;
    }),
  );
}

function drawSlots(all, slots) {
  $("side").hidden = slots.length < 2;
  $("slots-label").textContent = KINDS.find(([k]) => k === kind)[2];
  $("slots").replaceChildren(
    ...(slots.length > 1 ? ["", ...slots] : []).map((s) => {
      const list = s ? all.filter((e) => slotOf(e) === s) : all;
      const b = el("button", "gk-item");
      b.type = "button";
      b.dataset.key = `slot ${s}`;
      if (s === slot) b.setAttribute("aria-current", "true");
      const main = el("span", "main");
      const line = el("span", "cl-slot");
      line.append(el("span", "gk-cut", s || "All"), el("span", "gk-count", known() ? tally(list) : count(list.length)));
      main.append(line);
      if (known()) {
        main.append(meter(list));
        b.title = along(list);
      }
      b.append(main);
      b.addEventListener("click", () => {
        slot = s;
        store("collection-slot", slot);
        draw(true);
      });
      return b;
    }),
  );
}

// Whether anything of a kind looks like other gear (wings and the Pantheon's don't).
const haveLooks = (all) => all.some((e) => e.also.length);

// Nothing to show: why, and the one thing that changes it.
function drawEmpty(all) {
  const say = (head, what, word, act) => {
    $("empty").replaceChildren(el("b", "", head), el("p", "", what));
    if (!word) return;
    const b = el("button", "gk-btn", word);
    b.type = "button";
    b.dataset.key = word;
    b.addEventListener("click", act);
    $("empty").append(b);
  };
  const showAll = () => {
    pickShow("all");
    document.querySelector('#show [data-show="all"]').focus();
  };
  if (!all.length) return say("Nothing here", "There's nothing of this kind in the data.");
  if (!query) {
    if (show === "have") return say("None yet", "None of your characters has any of these yet.", "Show all", showAll);
    return say("None missing", "Your characters have every one of these.", "Show all", showAll);
  }
  const elsewhere = all.filter(searched).length;
  const said = `“${$("search").value.trim()}”`;
  if (elsewhere) {
    const label = KINDS.find(([k]) => k === kind)[1];
    return say("Nothing matches here", `${said} finds ${count(elsewhere)} elsewhere in ${label}.`, elsewhere > 1 ? "Show them" : "Show it", () => {
      slot = "";
      store("collection-slot", slot);
      showAll();
    });
  }
  say("Nothing matches", `${said} is in no name here${haveLooks(all) ? ", nor in any look" : ""}.`, "Clear search", clearSearch);
}

// `top`: something else was picked, and it's shown from its top.
function draw(top) {
  if (!data) return;
  const all = of(kind);
  // Slots of this kind, in the data's order.
  const slots = [...new Set(all.map(slotOf).filter(Boolean))];
  if (slot && !slots.includes(slot)) slot = "";
  GCKit.keep($("kinds"), drawKinds);
  GCKit.keep($("slots"), () => drawSlots(all, slots));
  for (const b of document.querySelectorAll("#show [data-show]")) {
    b.setAttribute("aria-checked", String(b.dataset.show === (known() ? show : "all")));
    b.disabled = !known();
  }
  const looks = haveLooks(all);
  $("search").placeholder = looks ? "Search a name or a look" : "Search a name";
  $("search").title = looks ? "By name, or the gear that looks like it" : "";
  $("search").setAttribute("aria-label", looks ? "Search by name, or the gear that looks like it" : "Search by name");
  const skins = data.entries.filter((e) => e.kind !== "wings" && e.kind !== "pantheon");
  $("count").textContent = data.skins_known ? `${tally(skins)} skins` : "";
  $("count").title = data.skins_known ? `Weapons, armour, accessories and outfits: ${along(skins).toLowerCase()}` : "";
  // (Right under that count, as the rest of it: over all the kinds, whichever is shown.)
  const untied = (data.skins_known && data.untied_skins) || 0;
  $("untied").textContent = untied ? `${count(untied)} more the data can't name` : "";
  $("untied").title = untied ? "Skins the game lists for your characters that the app has no name for yet. They aren't counted in the numbers here." : "";
  const from = data.characters.length;
  $("who").textContent = from ? `From ${from === 1 ? "1 character" : `${from} characters`}` : "";
  $("who").title = from ? `Your characters' collections count together: ${data.characters.join(", ")}` : "";
  // By slot, in the list's order, what's missing first in each, so what's left stands out.
  const shown = all.filter((e) => (!slot || slotOf(e) === slot) && picked(e) && searched(e));
  const groups = [...slots, ""].map((s) => [s, shown.filter((e) => slotOf(e) === s)]).filter(([, list]) => list.length);
  // A search that leaves one or two of each (a skin's name is in every slot) is one shelf, with
  // each one's slot under its name: else it's a column of heads with a picture under each.
  const flat = !!query && groups.length > 1 && shown.length < groups.length * 3;
  findAlike(all);
  const boxes = [];
  for (const [g, list] of flat ? [["", groups.flatMap(([, l]) => l)]] : groups) {
    const box = el("section");
    if (!flat && (g || slots.length)) {
      const head = el("header", "gk-part-head cl-group");
      const inIt = all.filter((e) => slotOf(e) === g);
      head.append(el("h3", "gk-label", g || "Other"), el("span", "gk-note", known() ? tally(inIt) : count(inIt.length)));
      box.append(head);
    }
    const ul = el("ul", `gk-pics cl-pics${kind === "pantheon" ? " long" : ""}`);
    ul.append(...list.sort((a, b) => (known() ? a.owned - b.owned : 0) || (a.name || "").localeCompare(b.name || "")).map((e) => tile(e, flat)));
    box.append(ul);
    boxes.push(box);
  }
  $("list").replaceChildren(...boxes);
  $("list").hidden = !boxes.length;
  $("empty").hidden = boxes.length > 0;
  if (!boxes.length) GCKit.keep($("empty"), () => drawEmpty(all));
  $("shown").textContent = `${count(shown.length)} shown`;
  $("hint").hidden = known();
  $("credit").hidden = kind === "wings" || kind === "pantheon";
  if (top) $("list").scrollTop = 0;
}

async function load() {
  try {
    data = await invoke("collection");
    const read = JSON.stringify(data);
    if (read === lastRead) return;
    lastRead = read;
    GCKit.redraw(draw);
  } catch {
    // Next time, then.
  }
}

function pickShow(what) {
  show = what;
  store("collection-show", show);
  draw(true);
}
for (const b of document.querySelectorAll("#show [data-show]")) b.addEventListener("click", () => pickShow(b.dataset.show));
$("search").addEventListener("input", () => {
  query = $("search").value.trim().toLowerCase();
  try {
    sessionStorage.setItem(SEARCH_KEY, $("search").value);
  } catch {
    // Not remembered, then.
  }
  draw(true);
});
function clearSearch() {
  $("search").value = "";
  $("search").dispatchEvent(new Event("input"));
  $("search").focus();
}
$("clear").addEventListener("click", clearSearch);

// Esc empties the search first (the browser does it); with none it's panel.js's.
$("search").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("search").value) e.stopPropagation();
});

// Whose skin IDs and icon names these are: their pages, opened in your browser when you click
// (the app opens these two addresses and no other of theirs: market.rs, CREDIT_PAGES).
const CREDITS = [
  { id: "credit-metabot", name: "AION 2 Skins & Costumes - MetaBot.GG", url: "https://metabot.gg/en/aion-2/skins", host: "metabot.gg" },
  { id: "credit-aion2data", name: "aion2data.com's skins", url: "https://aion2data.com/skins", host: "aion2data.com" },
];
let saidTimer = null;
function say(message) {
  $("opened").textContent = message;
  clearTimeout(saidTimer);
  saidTimer = setTimeout(() => ($("opened").textContent = ""), 4000);
}
function openLink(link) {
  invoke("open_market_link", { url: link.url })
    .then(() => say(`Opened in your browser: ${link.host}`))
    .catch((e) => say(`Couldn't open it: ${e}`));
}
for (const c of CREDITS) {
  $(c.id).title = `${c.name}\nOpens ${c.url} in your browser`;
  $(c.id).addEventListener("click", () => openLink(c));
}

load();
setInterval(() => {
  if (!document.hidden) load();
}, POLL_MS);
// Shown again in the launcher (inshell.js): as it is now, not in a moment.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
});
