// The collection page (ui/collection.html, collection.js) as it's drawn: how far along each
// kind and slot is, what stands on the shelf and what's said of it, its choices, its search,
// and what it asks: node collectionlook.test.mjs (exits non-zero on a failure). What it asks
// as it's shown and left, and what Esc does, is characterpages.test.mjs's too.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Node, flush, parse, run } from "./shellpage.mjs";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// ---------------------------------------------------------------- a made-up collection

let ids = 0;
const thing = (kind, slot, name, more = {}) => ({ kind, slot, id: (ids += 1), name, also: [], grade: null, icon: null, faction: null, owned: false, count: 0, detail: null, ...more });
const VIEW = () => {
  ids = 100;
  return {
    skins_known: true, wings_known: true, decorations_known: true, characters: ["Player-A", "Player-B"], untied_skins: 0,
    entries: [
      thing("weapon", "Greatsword", "Second Blade", { grade: "Rare", owned: true, count: 3, icon: "Icon_A" }),
      thing("weapon", "Greatsword", "Blade One", { grade: "Epic", also: ["Earth Greatsword", "Old Greatsword"], icon: "Icon_B" }),
      thing("weapon", "Greatsword", "A Blade", { owned: true, count: 1 }),
      thing("weapon", "Bow", null, {}),
      thing("weapon", "Bow", "Bow One", { grade: "Unique", owned: true, count: 1, icon: "Icon_A" }),
      thing("armour", "Helm", "Helm One", { owned: true, count: 1 }),
      thing("armour", "Boots", "Boots One"),
      thing("accessory", "Earrings", "Ear One"),
      thing("outfit", null, "Outfit One", { owned: true }),
      thing("outfit", null, "Outfit Two", { owned: true }),
      thing("wings", null, "Wing One", { faction: "Elyos", grade: "Special", owned: true, count: 5 }),
      thing("wings", null, "Wing Two", { faction: "Asmodians", grade: "Rare" }),
      thing("wings", null, "Wing of None", { grade: "Rare" }),
      thing("pantheon", "Artwork", "Made-up Bird [Season 3]", { faction: "Dark", owned: true, count: 2, detail: "Destiny [Marchutan] +5 · Life [Yustiel] +3" }),
      thing("pantheon", "Artwork", "Quiet Piece", { faction: "All", owned: true, detail: "Wisdom [Lumiel] +2" }),
      thing("pantheon", "Statue", "Statue One", { faction: "Light" }),
    ],
  };
};

// ---------------------------------------------------------------- the page

