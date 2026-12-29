// What the map page draws (ui/petmap.html, .js): every state's words, what can be pressed in it
// and reached by the keys, and that none of it asks the app for more than before. What it asks
// for and when is held by worldpages.test.mjs. Made-up pets and maps only:
// node petmaplook.test.mjs (exits non-zero on a failure).
import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

// (With what this page needs besides: a place for each box, the keys' going about, a canvas
// that keeps what's written on it.)
class Kind extends Node {
  constructor(tag, doc) {
    super(tag, doc);
    this.box = null;
    // (An attribute too, as the browser has it: GCKit.keep looks for it.)
    delete this.tabIndex;
    Object.defineProperty(this, "tabIndex", { get: () => Number(this.getAttribute("tabindex") ?? (tag === "button" ? 0 : -1)), set: (v) => this.setAttribute("tabindex", v) });
    this.clientWidth = 700;
    this.clientHeight = 600;
  }
  append(...kids) {
    for (const k of kids) if (typeof k !== "string" && k.parentElement) k.parentElement.kids = k.parentElement.kids.filter((x) => x !== k);
    super.append(...kids);
  }
  before(n) {
    const p = this.parentElement;
    n.parentElement = p;
    p.kids.splice(p.kids.indexOf(this), 0, n);
  }
  focus() {
    super.focus();
    for (let n = this; n; n = n.parentElement) for (const fn of n.on.focusin || []) fn({ target: this });
  }
  setPointerCapture() {}
  getContext() { return this.doc.ink; }
  // (The list's rows one under the other, where a test says how high one is.)
  getBoundingClientRect() {
    const list = this.parentElement;
    if (this.doc.rowHigh && list && list.id === "pets") {
      const top = list.box.top + list.kids.indexOf(this) * this.doc.rowHigh - list.scrollTop;
      return { left: 0, right: 300, width: 300, top, bottom: top + this.doc.rowHigh, height: this.doc.rowHigh };
    }
    return this.box || { left: 0, top: 0, right: 700, bottom: 600, width: 700, height: 600 };
  }
}

const square = (x, y, r) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]];
const zone = (name, x, y, rank = 1, r = 50) => ({ name, rank, label: [x, y], polygons: [square(x, y, r)] });
const spots = (x, y, n) => Array.from({ length: n }, (_, i) => [x + i, y]);
// Two maps, and one with nothing on it. Pet 7 is in five areas of the first and out of all of
// them, and on the second.
const FIVE = [["Test Grove", 0, 9], ["Test Marsh", 200, 7], ["Test Ridge", 400, 5], ["Test Cave", 600, 3], ["Test Shore", 800, 2]];
const MAPS = () => [
  { key: "a", name: "Test Field", ids: [1], image: { file: "a.webp", x: -100, y: -100, w: 1100, h: 1100 }, zones: [...FIVE.map(([n, x]) => zone(n, x, 0)), zone("Small Nook", 0, 0, 2, 4)], pets: { 7: [...FIVE.flatMap(([, x, n]) => spots(x + 5, 0, n)), [0, 900]], 8: spots(200, 10, 1), 9: spots(400, 980, 2), 10: spots(600, 10, 4) } },
  { key: "b", name: "Test Coast", ids: [2], image: { file: "b.webp", x: 0, y: 0, w: 100, h: 100 }, zones: [zone("Far Cliff", 50, 50)], pets: { 7: spots(40, 50, 12), 11: spots(50, 50, 3) } },
  { key: "c", name: "Test Void", ids: [3], image: null, zones: [], pets: {} },
];
const PETS = () => [
  { id: 7, name: "Made-up Moth", genus: "Fera", level: 1, souls: 3, need: 20, found_in: ["Test Grove · Test Field", "Secret Hollow · Test Field", "Far Cliff · Test Coast"], tracked: false, in_view: 2 },
  { id: 8, name: "Made-up Crab", genus: "Natura", level: 3, souls: 0, need: null, found_in: [], tracked: false, in_view: 0 },
  { id: 9, name: "", genus: null, level: 0, souls: 0, need: 10, found_in: [], tracked: false, in_view: 0 },
  { id: 10, name: "Another Moth", genus: "Cogni", level: 2, souls: 15, need: 30, found_in: ["Test Cave · Test Field"], tracked: true, in_view: 0 },
  { id: 11, name: "Coast Moth", genus: "Special", level: 0, souls: 1, need: 10, found_in: [], tracked: true, in_view: 0 },
  { id: 12, name: "Nowhere Moth", genus: "Varian", level: 1, souls: 1, need: 20, found_in: [], tracked: false, in_view: 0 },
];
const GATHER = () => ({
  kinds: [{ key: "metal", name: "Ore" }, { key: "herb", name: "Herbs" }, { key: "monolith", name: "Test Traces" }],
  items: [
    { name: "Test Ore", kind: "metal", icon: "ore.png", points: { 1: spots(0, 5, 6) } },
    { name: "Test Fern", kind: "herb", icon: "fern.png", points: { 1: spots(200, 5, 4), 2: spots(50, 50, 2) } },
    { name: "Test Moss", kind: "herb", icon: "", points: { 1: spots(400, 5, 3) } },
    { name: "Test Trace", kind: "monolith", icon: "", points: { 1: spots(600, 5, 1500) } },
  ],
});

async function open({ app = {}, stored = {}, still = false } = {}) {
  const doc = { on: {}, hidden: false, written: [], addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn), createElement: (t) => new Kind(t, doc), querySelectorAll: (q) => root.querySelectorAll(q), querySelector: (q) => root.querySelector(q) };
  doc.ink = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === "measureText" ? () => ({ width: 10 }) : k === "fillText" ? (words) => doc.written.push([words, t.font]) : () => {}), set: (t, k, v) => ((t[k] = v), true) });
  const root = parse(read("petmap.html"), doc, Kind);
  root.classList.add("in-shell");
  doc.documentElement = root;
  doc.body = doc.activeElement = new Kind("body", doc);
  doc.body.hasAttribute = () => false;
  doc.getElementById = (id) => root.all().find((n) => n.id === id) || assert.fail(`no #${id}`);
  const calls = [];
  const timers = [];
  let fonts;
  const p = { doc, root, calls, win: {}, pets: PETS(), synced: true, character: "Player-A", me: { map: 1, at: [10, 10], exact: true } };
  const answers = {
    appearance: () => ({}),
    pet_map: () => ({ maps: MAPS() }),
    gather_map: GATHER,
    pet_map_me: () => p.me,
    pet_map_image: () => "data:,",
    pet_icon: () => "data:,",
    gather_icon: () => "data:,",
    pet_tracker: () => ({ synced: p.synced, character: p.character, nearest: false, pets: p.pets }),
    set_pet_tracked: ({ id, on }) => ((p.pets.find((x) => x.id === id).tracked = on), null),
    ...app,
  };
  const kept = new Map(Object.entries(stored));
  const session = new Map();
  const store = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) });
  const context = vm.createContext({
    document: doc, console, applyAppearance() {}, localStorage: store(kept), sessionStorage: store(session), structuredClone,
    setTimeout: (fn) => setImmediate(fn), clearTimeout() {}, queueMicrotask, performance: { now: () => 0 },
    setInterval: (fn) => timers.push(fn), requestAnimationFrame: (fn) => (setImmediate(() => fn(10000)), 1), cancelAnimationFrame() {},
    addEventListener: (type, fn) => (p.win[type] = fn), devicePixelRatio: 1, matchMedia: (q) => ({ matches: !!still && q === "(prefers-reduced-motion: reduce)" }),
    ResizeObserver: class { constructor(fn) { p.resized = fn; } observe() {} },
    getComputedStyle: () => ({ fontSize: "14px", fontFamily: "Sora" }),
    Image: class { decode() { return Promise.resolve(); } },
    createImageBitmap: async () => ({ width: 64, height: 64, close() {} }),
    CSS: { escape: String },
    GCInShell: { fonts: new Promise((ok) => (fonts = ok)) },
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
          return structuredClone((await answers[cmd](args || {})) ?? null);
        },
      },
      event: { listen: async () => () => {} },
      window: { getCurrentWindow: () => ({ hide: async () => calls.push(["hide", null]) }) },
    },
  });
  context.window = context;
  for (const f of ["panel.js", "pagekit.js", "petmap.js"]) vm.runInContext(read(f), context, { filename: f });
  await flush();
  const settle = async () => {
    await flush();
    await flush();
  };
  return Object.assign(p, {
    $: doc.getElementById,
    within: (code) => vm.runInContext(code, context),
    settle,
    kept,
    fontsCome: async () => (fonts(), settle()),
    tick: async () => {
      for (const fn of timers) fn();
      await settle();
    },
    text: (id) => doc.getElementById(id).textContent,
    rows: () => doc.getElementById("pets").children,
    row: (words) => doc.getElementById("pets").children.find((r) => r.textContent.includes(words)) || assert.fail(`no row "${words}" in ${doc.getElementById("pets").textContent}`),
    press: async (n) => {
      assert.ok(n, "nothing to press");
      // (A box in a row: the row isn't pressed with it.)
      let stopped = false;
      const e = { target: n, preventDefault() {}, stopPropagation: () => (stopped = true) };
      if (!n.disabled) for (let at = n; at && !stopped; at = at.parentElement) for (const fn of at.on.click || []) fn(e);
      await settle();
    },
    show: (which) => p.press(root.querySelector(`[data-show="${which}"]`)),
    mode: (which) => p.press(root.querySelector(`[data-mode="${which}"]`)),
    search: async (words) => {
      const box = doc.getElementById("search");
      box.value = words;
      box.fire("input");
      await settle();
    },
    // What it asked since last looked at.
    asked: () => calls.splice(0).map(([c, a]) => (a ? `${c} ${JSON.stringify(a)}` : c)),
  });
}

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is ${b}`);

await run({
  async "the pets: how far you've got with each, how many spots there are here, whose they are, and no bracket anywhere"() {
    const p = await open();
    const words = [];
    const look = () => {
      for (const n of p.root.all()) words.push(n.title, n.getAttribute("aria-label"), n.getAttribute("placeholder"), ...n.kids.filter((k) => typeof k === "string"));
    };
    assert.equal(p.$("tabs").textContent, "Test FieldTest CoastTest Void");
    assert.equal(p.text("where"), "You're in Test Field");
    assert.equal(p.$("tabs").children[0].title, "You're here");
    assert.equal(p.text("whose"), "Player-A's pets1 of 6 at level 3");
    assert.equal(p.$("pets-unknown").hidden, true);
    // Those still needed, by name; one of no name says its number where it has room to.
    assert.deepEqual(p.rows().map((r) => r.textContent), ["Another Moth15 of 30 souls4 spots", "Made-up Moth3 of 20 souls27 spots", "Unnamed0 of 10 souls2 spots"]);
    assert.match(p.row("Made-up Moth").title, /^Made-up Moth, Fera\nLevel 1 of 3, 3 of 20 souls\n27 spots on this map\nFound in Test Grove, Test Field; Secret Hollow, Test Field; Far Cliff, Test Coast$/);
    assert.match(p.row("Unnamed").title, /^Unnamed, pet 9\n/);
    assert.equal(p.row("Made-up Moth").all().filter((n) => n.tag === "i" && n.className === "on").length, 1, "its level");
    look();
    await p.show("all");
    assert.equal(p.rows().length, 4);
    const top = p.row("Made-up Crab");
    assert.equal(top.textContent, "Made-up CrabHighest level1 spot");
    assert.ok(top.classList.contains("pm-back"));
    assert.equal(top.querySelector("[data-in-row]").disabled, true, "nothing left to track");
    assert.match(top.querySelector("[data-in-row]").title, /nothing left to track/);
    await p.show("missing");
    assert.deepEqual(p.rows().map((r) => r.dataset.key), ["9"]);
    await p.show("tracked");
    assert.deepEqual(p.rows().map((r) => r.dataset.key), ["10"]);
    assert.equal(p.kept.get("map.petShow"), "tracked");
    look();
    // Every map and side, searched and picked.
    await p.show("needed");
    for (const mode of ["pets", "gather"]) {
      await p.mode(mode);
      for (const tab of [0, 1, 2]) {
        await p.press(p.$("tabs").children[tab]);
        look();
        if (p.rows()[0].dataset.key) await p.press(p.rows().at(-1));
        look();
      }
      await p.search("nothing at all");
      look();
    }
    assert.ok(words.length > 1500);
    for (const w of words) if (w) assert.ok(!/\[|\]/.test(w), w);
  },

  async "a pet picked: its whole name, its souls, the areas with the most, and where else it is; the map goes there, clear of its card"() {
    const p = await open();
    p.asked();
    assert.equal(p.$("areas").hidden, true);
    p.$("areas").box = { left: 100, right: 600, top: 450, bottom: 590, width: 500, height: 140 };
    await p.press(p.row("Made-up Moth"));
    assert.deepEqual(p.asked(), [], "nothing's asked for it");
    assert.equal(p.$("areas").hidden, false);
    const card = p.$("areas");
    assert.match(p.text("areas"), /^Made-up MothFera, level 1Track3 of 20 souls to level 22 in view nowOn Test Field27 spotsTest Grove9Test Marsh7Test Ridge5Test Cave3Test Shore2Outside the named areas1Secret Hollowand 3 moreAlso on Test Coast 12Elsewhere/);
    assert.equal(card.querySelector(".pm-rest").title, "Test Shore 2\nOutside the named areas 1\nSecret Hollow");
    assert.equal(card.querySelector(".pm-tight").title, "Test Coast 12: Far Cliff");
    assert.equal(card.querySelector(".gk-meter").children[0].props["--at"], "15");
    assert.equal(p.row("Made-up Moth").getAttribute("aria-current"), "true");
    // Its spots (0 to 820 across, 0 to 900 down) in the 450 px over the card.
    const { cy, scale } = p.within("view");
    near(scale, Math.min(700 / 806, 450 / 900) * 0.8);
    const y = (at) => (at - cy) * scale + 300;
    assert.ok(y(900) < 450 && y(0) > 0, `${y(0)} to ${y(900)}`);
    // Spots at the picture's lower edge as well: the edge comes up behind the card for them.
    await p.press(p.row("Unnamed"));
    const low = p.within("view");
    assert.ok((980 - low.cy) * low.scale + 300 < 450, `${(980 - low.cy) * low.scale + 300}`);
    // Let go of, the map settles back, to where no more than the picture shows; moved by hand
    // meanwhile, it stays where it was put.
    const lower = () => (1000 - p.within("view.cy")) * p.within("view.scale") + 300;
    assert.ok(lower() < 599);
    await p.press(p.row("Unnamed"));
    near(lower(), 600);
    await p.press(p.row("Unnamed"));
    await p.press(p.$("zoom-in"));
    const put = p.within("view.cy");
    await p.press(p.row("Unnamed"));
    near(p.within("view.cy"), put);
    await p.press(p.row("Made-up Moth"));
    // Beside the map it hides nothing.
    card.box = { left: 800, right: 1100, top: 0, bottom: 300, width: 300, height: 300 };
    assert.equal(p.within("cardFoot()"), 0);
    // Let go of: the card goes, and the keys are on its row again.
    await p.press(card.querySelector('[data-key="let-go"]'));
    assert.deepEqual([card.hidden, card.textContent, p.within("selected"), p.doc.activeElement.dataset.key], [true, "", null, "7"]);
    // One at the highest level, and one of no name.
    await p.show("all");
    await p.press(p.row("Made-up Crab"));
    assert.match(p.text("areas"), /^Made-up CrabNatura, level 3TrackHighest level/);
    assert.equal(card.querySelector('[data-key="track"]').disabled, true);
    await p.press(p.row("Unnamed"));
    assert.match(p.text("areas"), /^Unnamednot summoned, pet 9Track0 of 10 souls to summon it/);
  },

  async "Esc lets go of the pet picked, and its row has the keys; with none it's the launcher's, and a search's first"() {
    const p = await open();
    let kept = 0;
    const esc = (target = p.doc.body) => { kept = 0; p.win.keydown({ key: "Escape", target, stopImmediatePropagation: () => (kept += 1) }); return kept; };
    assert.equal(esc(), 0, "nothing's picked: the page is left");
    await p.press(p.row("Made-up Moth"));
    p.$("search").value = "moth";
    assert.equal(esc(p.$("search")), 0, "the browser clears the search");
    p.$("search").value = "";
    assert.equal(esc(), 1);
    await p.settle();
    assert.equal(p.$("areas").hidden, true);
    assert.ok(p.doc.activeElement === p.row("Made-up Moth"));
    assert.equal(esc(), 0);
  },

  async "with less motion asked for the map is at the pet at once, and doesn't glide there"() {
    for (const still of [false, true]) {
      const p = await open({ still });
      let frames = 0;
      p.within("globalThis").requestAnimationFrame = () => (frames += 1);
      const was = p.within("view.cx");
      p.row("Made-up Moth").click();
      assert.equal(frames > 0, !still);
      assert.equal(p.within("view.cx") !== was, still);
    }
  },

  async "a search looks through every pet; one that's elsewhere is said to be, and picking it goes to its map"() {
    const p = await open();
    await p.search("moth");
    assert.equal(p.text("search-count"), "4 of 6");
    assert.equal(p.$("search-clear").hidden, false);
    assert.match(p.row("Coast Moth").textContent, /1 of 10 soulselsewhere$/);
    await p.press(p.row("Nowhere Moth"));
    assert.match(p.text("areas"), /Where it's found isn't known\./);
    assert.equal(p.within("current().key"), "a");
    p.asked();
    await p.press(p.row("Coast Moth"));
    assert.equal(p.within("current().key"), "b");
    assert.deepEqual(p.asked(), ['pet_map_image {"file":"b.webp"}']);
    assert.match(p.text("areas"), /On Test Coast3 spotsFar Cliff3/);
    await p.press(p.$("tabs").children[0]);
    assert.match(p.text("areas"), /Not on Test Field\.Also on Test Coast 3/);
    await p.press(p.$("search-clear"));
    assert.deepEqual([p.$("search").value, p.text("search-count"), p.$("search-clear").hidden, p.doc.activeElement.id], ["", "", true, "search"]);
  },

  async "what's picked is in sight in the list: picked beside the map, with the search cleared, with other pets listed, on another map; and at a new reading the list stays where it is"() {
    const p = await open();
    const list = p.$("pets");
    p.doc.rowHigh = 40;
    list.box = { left: 0, right: 300, width: 300, top: 100, bottom: 140, height: 40 }; // (one row high)
    list.scrollTop = 0;
    const seen = () => {
      const [b, r] = [list.getBoundingClientRect(), p.rows().find((x) => x.getAttribute("aria-current") === "true").getBoundingClientRect()];
      return r.top >= b.top && r.bottom <= b.bottom;
    };
    // Coast Moth is second on its own map with every pet shown.
    await p.show("all");
    await p.press(p.$("beside").querySelector('[data-key="tracked-11"]'));
    assert.deepEqual([p.within("current().key"), p.rows().map((r) => r.dataset.key), seen()], ["b", ["11", "7"], true]);
    // Found in a search, and the search cleared by its sign, or by hand.
    await p.search("made-up moth");
    await p.press(p.row("Made-up Moth"));
    assert.equal(list.scrollTop, 0);
    await p.press(p.$("search-clear"));
    assert.deepEqual([list.scrollTop, seen()], [40, true]);
    await p.search("made-up moth");
    list.scrollTop = 0;
    await p.search("");
    assert.equal(seen(), true);
    // Another map, and other pets listed.
    list.scrollTop = 0;
    await p.press(p.$("tabs").children[0]);
    assert.deepEqual([p.rows().findIndex((r) => r.dataset.key === "7"), seen()], [1, true]);
    await p.press(p.row("Unnamed"));
    assert.equal(seen(), true);
    list.scrollTop = 0;
    await p.show("needed");
    assert.equal(seen(), true);
    // Read again: someone may be looking elsewhere in it.
    list.scrollTop = 0;
    p.pets[0].souls = 9;
    await p.tick();
    assert.match(p.row("Made-up Moth").textContent, /9 of 20 souls/);
    assert.equal(list.scrollTop, 0);
    // Let go of on its card: the keys go to its row, and it's in sight.
    await p.press(p.$("areas").querySelector('[data-key="let-go"]'));
    assert.deepEqual([p.doc.activeElement.dataset.key, list.scrollTop], ["9", 80]);
  },

  async "a search that doesn't match the pet picked leaves its spots on the map, as its card is open; the list has only what matches"() {
    const p = await open();
    await p.press(p.row("Made-up Moth"));
    await p.search("another");
    assert.deepEqual(p.rows().map((r) => r.dataset.key), ["10"]);
    assert.equal(p.$("areas").hidden, false);
    assert.deepEqual([...p.within("shownPets().map(([id]) => id)")], [7, 10]);
    await p.press(p.$("areas").querySelector('[data-key="let-go"]'));
    assert.deepEqual([...p.within("shownPets().map(([id]) => id)")], [10]);
  },

  async "nothing listed says why, and its button does something about it"() {
    const p = await open({ app: { pet_tracker: () => ({ synced: true, character: null, pets: PETS().map((x) => ({ ...x, level: 3, need: null, tracked: false })) }) } });
    assert.equal(p.text("whose"), "Your pets6 of 6 at level 3");
    const button = () => p.$("pets").querySelector(".gk-btn");
    assert.match(p.text("pets"), /^No pets you still need hereEvery pet on Test Field is at the highest level\.Show all pets$/);
    await p.show("missing");
    assert.match(p.text("pets"), /^No pets here you're missing/);
    await p.show("tracked");
    assert.match(p.text("pets"), /^No tracked pets herePress the pin/);
    assert.match(p.text("beside"), /^TrackedNone yet\./);
    await p.search("crab");
    assert.match(p.text("pets"), /^No pet matchesNot among the ones you track\./);
    await p.press(button());
    assert.equal(p.rows().length, 1);
    assert.equal(p.root.querySelector('[data-show="all"]').getAttribute("aria-checked"), "true");
    await p.press(p.root.querySelector('[data-genus="Natura"]'));
    assert.match(p.text("pets"), /^No pet matchesOne that does is of a genus that's off\./);
    assert.equal(p.kept.get("map.generaOff"), '["Natura"]');
    await p.press(button());
    assert.deepEqual([p.rows().length, p.kept.get("map.generaOff")], [1, "[]"]);
    await p.search("zzz");
    assert.match(p.text("pets"), /^No pet matchesNothing is called that/);
    await p.press(button());
    assert.equal(p.rows().length, 4);
    await p.press(p.$("tabs").children[2]);
    assert.match(p.text("pets"), /^No pets hereNone are known on Test Void\.$/);
    await p.mode("gather");
    assert.match(p.text("pets"), /^Nothing to gather here/);
    assert.equal(p.$("gather-tools").hidden, true);
    await p.press(p.$("tabs").children[0]);
    await p.search("zzz");
    assert.match(p.text("pets"), /^Nothing matches/);
    await p.press(button());
    assert.ok(p.rows().length > 3);
  },

  async "one with no picture has its first letter, and one with no name either"() {
    const p = await open({ app: { pet_icon: () => null } });
    assert.deepEqual(p.rows().map((r) => r.querySelector(".pm-face").textContent), ["A", "M", "?"]);
    await p.press(p.row("Another Moth"));
    assert.match(p.text("areas"), /^AAnother Moth/);
  },

  async "your pets not known yet: said over the list, which is there all the same"() {
    const p = await open({ app: { pet_tracker: () => ({ synced: false, character: null, pets: PETS().map((x) => ({ ...x, level: null, souls: null, need: null, tracked: false })) }) } });
    assert.equal(p.$("pets-unknown").hidden, false);
    assert.equal(p.$("whose").hidden, true);
    assert.equal(p.rows().length, 4, "every one counts as needed");
    assert.match(p.row("Made-up Moth").textContent, /Fera27 spots$/);
    assert.match(p.row("Unnamed").textContent, /Pet 92 spots$/);
    await p.press(p.row("Made-up Moth"));
    assert.match(p.text("areas"), /How far you've got with it isn't known yet\./);
    await p.show("all");
    assert.equal(p.$("pets-unknown").hidden, true);
    // Not said before they've been asked for; said when they can't be read.
    let go;
    const q = await open({ app: { pet_tracker: () => new Promise((ok) => (go = ok)) } });
    assert.equal(q.$("pets-unknown").hidden, true);
    go({ synced: false, character: null, pets: [] });
    await q.settle();
    assert.equal(q.$("pets-unknown").hidden, false);
    const r = await open({ app: { pet_tracker: () => Promise.reject("no") } });
    assert.equal(r.$("pets-unknown").hidden, false);
  },

  async "no maps, and no gathering: said, with nothing to press that does nothing"() {
    const p = await open({ app: { pet_map: () => null } });
    assert.match(p.text("pets"), /^No map data/);
    assert.equal(p.$("pets-unknown").hidden, true, "it isn't known that your pets aren't");
    assert.deepEqual([p.$("map-said").hidden, p.text("map-said"), p.$("map-tools").hidden], [false, "The maps couldn't be read.", true]);
    await p.mode("gather");
    assert.match(p.text("pets"), /^No map data/);
    const q = await open({ app: { gather_map: () => Promise.reject("no") } });
    await q.mode("gather");
    assert.match(q.text("pets"), /^No gathering data/);
    // A map whose picture is on its way says so, and no longer once it's there, or isn't coming.
    let go;
    const r = await open({ app: { pet_map_image: () => new Promise((ok) => (go = ok)) } });
    assert.deepEqual([r.$("map-said").hidden, r.text("map-said")], [false, "Loading the map"]);
    go(null);
    await r.settle();
    assert.equal(r.$("map-said").hidden, true);
  },

  async "tracking: from the row and from the card, and why it can't be is said without taking the card away"() {
    const p = await open();
    p.asked();
    await p.press(p.row("Made-up Moth").querySelector("[data-in-row]"));
    assert.deepEqual(p.asked(), ['set_pet_tracked {"id":7,"on":true}', "pet_tracker"]);
    assert.equal(p.within("selected"), null, "the row isn't picked by it");
    assert.equal(p.row("Made-up Moth").querySelector("[data-in-row]").getAttribute("aria-pressed"), "true");
    assert.match(p.text("beside"), /^TrackedIn the pet tracker widget tooAnother MothOn Test Field15 of 30 soulsCoast MothOn Test Coast1 of 10 soulsMade-up MothOn Test Field3 of 20 souls$/);
    await p.press(p.row("Made-up Moth"));
    const track = () => p.$("areas").querySelector('[data-key="track"]');
    assert.equal(track().textContent, "Tracked");
    track().focus();
    await p.press(track());
    assert.deepEqual(p.asked(), ['set_pet_tracked {"id":7,"on":false}', "pet_tracker"]);
    assert.equal(track().textContent, "Track");
    assert.equal(p.doc.activeElement, track(), "the keys stay on it");
    // A tracked one, picked beside the map.
    await p.press(p.$("beside").querySelector('[data-key="tracked-11"]'));
    assert.deepEqual([p.within("selected"), p.within("current().key")], [11, "b"]);

    const q = await open({ app: { set_pet_tracked: () => Promise.reject("log in to a character first") } });
    await q.press(q.row("Made-up Moth"));
    // (The line that says so takes its room from the list: the row picked, the second, stays in sight.)
    q.doc.rowHigh = 40;
    q.$("pets").box = { left: 0, right: 300, width: 300, top: 100, bottom: 150, height: 50 };
    q.$("pets").scrollTop = 0;
    await q.press(q.$("areas").querySelector('[data-key="track"]'));
    assert.equal(q.$("pets").scrollTop, 30);
    assert.deepEqual([q.$("track-said").hidden, q.text("track-why")], [false, "Not tracked: log in to a character first."]);
    assert.match(q.text("areas"), /^Made-up Moth/);
    await q.press(q.row("Another Moth"));
    assert.equal(q.$("track-said").hidden, true, "it was about the other one");
  },

  async "gathering: a kind over its materials, each shown or hidden, some of a kind, and all of them"() {
    const p = await open();
    p.asked();
    await p.mode("gather");
    assert.deepEqual([...new Set(p.asked())].sort(), ['gather_icon {"file":"fern.png"}', 'gather_icon {"file":"ore.png"}']);
    assert.deepEqual([p.$("pet-filters").hidden, p.$("gather-tools").hidden, p.$("search").placeholder], [true, false, "Search a material"]);
    assert.deepEqual(p.rows().map((r) => r.textContent), ["Test Ore6", "Herbs7", "Test Fern4", "TTest Moss3", "TTest Trace1,500"], "a kind of one has no row of its own");
    const ticks = () => p.rows().map((r) => r.querySelector(".gk-check").getAttribute("aria-checked")).join(" ");
    assert.equal(ticks(), "true true true true false", "the collectables start hidden");
    assert.equal(p.text("gather-count"), "3 of 4 shown");
    assert.match(p.text("beside"), /^Most to gatherOf what's shownTest Grove6Test Marsh4Test Ridge3$/);
    await p.press(p.row("Test Fern").querySelector(".gk-check"));
    assert.equal(ticks(), "true mixed false true false");
    assert.equal(p.within("picked"), null, "its box doesn't pick it");
    await p.press(p.row("Herbs"));
    assert.equal(ticks(), "true true true true false");
    await p.press(p.$("gather-hide"));
    assert.equal(ticks(), "false false false false false");
    assert.deepEqual([p.$("gather-hide").disabled, p.$("gather-show").disabled], [true, false]);
    assert.equal(p.within("shownItems().length"), 0);
    assert.equal(p.text("beside"), "Most to gatherNothing is shown. Tick a material to see where there's most of it.");
    await p.press(p.$("gather-show"));
    assert.equal(ticks(), "true true true true true");
    assert.equal(p.kept.get("map.hidden"), "[]");
    // Only what the search lets through.
    await p.search("herb");
    assert.equal(p.text("search-count"), "2 of 4");
    await p.press(p.$("gather-hide"));
    await p.search("");
    assert.equal(ticks(), "true false false false true");
    await p.press(p.row("Test Trace"));
    assert.match(p.text("areas"), /^TTest TraceTest Traces, 1,500 spotsMost inTest Shore100Test Cave50Outside the named areas1,350$/);
    assert.equal(p.text("beside"), "", "what's picked has the room");
    // Nothing here at all, and what's shown in no area with a name.
    await p.press(p.$("tabs").children[2]);
    assert.equal(p.text("beside"), "Most to gatherNo spots are known on Test Void.");
    await p.press(p.$("tabs").children[0]);
    await p.press(p.row("Test Trace")); // let go of
    p.within('data.maps[0].zones = []; areasCache.clear(); drawList()');
    assert.equal(p.text("beside"), "Most to gatherWhat's shown is in none of the named areas.");
    // Hidden, but picked: it shows.
    await p.press(p.row("Test Fern"));
    assert.ok(p.within("shownItems().map(([n]) => n)").includes("Test Fern"));
  },

  async "Tab comes to the list once, to the row gone to last; the arrows go from row to row, Enter picks; a new reading leaves the keys where they are"() {
    const p = await open();
    const stops = () => p.rows().filter((r) => r.tabIndex === 0).map((r) => r.dataset.key);
    assert.deepEqual(stops(), ["10"]);
    assert.deepEqual(p.rows().map((r) => r.querySelector("[data-in-row]").tabIndex), [0, -1, -1]);
    const key = async (k) => (p.doc.activeElement.fire("keydown", { key: k }), p.settle());
    p.rows()[0].focus();
    await key("ArrowDown");
    assert.equal(p.doc.activeElement.dataset.key, "7");
    assert.deepEqual([stops(), p.within("selected")], [["7"], null]);
    await key("Enter");
    assert.deepEqual([p.within("selected"), p.doc.activeElement.dataset.key, stops()], [7, "7", ["7"]]);
    p.pets[0].souls = 4;
    const was = p.doc.activeElement;
    await p.tick();
    assert.match(p.row("Made-up Moth").textContent, /4 of 20 souls/);
    assert.notEqual(p.doc.activeElement, was);
    assert.equal(p.doc.activeElement.dataset.key, "7");
    // One picked on the map is where Tab comes to, and still is at the next reading.
    // (A press on the map takes the keys from the list, as the browser does it.)
    p.doc.activeElement = p.doc.body;
    p.within("pick(9)");
    assert.deepEqual(stops(), ["9"]);
    p.pets[0].souls = 5;
    await p.tick();
    assert.match(p.row("Made-up Moth").textContent, /5 of 20 souls/);
    assert.deepEqual([p.within("selected"), stops()], [9, ["9"]]);
    // The maps by the arrows: opened, and the keys on the one opened.
    p.$("tabs").children[0].focus();
    await key("ArrowRight");
    assert.deepEqual([p.within("current().key"), p.doc.activeElement.textContent], ["b", "Test Coast"]);
  },

  async "a press isn't lost to a new reading: the list waits till it's let go"() {
    const p = await open();
    const row = p.row("Made-up Moth");
    row.closest = (q) => (q.includes(".gk-item") ? row : null);
    for (const fn of p.doc.on.pointerdown) fn({ target: row });
    p.pets[0].souls = 5;
    await p.tick();
    assert.ok(p.rows().includes(row), "still the row that's pressed");
    for (const fn of p.doc.on.pointerup) fn({ target: row });
    await p.settle();
    assert.match(p.row("Made-up Moth").textContent, /5 of 20 souls/);
  },

  async "nearer, further and the whole map by buttons; the whole map stays whole as its place changes, one zoomed doesn't"() {
    const p = await open();
    const at = p.within("({ ...view })");
    assert.equal(p.within("whole"), true);
    await p.press(p.$("zoom-in"));
    near(p.within("view.scale"), at.scale * 1.6);
    near(p.within("view.cx"), at.cx);
    p.$("map").clientWidth = p.$("map").clientHeight = 1000;
    p.resized();
    near(p.within("view.scale"), at.scale * 1.6);
    await p.press(p.$("zoom-out"));
    near(p.within("view.scale"), at.scale);
    await p.press(p.$("whole"));
    const whole = p.within("view.scale");
    p.$("map").clientWidth = p.$("map").clientHeight = 500;
    p.resized();
    near(p.within("view.scale"), whole / 2);
    for (let i = 0; i < 30; i++) await p.press(p.$("zoom-in"));
    near(p.within("view.scale"), 20); // no nearer than the wheel goes
  },

  async "what's written on the map is written again once the launcher's fonts are there"() {
    const p = await open();
    assert.ok(p.doc.written.some(([w, font]) => w === "Test Grove" && /px Sora$/.test(font)));
    assert.ok(p.doc.written.some(([w]) => w === "you"));
    p.doc.written.length = 0;
    await p.tick();
    assert.equal(p.doc.written.length, 0, "standing still, nothing");
    await p.fontsCome();
    assert.ok(p.doc.written.some(([w]) => w === "Test Grove"));
  },

  "the sheet: nothing blurred over the map, and nothing named by an id's old look"() {
    const css = read("petmap.css").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.match(css, /html\.in-shell\.kit \.pm-map \{[^}]*background: var\(--solid\); backdrop-filter: none;/);
    // A tracked pet's pin differs by its frame and ground (the kit's, for any button that's
    // pressed); the card has the whole name.
    const kit = read("pagekit.css").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.match(kit, /html\.kit \.gk-btn\.square\.quiet\[aria-pressed="true"\] \{ border-color: var\(--mark\); background: var\(--picked\); color: var\(--mark\); \}/);
    assert.match(css, /html\.in-shell \.pm-name \{[^}]*white-space: normal;/);
    assert.ok(!/line-through|#tabs|#pets|var\(--(muted|faint|line|dense|mono)\b/.test(css));
  },
});