async function open({ view = VIEW(), stored = {}, session = {}, refuse = false, refuseOpen = false } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null, addEventListener: (t, fn) => (doc.on[t] ||= []).push(fn) };
  // (What fire() needs of the nodes here: replaced by another, and told an event.)
  class Part extends Node {
    replaceWith(n) {
      const at = this.parentElement;
      n.parentElement = at;
      at.kids[at.kids.indexOf(this)] = n;
      this.parentElement = null;
    }
    dispatchEvent(e) { this.fire(e.type); }
  }
  const root = parse(read("collection.html"), doc, Part);
  Object.assign(doc, {
    documentElement: root, body: new Part("body", doc), createElement: (t) => new Part(t, doc),
    getElementById: (id) => { const n = root.all().find((x) => x.id === id); assert.ok(n, `no #${id}`); return n; },
    querySelectorAll: (s) => root.querySelectorAll(s), querySelector: (s) => root.querySelector(s),
  });
  doc.activeElement = doc.body;
  const p = { doc, root, view, stored, session, refuse, calls: [], polls: [], watched: [], $: doc.getElementById };
  let sight;
  const invoke = async (cmd, args = null) => {
    p.calls.push(args ? `${cmd} ${JSON.stringify(args)}` : cmd);
    if (cmd === "collection_icon") return args.icon === "Icon_B" ? null : `data:image/webp;base64,${args.icon}`;
    if (cmd === "open_market_link" && refuseOpen) throw "no browser";
    if (cmd !== "collection") return null;
    if (p.refuse) throw "couldn't read it";
    return structuredClone(p.view);
  };
  const keeps = (o) => ({ getItem: (k) => o[k] ?? null, setItem: (k, v) => (o[k] = v) });
  const scope = {
    document: doc, CSS: { escape: (s) => s }, Event: class { constructor(type) { this.type = type; } },
    window: { __TAURI__: { core: { invoke }, event: { listen: async () => () => {} }, window: { getCurrentWindow: () => ({ hide() {} }) } } },
    localStorage: keeps(stored), sessionStorage: keeps(session),
    IntersectionObserver: class { constructor(fn) { sight = fn; } observe(n) { p.watched.push(n); } unobserve(n) { p.watched = p.watched.filter((x) => x !== n); } },
    setInterval: (fn) => p.polls.push(fn), setTimeout: (fn) => (setImmediate(fn), 0), clearTimeout() {},
    applyAppearance() {}, lastSeen: new Map(),
  };
  new Function(...Object.keys(scope), ["panel.js", "pagekit.js", "collection.js"].map(read).join("\n"))(...Object.values(scope));
  await flush();
  p.text = (id) => p.$(id).textContent;
  p.poll = async () => { p.polls.forEach((fn) => fn()); await flush(); };
  // Its pictures come in sight.
  p.see = async () => { sight(p.watched.filter((n) => n.isConnected).map((target) => ({ target, isIntersecting: true }))); await flush(); };
  p.kind = (k) => p.$("kinds").children.find((b) => b.dataset.key === k).click();
  p.slot = (s) => p.$("slots").children.find((b) => b.dataset.key === `slot ${s}`).click();
  p.show = (s) => root.querySelector(`#show [data-show="${s}"]`).click();
  p.type = (t) => { p.$("search").value = t; p.$("search").fire("input"); };
  // The shelf: each slot's head and what's under it, a picture's state before its words.
  p.tiles = () => p.$("list").querySelectorAll(".gk-pic");
  p.tile = (name) => p.tiles().find((t) => t.querySelector(".cl-name").textContent === name);
  const say = (t) => `${{ Have: "+ ", Missing: "- " }[t.querySelector(".art").getAttribute("aria-label")] || ""}${[t.querySelector(".cl-name"), t.querySelector("small")].filter(Boolean).map((n) => n.textContent).join(" | ")}`;
  p.shelf = () => p.$("list").children.flatMap((s) => [...s.querySelectorAll(".cl-group").map((h) => h.children.map((k) => k.textContent).join(": ")), ...s.querySelectorAll(".gk-pic").map(say)]);
  p.picked = () => ({ kind: p.$("kinds").querySelectorAll('[aria-selected="true"]').map((b) => b.dataset.key).join(), slot: p.$("slots").querySelectorAll('[aria-current="true"]').map((b) => b.dataset.key.slice(5)).join(), show: root.querySelectorAll('#show [aria-checked="true"]').map((b) => b.dataset.show).join() });
  return p;
}
// Every word and title on the page that's to be seen.
const words = (p) => {
  const out = [];
  const go = (n) => {
    if (n.hidden) return;
    for (const a of ["title", "aria-label", "placeholder"]) if (n.getAttribute(a)) out.push(n.getAttribute(a));
    for (const k of n.kids) typeof k === "string" ? out.push(k) : go(k);
  };
  go(p.root);
  return out;
};
const cells = (p) => p.$("kinds").children.map((b) => b.children.filter((k) => !k.classList.contains("gk-meter")).map((k) => (k.classList.contains("nums") ? k.children.map((x) => x.textContent).join(" ") : k.textContent)).join(": "));
const bar = (n) => { const m = n.querySelector(".gk-meter i"); return m && Math.round(m.props["--at"]); };

await run({
  async "how far along each kind is, first; and all of it, over all your characters"() {
    const p = await open();
    assert.deepEqual(cells(p), ["Weapons: 3 of 5", "Armour: 1 of 2", "Accessories: 0 of 1", "Outfits: 2 of 2", "Wings: 1 of 3", "Pantheon: 2 of 3"]);
    assert.deepEqual(p.$("kinds").children.map(bar), [60, 50, 0, 100, 33, 67]);
    assert.deepEqual(p.$("kinds").children.slice(0, 4).map((b) => b.title), ["60% collected, 2 missing", "50% collected, 1 missing", "0% collected, 1 missing", "All of them collected"]);
    assert.equal(p.text("count"), "6 of 10 skins");
    assert.equal(p.text("who"), "From 2 characters");
    assert.match(p.$("who").title, /count together: Player-A, Player-B$/);
    assert.equal(p.$("hint").hidden, true);
    assert.deepEqual(p.picked(), { kind: "weapon", slot: "", show: "all" });
  },

  async "skins you have that the data has no name for: one line with their number, by the count of the rest"() {
    const p = await open();
    const line = p.$("untied");
    assert.deepEqual([line.textContent, line.title], ["", ""], "none: no line");
    const tiles = p.tiles().length;
    const before = [cells(p), p.text("count"), p.shelf()];
    p.view.untied_skins = 20;
    await p.poll();
    assert.equal(line.textContent, "20 more the data can't name");
    assert.equal(line.title, "Skins the game lists for your characters that the app has no name for yet. They aren't counted in the numbers here.");
    assert.equal(line.parentElement.children[line.parentElement.children.indexOf(line) - 1].id, "count", "right under the skins' count");
    // Words only: nothing in it, nothing it does, no style of its own; no picture, no number moved.
    assert.ok(line.kids.every((k) => typeof k === "string"));
    assert.deepEqual([line.getAttribute("style"), Object.keys(line.props), Object.keys(line.on)], [null, [], []]);
    assert.equal(p.tiles().length, tiles);
    assert.deepEqual([cells(p), p.text("count"), p.shelf()], before);
    // The same whatever's picked.
    p.kind("wings");
    p.show("missing");
    assert.equal(line.textContent, "20 more the data can't name");
    p.view.untied_skins = 1;
    await p.poll();
    assert.equal(line.textContent, "1 more the data can't name");
    p.view.untied_skins = 1234;
    await p.poll();
    assert.equal(line.textContent, "1,234 more the data can't name");
    // Not before the game has listed your skins.
    p.view.skins_known = false;
    await p.poll();
    assert.deepEqual([line.textContent, line.title], ["", ""]);
    // (A line with nothing in it takes no place.)
    assert.match(read("collection.css"), /\.cl-all > \.gk-note:empty \{ display: none; \}/);
  },

  async "every grade has its colour, the Heroic one too"() {
    const view = VIEW();
    const grades = ["Common", "Rare", "Epic", "Unique", "Heroic", "Special"];
    view.entries = grades.map((grade) => thing("weapon", "Bow", `Bow ${grade}`, { grade }));
    const p = await open({ view });
    const css = read("panel.css");
    for (const g of grades) {
      const cls = `grade-${g.toLowerCase()}`;
      assert.ok(p.tile(`Bow ${g}`).querySelector(`.art.${cls}`), g);
      assert.match(css, new RegExp(`^(\\.[\\w-]+, )*\\.${cls}(, \\.[\\w-]+)* \\{ --grade: #`, "m"), `${g} has a colour`);
    }
    assert.ok(read("collection.html").includes('href="panel.css"') && read("blackmarket.html").includes('href="panel.css"'));
  },

  async "its slots with how far along each is; the wings' factions; none for outfits"() {
    const p = await open();
    const slots = () => p.$("slots").children.map((b) => `${b.querySelector(".cl-slot").children.map((k) => k.textContent).join(" ")} ${bar(b)}`);
    assert.equal(p.$("side").hidden, false);
    assert.equal(p.text("slots-label"), "Slot");
    assert.deepEqual(slots(), ["All 3 of 5 60", "Greatsword 2 of 3 67", "Bow 1 of 2 50"]);
    p.kind("wings");
    assert.equal(p.text("slots-label"), "Faction");
    assert.deepEqual(slots(), ["All 1 of 3 33", "Elyos 1 of 1 100", "Asmodians 0 of 1 0"]);
    p.slot("Asmodians");
    assert.deepEqual(p.shelf(), ["Asmodians: 0 of 1", "- Wing Two | Rare"]);
    p.kind("outfit");
    assert.equal(p.$("side").hidden, true);
    assert.deepEqual(p.shelf(), ["+ Outfit One", "+ Outfit Two"], "and no name over them");
  },

  async "the shelf: a slot after another, what's missing first in each, by name; the state in a word and a tick"() {
    const p = await open();
    assert.deepEqual(p.shelf(), [
      "Greatsword: 2 of 3", "- Blade One | Epic", "+ A Blade", "+ Second Blade | Rare, ×3",
      "Bow: 1 of 2", "- Unnamed", "+ Bow One | Unique",
    ]);
    assert.equal(p.text("shown"), "5 shown");
    for (const t of p.tiles()) {
      const had = t.querySelector(".art").getAttribute("aria-label") === "Have";
      assert.equal(t.querySelectorAll(".gk-tick .i-check").length, had ? 1 : 0, "a tick on what you have");
      assert.equal(t.classList.contains("missing"), !had, "what's missing stands back");
    }
    assert.ok(p.tile("Blade One").querySelector(".art.grade-epic"), "framed in its grade");
    assert.equal(p.root.querySelectorAll(".gk-bad").length, 0, "what's missing isn't red");
  },

  async "an outfit you have some of is missing, and says how far along it is"() {
    const view = VIEW();
    view.entries = view.entries.filter((e) => e.kind !== "outfit");
    view.entries.push(
      thing("outfit", null, "All Of It", { grade: "Rare", owned: true, pieces: [7, 7] }),
      thing("outfit", null, "None Of It", { grade: "Rare", pieces: [0, 7] }),
      thing("outfit", null, "One Piece", { pieces: [1, 5] }),
      thing("outfit", null, "Some Of It", { grade: "Rare", pieces: [3, 7] }),
      thing("outfit", null, "Who Knows", { pieces: [4, 0] }),
      thing("outfit", null, "Who Knows One", { pieces: [1, 0] }),
    );
    const p = await open({ view });
    assert.equal(cells(p)[3], "Outfits: 1 of 6");
    p.kind("outfit");
    assert.deepEqual(p.shelf().map((s) => s.replace(/\u00a0/g, " ")), ["- None Of It | Rare", "- One Piece | 1 of 5 pieces", "- Some Of It | Rare, 3 of 7 pieces", "- Who Knows | 4 pieces", "- Who Knows One | 1 piece", "+ All Of It | Rare"]);
    const said = (name) => p.tile(name).title.split("\n").at(-1);
    assert.equal(said("All Of It"), "Have: your characters have every piece of it");
    assert.equal(said("None Of It"), "Missing: none of your characters has it yet");
    assert.equal(said("Some Of It"), "Missing: your characters have 3 of its 7 pieces");
    assert.equal(said("Who Knows"), "Your characters have 4 of its pieces, and the data doesn't say how many there are");
    p.show("have");
    assert.deepEqual(p.shelf(), ["+ All Of It | Rare"]);
  },

  async "facewear and shoulder pieces have a slot of their own, and only once there are some"() {
    const view = VIEW();
    const slots = async () => { const p = await open({ view }); p.kind("accessory"); return p.$("slots").children.map((b) => b.dataset.key); };
    assert.deepEqual(await slots(), [], "one slot: no list of them");
    view.entries.push(thing("accessory", "Shoulder", "Squirrel", { owned: true }));
    assert.deepEqual(await slots(), ["slot ", "slot Earrings", "slot Shoulder"]);
    view.entries.push(thing("accessory", "Facewear", "Beard"));
    assert.deepEqual(await slots(), ["slot ", "slot Earrings", "slot Shoulder", "slot Facewear"]);
  },

  async "all there is to say of a thing is in its title"() {
    const p = await open();
    assert.equal(p.tile("Blade One").title, "Blade One\nGreatsword, Epic\nLooks like Earth Greatsword, Old Greatsword\nMissing: none of your characters has it yet");
    assert.equal(p.tile("Second Blade").title, "Second Blade\nGreatsword, Rare\nHave: one of your characters has it, ×3 by the game's count");
    assert.equal(p.tile("Unnamed").title, "Unnamed, number 104\nBow\nMissing: none of your characters has it yet");
    p.kind("wings");
    assert.equal(p.tile("Wing One").title, "Wing One\nElyos, Special\nHave: one of your characters has it, enchanted to +5 at most");
    assert.deepEqual(p.shelf().slice(0, 2), ["Elyos: 1 of 1", "+ Wing One | Special, +5"]);
    assert.deepEqual(p.shelf().slice(-2), ["Other: 0 of 1", "- Wing of None | Rare"], "one of neither side comes last");
  },

  async "the Pantheon: what's placed, whose side, and what it gives; the game's brackets aren't drawn"() {
    const p = await open();
    p.kind("pantheon");
    assert.equal(p.text("slots-label"), "Kind");
    assert.deepEqual(p.shelf().map((s) => s.replace(/\u00a0/g, " ")), [
      "Artwork: 2 of 2", "+ Made-up Bird | Placed, Season 3, Dark, Destiny +5, Life +3", "+ Quiet Piece | Wisdom +2",
      "Statue: 0 of 1", "- Statue One | Light",
    ]);
    assert.equal(p.tile("Made-up Bird").title, "Made-up Bird, Season 3\nArtwork, Dark\nDestiny (Marchutan) +5, Life (Yustiel) +3\nHave: in your Pantheon, slot 2");
    assert.match(p.tile("Quiet Piece").title, /^Quiet Piece\nArtwork\n[\s\S]*not placed in the Pantheon$/);
    // Found by the whole of it all the same.
    p.type("[season 3]");
    assert.deepEqual(p.shelf().length, 2);
  },

  async "a kind, a slot, have and missing: shown, and kept for the next time; another kind is on all its slots"() {
    const stored = {};
    const p = await open({ stored });
    p.slot("Bow");
    assert.deepEqual(p.shelf(), ["Bow: 1 of 2", "- Unnamed", "+ Bow One | Unique"]);
    p.show("have");
    assert.deepEqual(p.shelf(), ["Bow: 1 of 2", "+ Bow One | Unique"]);
    assert.equal(p.text("shown"), "1 shown");
    p.show("missing");
    assert.deepEqual(p.shelf(), ["Bow: 1 of 2", "- Unnamed"]);
    assert.deepEqual(stored, { "collection-slot": "Bow", "collection-show": "missing" });
    const again = await open({ stored });
    assert.deepEqual(again.picked(), { kind: "weapon", slot: "Bow", show: "missing" });
    again.kind("armour");
    assert.deepEqual(again.picked(), { kind: "armour", slot: "", show: "missing" });
    assert.deepEqual(again.shelf(), ["Boots: 0 of 1", "- Boots One"]);
    assert.deepEqual(stored, { "collection-kind": "armour", "collection-slot": "", "collection-show": "missing" });
    // One kept that isn't there any more.
    assert.equal((await open({ stored: { "collection-kind": "other", "collection-slot": "Gone" } })).picked().kind, "weapon");
  },

  async "another thing picked is shown from its top; what's read again stays where you were, and the keys too"() {
    const p = await open();
    p.$("list").scrollTop = 300;
    p.$("slots").children[2].focus();
    p.view.entries[1].owned = true;
    await p.poll();
    assert.equal(cells(p)[0], "Weapons: 4 of 5");
    assert.equal(p.$("list").scrollTop, 300);
    assert.equal(p.doc.activeElement.dataset.key, "slot Bow");
    assert.ok(p.doc.activeElement.isConnected);
    // The same again isn't drawn again.
    const was = p.tiles()[0];
    await p.poll();
    assert.ok(p.tiles()[0] === was, "not made anew");
    // Read while something's being pressed: drawn once it's let go, or the click would be lost.
    const press = (type) => p.doc.on[type].forEach((fn) => fn({ target: p.$("slots").children[1] }));
    p.view.entries[3].owned = true;
    press("pointerdown");
    await p.poll();
    assert.equal(cells(p)[0], "Weapons: 4 of 5");
    press("pointerup");
    await flush();
    assert.equal(cells(p)[0], "Weapons: 5 of 5");
    for (const act of [() => p.slot("Bow"), () => p.kind("armour"), () => p.show("have"), () => p.type("one")]) {
      p.$("list").scrollTop = 300;
      act();
      assert.equal(p.$("list").scrollTop, 0);
    }
  },

  async "a search finds a name, or what looks like it, and says which"() {
    const p = await open();
    p.type("blade");
    assert.deepEqual(p.shelf(), ["Greatsword: 2 of 3", "- Blade One | Epic", "+ A Blade", "+ Second Blade | Rare, ×3"]);
    p.type(" OLD great");
    assert.deepEqual(p.shelf(), ["Greatsword: 2 of 3", "- Blade One | Looks like Old Greatsword"]);
    assert.equal(p.session["collection-search"], " OLD great");
    p.$("clear").click();
    assert.equal(p.$("search").value, "");
    assert.equal(p.session["collection-search"], "");
    assert.equal(p.tiles().length, 5);
    assert.equal(p.doc.activeElement.id, "search");
  },

  async "a search that leaves one or two of each slot is one shelf, with the slot under each name"() {
    const view = VIEW();
    view.entries.push(thing("weapon", "Bow", "Blade One", { grade: "Epic", owned: true, count: 2, also: ["Earth Bow"] }), thing("wings", null, "Wing One", { faction: "Asmodians" }));
    const p = await open({ view });
    p.type("blade one");
    assert.deepEqual(p.shelf(), ["- Blade One | Greatsword, Epic", "+ Blade One | Bow, Epic, ×2"]);
    assert.equal(p.$("list").children.length, 1);
    assert.equal(p.text("shown"), "2 shown");
    p.type("earth");
    assert.deepEqual(p.shelf(), ["- Blade One | Greatsword, Looks like Earth Greatsword", "+ Blade One | Bow, Looks like Earth Bow"]);
    // Three of each on the whole: a shelf for each again, and nothing said twice.
    view.entries.push(...["Blade Two", "Blade Three"].map((n) => thing("weapon", "Bow", n)));
    await p.poll();
    p.type("blade");
    assert.deepEqual(p.shelf(), ["Greatsword: 2 of 3", "- Blade One | Epic", "+ A Blade", "+ Second Blade | Rare, ×3", "Bow: 2 of 5", "- Blade Three", "- Blade Two", "+ Blade One | Epic, ×2"]);
    // One slot picked has its name; so has everything with no search.
    p.type("blade one");
    p.slot("Bow");
    assert.deepEqual(p.shelf(), ["Bow: 2 of 5", "+ Blade One | Epic, ×2"]);
    p.kind("wings");
    p.type("wing one");
    assert.deepEqual(p.shelf(), ["- Wing One | Asmodians", "+ Wing One | Elyos, Special, +5"]);
    p.type("");
    assert.equal(p.shelf()[0], "Elyos: 1 of 1");
  },

  async "two of the game's that are alike in all we say of them are told apart"() {
    const view = VIEW();
    const same = { faction: "Light", detail: "Life [Yustiel] +4" };
    view.entries.push(thing("pantheon", "Artwork", "Made-up Shrine", { ...same, owned: true, count: 1 }), thing("pantheon", "Artwork", "Made-up Shrine", same), thing("pantheon", "Artwork", "Made-up Shrine", { ...same, faction: "Dark" }));
    const p = await open({ view });
    p.kind("pantheon");
    p.show("missing");
    assert.deepEqual(p.shelf().slice(0, 3).map((s) => s.replace(/\u00a0/g, " ")), ["Artwork: 3 of 5", "- Made-up Shrine | Light, Life +4, 2 of 2 alike", "- Made-up Shrine | Dark, Life +4"], "which it is, though the other isn't shown");
    assert.equal(p.tiles()[0].title, "Made-up Shrine\nArtwork, Light\nLife (Yustiel) +4\nThe game has 2 of these, alike but for their number. This one is 118\nMissing: none of your characters has it yet");
    p.show("have");
    assert.match(p.tile("Made-up Shrine").querySelector("small").textContent, /, 1\u00a0of\u00a02\u00a0alike$/);
    // Two with no name have their numbers in their titles as it is.
    p.kind("weapon");
    p.view.entries.push(thing("weapon", "Bow", null));
    p.show("all");
    await p.poll();
    assert.deepEqual(p.shelf().filter((s) => /Unnamed/.test(s)), ["- Unnamed", "- Unnamed"]);
  },

  async "the search says what it looks in: looks only where there are some"() {
    const p = await open();
    const says = () => { p.type("zzz"); return [p.$("search").placeholder, p.$("search").title, p.$("search").getAttribute("aria-label"), p.$("empty").querySelector("p").textContent]; };
    assert.deepEqual(says(), ["Search a name or a look", "By name, or the gear that looks like it", "Search by name, or the gear that looks like it", "“zzz” is in no name here, nor in any look."]);
    for (const kind of ["wings", "pantheon"]) {
      p.kind(kind);
      assert.deepEqual(says(), ["Search a name", "", "Search by name", "“zzz” is in no name here."], kind);
    }
    p.kind("weapon");
    assert.equal(says()[0], "Search a name or a look");
  },

  async "the keys stay on the button of an empty shelf when it's read again"() {
    const p = await open();
    p.kind("accessory");
    p.show("have");
    p.$("empty").querySelector("button").focus();
    const was = p.doc.activeElement;
    p.view.entries[1].owned = true;
    await p.poll();
    assert.ok(p.doc.activeElement !== was && p.doc.activeElement.isConnected);
    assert.ok(p.doc.activeElement === p.$("empty").querySelector("button"));
  },

  // (Only the sheet's own words can be read here: that nothing moves was measured in a browser.)
  async "the Pantheon's rows, not of one height, are all laid out: a stand-in's height moves what you look at"() {
    const p = await open();
    const long = () => p.$("list").querySelectorAll(".cl-pics").every((n) => n.classList.contains("long"));
    assert.equal(long(), false);
    p.kind("pantheon");
    assert.equal(long(), true);
    const css = read("collection.css");
    const [some, all] = [css.indexOf("html.in-shell .cl-pics > .gk-pic { min-height"), css.indexOf("html.in-shell .cl-pics.long > .gk-pic { content-visibility: visible; }")];
    assert.ok(some > 0 && all > some);
  },

  async "nothing to show says why, and has the one thing that changes it"() {
    const p = await open();
    const said = () => p.$("empty").children.map((k) => k.textContent);
    const act = () => p.$("empty").querySelector("button").click();
    p.type("zzz");
    assert.equal(p.$("list").hidden, true);
    assert.equal(p.$("empty").hidden, false);
    assert.equal(p.text("shown"), "0 shown");
    assert.deepEqual(said(), ["Nothing matches", "“zzz” is in no name here, nor in any look.", "Clear search"]);
    act();
    assert.equal(p.$("empty").hidden, true);
    assert.equal(p.$("list").hidden, false);
    // There's one, but not under what's picked.
    p.slot("Bow");
    p.show("have");
    p.type("blade one");
    assert.deepEqual(said(), ["Nothing matches here", "“blade one” finds 1 elsewhere in Weapons.", "Show it"]);
    act();
    assert.deepEqual(p.picked(), { kind: "weapon", slot: "", show: "all" });
    assert.deepEqual(p.shelf(), ["Greatsword: 2 of 3", "- Blade One | Epic"]);
    p.type("");
    p.kind("accessory");
    p.show("have");
    assert.deepEqual(said(), ["None yet", "None of your characters has any of these yet.", "Show all"]);
    act();
    assert.equal(p.tiles().length, 1);
    p.kind("outfit");
    p.show("missing");
    assert.deepEqual(said(), ["None missing", "Your characters have every one of these.", "Show all"]);
    p.view.entries = p.view.entries.filter((e) => e.kind !== "outfit");
    await p.poll();
    assert.deepEqual(said(), ["Nothing here", "There's nothing of this kind in the data."]);
  },

  async "before the game has said what you have: how many there are, and what to do; no have, no missing"() {
    const view = VIEW();
    Object.assign(view, { skins_known: false, decorations_known: false, characters: [] });
    for (const e of view.entries) if (e.kind !== "wings") Object.assign(e, { owned: false, count: 0 });
    const p = await open({ view, stored: { "collection-show": "have" } });
    assert.deepEqual(cells(p), ["Weapons: 5 to collect", "Armour: 2 to collect", "Accessories: 1 to collect", "Outfits: 2 to collect", "Wings: 1 of 3", "Pantheon: 3 to collect"]);
    assert.deepEqual(p.$("kinds").children.map(bar), [null, null, null, null, 33, null]);
    assert.equal(p.$("hint").hidden, false);
    assert.equal(p.text("hint"), "Log in, or change character, with the meter open, and what you have is marked here.");
    assert.equal(p.text("count"), "");
    assert.equal(p.text("who"), "");
    assert.deepEqual(p.shelf(), ["Greatsword: 3", "A Blade", "Blade One | Epic", "Second Blade | Rare", "Bow: 2", "Unnamed", "Bow One | Unique"]);
    assert.deepEqual(p.tiles().filter((t) => t.classList.contains("missing")), []);
    assert.equal(p.picked().show, "all");
    assert.ok(p.root.querySelectorAll("#show [data-show]").every((b) => b.disabled));
    // The wings are known, and what you picked counts there.
    p.kind("wings");
    assert.equal(p.$("hint").hidden, true);
    assert.equal(p.picked().show, "have");
    assert.deepEqual(p.shelf(), ["Elyos: 1 of 1", "+ Wing One | Special, +5"]);
  },

  async "a picture is asked for once, as it comes in sight, for every place it has; a letter stands till then"() {
    const p = await open();
    const asked = () => p.calls.filter((c) => c.startsWith("collection_icon"));
    assert.deepEqual(asked(), []);
    assert.deepEqual(p.tiles().map((t) => t.querySelector(".icon").textContent), ["B", "A", "S", "B", "B"], "its name's, or its slot's");
    await p.see();
    assert.deepEqual(asked().sort(), ['collection_icon {"icon":"Icon_A"}', 'collection_icon {"icon":"Icon_B"}']);
    for (const name of ["Second Blade", "Bow One"]) assert.equal(p.tile(name).querySelector(".art img").src, "data:image/webp;base64,Icon_A");
    assert.equal(p.tile("Blade One").querySelector(".icon.blank").textContent, "B", "one that has none keeps its letter");
    p.slot("Bow");
    assert.equal(p.tile("Bow One").querySelector(".art img").src, "data:image/webp;base64,Icon_A", "drawn again, it's there at once");
    await p.see();
    assert.equal(asked().length, 2);
  },

  async "the app not answering: the page waits, and draws once it does; it asks for nothing else"() {
    const p = await open({ refuse: true });
    assert.equal(p.$("list").querySelectorAll(".gk-wait").length, 3);
    p.show("have");
    p.type("blade");
    assert.equal(p.$("empty").hidden, true);
    p.refuse = false;
    await p.poll();
    assert.deepEqual(p.shelf()[0], "Greatsword: 2 of 3");
    assert.deepEqual([...new Set(p.calls)], ["appearance", "collection"]);
  },

  async "whose the skins' data is, under the skins: both sites' pages, opened in your browser only on a click"() {
    const p = await open();
    const opened = () => p.calls.filter((c) => c.startsWith("open_market_link"));
    const credit = p.$("credit");
    const line = credit.querySelector("p");
    assert.equal(line.textContent, "Skin IDs and icon names from MetaBot.GG and aion2data.com. Game data belongs to NCSOFT.");
    assert.equal(credit.parentElement, p.$("list").parentElement, "on the shelf, under what's on it");
    assert.equal(credit.parentElement.children.at(-1), credit);
    // Buttons, so the keys get to them; each says its whole address before it's clicked.
    const links = credit.querySelectorAll(".gk-link");
    assert.deepEqual(links.map((b) => [b.tag, b.getAttribute("type"), b.textContent, b.title, b.getAttribute("rel"), b.getAttribute("tabindex"), b.disabled]), [
      ["button", "button", "MetaBot.GG", "AION 2 Skins & Costumes - MetaBot.GG\nOpens https://metabot.gg/en/aion-2/skins in your browser", null, null, false],
      ["button", "button", "aion2data.com", "aion2data.com's skins\nOpens https://aion2data.com/skins in your browser", null, null, false],
    ]);
    // Nothing's opened as it's shown, read again, or gone through.
    await p.poll();
    for (const kind of ["weapon", "armour", "accessory", "outfit", "wings", "pantheon"]) {
      p.kind(kind);
      assert.equal(credit.hidden, kind === "wings" || kind === "pantheon", kind);
    }
    p.kind("weapon");
    p.type("zzz");
    assert.equal(credit.hidden, false, "with nothing on the shelf too");
    assert.deepEqual(opened(), []);
    // A click opens that one, and says where.
    const said = [];
    const was = p.$("opened").replaceChildren.bind(p.$("opened"));
    p.$("opened").replaceChildren = (...kids) => { said.push(kids.join("")); was(...kids); };
    links[0].click();
    await flush();
    links[1].click();
    await flush();
    assert.deepEqual(opened(), ['open_market_link {"url":"https://metabot.gg/en/aion-2/skins"}', 'open_market_link {"url":"https://aion2data.com/skins"}']);
    assert.deepEqual(said.filter(Boolean), ["Opened in your browser: metabot.gg", "Opened in your browser: aion2data.com"]);
    assert.equal(p.text("opened"), "", "said for a moment");
    // The app opens these addresses, and no other of theirs.
    const allowed = readFileSync(new URL("../src/market.rs", import.meta.url), "utf8").match(/const CREDIT_PAGES: \[&str; 2\] = \[(.*)\];/)[1];
    assert.deepEqual(JSON.parse(`[${allowed}]`), ["https://metabot.gg/en/aion-2/skins", "https://aion2data.com/skins"]);
  },

  async "a credited page that can't be opened says so"() {
    const p = await open({ refuseOpen: true });
    const said = [];
    const was = p.$("opened").replaceChildren.bind(p.$("opened"));
    p.$("opened").replaceChildren = (...kids) => { said.push(kids.join("")); was(...kids); };
    p.$("credit-metabot").click();
    await flush();
    assert.deepEqual(said.filter(Boolean), ["Couldn't open it: no browser"]);
  },

  async "no brackets round a word or in a title, whatever's picked"() {
    const p = await open({ view: { ...VIEW(), untied_skins: 3 } });
    let looked = 0;
    for (const kind of ["weapon", "armour", "accessory", "outfit", "wings", "pantheon"]) {
      p.kind(kind);
      for (const show of ["all", "have", "missing"]) for (const text of ["", "one", "zzz"]) {
        p.show(show);
        p.type(text);
        const all = words(p).filter((t) => t !== p.$("search").value);
        looked += all.length;
        assert.deepEqual(all.filter((t) => /[[\]]/.test(t)), [], `${kind} ${show} ${text}`);
      }
    }
    assert.ok(looked > 1000, `${looked}`);
  },
});
