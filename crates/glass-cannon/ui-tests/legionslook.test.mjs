// What the legions page draws (ui/legions.html, .js): every state's words, what can be sorted
// and picked in it, and that nothing of that asks a site. What it asks for and when is held by
// worldpages.test.mjs. Made-up legions only: node legionslook.test.mjs (exits non-zero on a
// failure).
import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

const SERVERS = [[2503, "Testholm", "Asia", "Asmodian"], [2504, "Otherholm", "Asia", "Asmodian"], [1501, "Lightholm", "Asia", "Elyos"], [2301, "Farholm", "Europe", "Asmodian"]].map(([id, name, region, side]) => ({ id, name, region, side }));
const LEGIONS = [
  { name: "Teapot", members: 20, combat_power: 7_000_000 },
  { name: "Pancake", members: 12, combat_power: 9_000_000 },
  { name: "Night Shift", members: 30, combat_power: 3_000_000 },
  { name: "Two Of Us", members: 2, combat_power: 2_000_000 },
];
const MEMBERS = [
  { name: "Player-A", class: "Cleric", combat_power: 900_000, level: 45, gear_score: 3100, updated: "31 minutes ago" },
  { name: "Player-B[Siel]", class: "Ranger", combat_power: 800_000, level: 44, gear_score: 3300, updated: "2 hours ago" },
  { name: "Player-C", class: "Cleric", combat_power: 1_200_000, level: 45, gear_score: 3000, updated: "5 minutes ago" },
  { name: "", class: "", combat_power: 0, level: 0, gear_score: 0, updated: "" },
];
const CENSUS = SERVERS.map((s, i) => ({ ...s, characters: 1000 * (i + 1), strongest: i === 1 ? "" : "Pancake" }));

// The page around its own markup, in the launcher, shown. `app`: the answers by command, or a
// function of what's asked (one that throws: the app's refusal).
async function open(app = {}) {
  const doc = { on: {}, hidden: false, addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn), createElement: (t) => new Node(t, doc) };
  const root = parse(read("legions.html"), doc);
  root.classList.add("in-shell");
  doc.documentElement = root;
  doc.body = doc.activeElement = new Node("body", doc);
  doc.body.hasAttribute = () => false;
  doc.getElementById = (id) => root.all().find((n) => n.id === id) || assert.fail(`no #${id}`);
  const heard = {};
  const calls = [];
  const opened = [];
  const later = [];
  // (`narrow`: the panel is under the width where legions.css puts class and age under the name.)
  const p = { doc, root, calls, opened, from: "aion2index", inspect: true, enabled: true, yours: 2503, narrow: false };
  const sizes = [];
  const answers = {
    legions_setup: () => ({ enabled: p.enabled, showing: true, members_from: p.from, sources: ["kisk", "aion2index"], inspect: p.inspect, your_server: p.yours, servers: SERVERS }),
    legions_list: () => LEGIONS,
    legions_servers: () => CENSUS,
    legions_members: ({ source }) => ({ source: source || p.from, rows: (source || p.from) === "kisk" ? MEMBERS.map((m) => ({ ...m, level: 0, gear_score: 0, updated: "" })) : MEMBERS }),
    set_legion_members: ({ source }) => p.hears("legions-source", (p.from = source)),
    ...app,
  };
  const store = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  };
  const context = vm.createContext({
    document: doc, console, applyAppearance() {}, localStorage: store(), sessionStorage: store(),
    setTimeout: (fn) => later.push(fn), clearTimeout() {}, queueMicrotask,
    addEventListener() {},
    getComputedStyle: (n) => ({ scrollPaddingTop: n && n.id === "view" ? "28px" : "auto", getPropertyValue: (k) => (k === "--under" && p.narrow ? " 1" : "") }),
    ResizeObserver: class { constructor(fn) { sizes.push(fn); } observe() {} },
    GCInShell: { settings: (tab) => opened.push(tab) },
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
          const a = answers[cmd];
          const given = typeof a === "function" ? await a(args || {}) : a;
          return given === undefined ? null : JSON.parse(JSON.stringify(given));
        },
      },
      event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) },
      window: { getCurrentWindow: () => ({ hide: async () => {} }) },
    },
  });
  context.window = vm.runInContext("globalThis", context);
  for (const f of ["panel.js", "pagekit.js", "legions.js"]) vm.runInContext(read(f), context, { filename: f });
  await flush();
  Object.assign(p, {
    $: doc.getElementById,
    text: (id) => doc.getElementById(id).textContent,
    hears: async (name, payload) => {
      for (const fn of heard[name] || []) fn({ payload });
      await flush();
    },
    // What it has asked a site for since it was last looked at.
    online: () => calls.splice(0).filter(([c]) => /^legions_(list|servers|members)$/.test(c)).map(([c, a]) => [c, ...(a.server ? [a.server] : []), ...(a.legion ? [a.legion] : []), ...(a.fresh ? ["fresh"] : [])].join(" ")),
    // The button (in a part of the page) that says these words, clicked.
    click: async (id, words) => {
      const all = doc.getElementById(id).all().filter((n) => n.tag === "button");
      const b = all.find((n) => n.textContent === words) || all.find((n) => n.textContent.includes(words)) || assert.fail(`#${id} has no button ${words}: ${all.map((n) => n.textContent)}`);
      b.click();
      await flush();
      return b;
    },
    pick: (name) => p.click("list", name),
    // The members' rows, by their names; and by which column they're sorted.
    names: () => p.$("members").querySelectorAll(".lg-member").map((r) => r.children[0].children[0].textContent),
    marked: () => p.$("members").querySelectorAll("th").filter((h) => !["none", null].includes(h.getAttribute("aria-sort"))).map((h) => `${h.textContent} ${h.getAttribute("aria-sort")}`),
    seen: (id) => {
      for (let n = doc.getElementById(id); n; n = n.parentElement) if (n.hidden) return false;
      return true;
    },
    // The panel's width, changed.
    sized: (narrow) => ((p.narrow = narrow), sizes.forEach((fn) => fn())),
    // What the keyboard is on: its name; "" once that's gone.
    at: () => {
      const a = doc.activeElement;
      for (let n = a; n; n = n.parentElement) if (n.hidden) return "";
      return a.isConnected ? a.dataset.key || a.id || a.textContent : "";
    },
    press: (n) => doc.on.pointerdown.forEach((fn) => fn({ target: n })),
    letGo: async () => {
      doc.on.pointerup.forEach((fn) => fn({}));
      later.splice(0).forEach((fn) => fn());
      await flush();
    },
    // No bracket round any word or in any title, but in a name that has its own.
    well: () => {
      let n = 0;
      for (const e of root.all()) for (const t of [e.title, e.getAttribute("aria-label"), e.getAttribute("placeholder"), ...e.kids.filter((k) => typeof k === "string")]) if (t) (n += 1), assert.ok(!/\[[^\]]*\]/.test(String(t).replaceAll("Player-B[Siel]", "")), t);
      return n;
    },
  });
  return p;
}

const held = () => {
  let go;
  const gate = new Promise((ok) => (go = ok));
  return [gate, async () => (go(), flush())];
};

await run({
  async "a server's legions, by combat power, and the server at a glance, with nothing asked for it"() {
    const p = await open();
    assert.deepEqual(p.online(), ["legions_list 2503"]);
    assert.equal(p.text("crumbs"), "All serversAsiaTestholmAsmodianYour server");
    assert.equal(p.text("list"), "1Pancake129.00M2Teapot207.00M3Night Shift303.00M4Two Of Us22.00M");
    assert.equal(p.text("count"), "4 legions");
    assert.equal(p.$("count").title, "64 members in them, seen in the last 30 days");
    assert.match(p.text("legion"), /^Pick a legionWho's in it shows here, read from aion2index\.com as you pick it\.$/);
    assert.match(p.text("members"), /^At a glanceTestholm4Legionsby kisk\.app64Membersin all of them328\.1KCombat powerper member/);
    // (Two are too few for an average that says anything.)
    assert.match(p.text("members"), /Most membersNight Shift30Teapot20Pancake12Two Of Us2Best averagepower, 10 members or morePancake750\.0KTeapot350\.0KNight Shift100\.0K$/);
    assert.ok(!p.seen("makeup") && !p.seen("classes") && !p.seen("empty") && !p.seen("old"));
    // How big each is beside the strongest.
    assert.deepEqual(p.$("list").querySelectorAll(".lg-share").map((m) => Math.round(m.children[0].props["--at"])), [100, 78, 33, 22]);
    assert.deepEqual(p.online(), []);
    assert.ok(p.well() > 60);
    // A row of it picks as one of the list does.
    await p.click("members", "Night Shift");
    assert.deepEqual(p.online(), ["legions_members 2503 Night Shift"]);
    assert.match(p.text("legion"), /^3rd of 4by combat powerNight Shift/);
  },

  async "the legion picked: its place, whose count each figure is, and its members in their columns"() {
    const p = await open();
    await p.pick("Teapot");
    assert.equal(p.text("legion"), "2nd of 4by combat powerTeapotOpen its page20Membersby kisk.app7.00MCombat powerall together4Listed hereby aion2index.com");
    const heads = p.$("members").querySelectorAll("th").map((h) => h.textContent);
    assert.deepEqual(heads, ["Character", "Class", "Lv", "Gear", "Power", "Read", ""]);
    assert.deepEqual(p.names(), ["Player-C", "Player-A", "Player-B[Siel]", "Unnamed"]);
    const cells = p.$("members").querySelectorAll(".lg-member").map((r) => r.children.slice(1, 6).map((c) => c.textContent).join(" "));
    assert.deepEqual(cells, ["Cleric 45 3,000 1,200,000 5m ago", "Cleric 45 3,100 900,000 31m ago", "Ranger 44 3,300 800,000 2h ago", "– – – – –"]);
    assert.match(p.text("members"), /4 read by aion2index\.com\. Someone joins its list when it reads them\.$/);
    assert.deepEqual(p.$("list").querySelectorAll(".lg-row").map((r) => r.getAttribute("aria-current")), ["false", "true", "false", "false"]);
    // What it's made of, where there's room for that.
    assert.equal(p.text("makeup"), "Classesof the 4 listedClassCountAverageCleric21.05MClass not known1–Ranger1800.0KA member has966.7KCombat poweron average900.0KCombat powerin the middle3,133Gear scoreon average3,300Gear scoreat the most");
    p.well();
    // Clicked again, it's let go.
    await p.pick("Teapot");
    assert.match(p.text("legion"), /^Pick a legion/);
    assert.ok(!p.seen("makeup"));
  },

  async "kisk's members have fewer columns, and one that's gone from them doesn't go on sorting"() {
    const p = await open();
    await p.pick("Teapot");
    assert.deepEqual(p.marked(), ["Power descending"]);
    await p.click("members", "Gear");
    assert.deepEqual([p.names(), p.marked()], [["Player-B[Siel]", "Player-A", "Player-C", "Unnamed"], ["Gear descending"]]);
    await p.click("members", "Gear");
    assert.deepEqual([p.names(), p.marked()], [["Player-C", "Player-A", "Player-B[Siel]", "Unnamed"], ["Gear ascending"]], "what isn't known last either way round");
    await p.click("members", "Read");
    assert.deepEqual(p.names(), ["Player-C", "Player-A", "Player-B[Siel]", "Unnamed"], "the one read last first");
    await p.click("members", "Character");
    assert.deepEqual([p.names(), p.marked()], [["Player-A", "Player-B[Siel]", "Player-C", "Unnamed"], ["Character ascending"]]);
    await p.click("members", "Lv");
    p.online();
    await p.click("source", "kisk");
    assert.deepEqual(p.online(), ["legions_members 2503 Teapot"], "read again from the other site, and nothing else");
    assert.deepEqual(p.$("members").querySelectorAll("th").map((h) => h.textContent), ["Character", "Class", "Power", ""]);
    assert.deepEqual([p.names()[0], p.marked()], ["Player-C", ["Power descending"]]);
    assert.match(p.text("legion"), /4Listed hereby kisk\.app$/);
    assert.match(p.text("credit"), /^Legions and members from kisk\.app/);
    assert.equal(p.text("site"), "Open on kisk.app");
    p.well();
  },

  async "its classes are filters: one, several, none, and another legion begins with everyone"() {
    const p = await open();
    await p.pick("Teapot");
    p.online();
    assert.equal(p.text("classes"), "Cleric2Class not known1Ranger1");
    await p.click("classes", "Cleric2");
    assert.deepEqual(p.names(), ["Player-C", "Player-A"]);
    assert.match(p.text("members"), /Showing 2 of 4\. 4 read by/);
    // (The same from the wide window's rows.)
    await p.click("makeup", "Ranger");
    assert.deepEqual(p.names(), ["Player-C", "Player-A", "Player-B[Siel]"]);
    assert.deepEqual(p.$("classes").children.map((b) => b.getAttribute("aria-pressed")), ["true", "false", "true"]);
    await p.click("classes", "Cleric2");
    await p.click("classes", "Ranger1");
    assert.equal(p.names().length, 4);
    await p.click("classes", "Ranger1");
    assert.deepEqual(p.online(), []);
    await p.pick("Pancake");
    assert.equal(p.names().length, 4);
  },

  async "the list sorts by a head, a search keeps its places, and one that finds nothing can be cleared"() {
    const p = await open();
    p.online();
    await p.click("cols", "Members");
    assert.match(p.text("list"), /^1Night Shift[^]*2Teapot[^]*3Pancake/);
    await p.click("cols", "Legion");
    assert.match(p.text("list"), /^1Night Shift[^]*2Pancake[^]*3Teapot/);
    assert.deepEqual(p.$("cols").children.map((h) => h.getAttribute("aria-sort")), [null, "ascending", "none", "none"]);
    const search = (words) => ((p.$("filter").value = words), p.$("filter").fire("input"));
    search("tea");
    assert.equal(p.text("list"), "3Teapot207.00M");
    assert.equal(p.text("count"), "1 of 4 legions");
    search("zzz");
    assert.equal(p.text("empty"), "Nothing matchesNo legion with “zzz” in its name.Clear search");
    assert.ok(!p.seen("view") && p.seen("tools") && p.seen("pane"));
    await p.click("empty", "Clear search");
    assert.ok(p.seen("view") && !p.seen("empty"));
    assert.equal(p.$("filter").value, "");
    assert.deepEqual(p.online(), []);
  },

  async "every server: by region, yours first in it, each with its side; a click shows its legions"() {
    const p = await open();
    p.online();
    await p.click("crumbs", "All servers");
    assert.deepEqual(p.online(), ["legions_servers"]);
    assert.equal(p.text("crumbs"), "All serversYour server: Testholm");
    assert.equal(p.text("count"), "4 servers");
    assert.ok(!p.seen("pane") && !p.seen("cols") && !p.seen("makeup"));
    assert.equal(p.text("list"), "Asia6,000 characters seenTestholmYour serverStrongest: PancakeAsmodian1,000LightholmStrongest: PancakeElyos3,000OtherholmAsmodian2,000Europe4,000 characters seenFarholmStrongest: PancakeAsmodian4,000");
    p.$("filter").value = "euro";
    p.$("filter").fire("input");
    assert.equal(p.text("count"), "1 of 4 servers");
    p.well();
    await p.click("list", "Farholm");
    assert.deepEqual(p.online(), ["legions_list 2301"]);
    assert.equal(p.text("crumbs"), "All serversEuropeFarholmAsmodianYour server: Testholm");
    await p.click("crumbs", "Your server");
    assert.deepEqual(p.online(), ["legions_list 2503"]);
  },

  async "a list on its way, one that couldn't be read, an older one that stands, and none"() {
    let refuse = "";
    let answer = LEGIONS;
    let gate = null;
    const p = await open({ legions_list: async () => {
      if (gate) await gate;
      if (refuse) throw refuse;
      return answer;
    } });
    // Asked again, refused: the older one stands under it.
    refuse = "kisk.app is asking us to slow down: try again in a minute";
    p.$("again").click();
    await flush();
    assert.ok(p.seen("old") && p.seen("view") && p.seen("pane"));
    assert.equal(p.text("old"), "kisk.app is asking us to slow down: try again in a minute. Showing the list as last read.");
    // Another server's, refused: there's none to show.
    refuse = "couldn't reach kisk.app";
    await p.click("crumbs", "All servers");
    await p.click("list", "Otherholm");
    assert.equal(p.text("empty"), "Couldn't read the legionsCouldn't reach kisk.app.Try again");
    assert.ok(!p.seen("old") && !p.seen("tools") && !p.seen("view") && !p.seen("pane"));
    p.well();
    p.online();
    let go;
    [gate, go] = held();
    refuse = "";
    await p.click("empty", "Try again");
    assert.deepEqual(p.online(), ["legions_list 2504 fresh"]);
    assert.equal(p.text("empty"), "Asking kisk.app for the legions");
    assert.equal(p.$("again").disabled, true);
    assert.ok(p.seen("pane"), "both panels stand while one waits");
    answer = [];
    await go();
    assert.match(p.text("empty"), /^No legions here latelykisk\.app's census has none for this server/);
    assert.ok(!p.seen("pane"));
    assert.equal(p.$("again").disabled, false);
  },

  async "switched off, it says where the switch is and leads there; on again, it lists"() {
    const p = await open();
    p.enabled = false;
    await p.hears("legions-changed", false);
    assert.equal(p.text("crumbs"), "Legions");
    assert.match(p.text("empty"), /^Legion lists are off[^]*The switch is in Settings, General, Legion lists\.Open settings$/);
    assert.ok(!p.seen("tools") && !p.seen("view") && !p.seen("pane"));
    assert.deepEqual([p.$("filter").disabled, p.$("again").disabled, p.$("site").disabled], [true, true, true]);
    await p.click("empty", "Open settings");
    assert.deepEqual(p.opened, ["general"]);
    p.well();
    p.online();
    p.enabled = true;
    await p.hears("legions-changed", true);
    assert.deepEqual(p.online(), ["legions_list 2503"]);
    assert.ok(p.seen("view") && !p.seen("empty"));
  },

  async "members on their way, not to be read, and none"() {
    let refuse = "aion2index.com has no legion of that name there";
    const [gate, go] = held();
    let wait = gate;
    const p = await open({ legions_members: async () => {
      await wait;
      if (refuse) throw refuse;
      return { source: "aion2index", rows: [] };
    } });
    await p.pick("Teapot");
    assert.equal(p.text("members"), "Asking aion2index.com for its members");
    assert.match(p.text("legion"), /^2nd of 4by combat powerTeapotOpen its page20Members/);
    await go();
    assert.equal(p.text("members"), "Couldn't read its membersaion2index.com has no legion of that name there.Try again");
    p.well();
    p.online();
    refuse = "";
    wait = null;
    await p.click("members", "Try again");
    assert.deepEqual(p.online(), ["legions_members 2503 Teapot fresh"]);
    assert.match(p.text("members"), /^No members listedaion2index\.com hasn't read anyone in it yet/);
    assert.ok(!p.seen("classes") && !p.seen("makeup"));
  },

  async "a legion kisk doesn't list: said, and read from the other site by your click; or at the list's end"() {
    const p = await open();
    p.from = "kisk";
    await p.hears("legions-open", { server: 2503, legion: "Not There" });
    assert.match(p.text("list"), /^Not There isn't in kisk\.app's census for this server[^]*Read its members from aion2index\.com1Pancake/);
    p.online();
    p.calls.length = 0;
    await p.click("list", "Read its members");
    assert.deepEqual(p.calls.filter(([c]) => c === "legions_members").map(([, a]) => [a.legion, a.source]), [["Not There", "aion2index"]]);
    assert.match(p.text("list"), /^1Pancake[^]*–Not There$/);
    assert.match(p.text("legion"), /^Not listedkisk\.app's census doesn't have it: read from aion2index\.comNot ThereOpen its page4Listed hereby aion2index\.com$/);
    assert.equal(p.text("count"), "4 legions", "kisk's own");
    p.well();
  },

  async "a class goes by the app's name wherever it's written; what's sent has the site's"() {
    const rows = [{ ...MEMBERS[0], class: "Spiritmaster" }, { ...MEMBERS[2], class: "Fighter" }, { ...MEMBERS[1], class: "Chanter" }];
    const p = await open({ legions_members: { source: "aion2index", rows } });
    await p.pick("Teapot");
    for (const id of ["members", "classes", "makeup"]) {
      assert.match(p.text(id), /Elementalist/, id);
      assert.match(p.text(id), /Brawler/, id);
      assert.ok(!/Spiritmaster|Fighter/.test(p.text(id) + p.$(id).all().map((n) => n.title).join()), id);
    }
    await p.click("members", "Class");
    assert.deepEqual(p.names(), ["Player-C", "Player-B[Siel]", "Player-A"], "in the order of the names shown");
    await p.click("classes", "Elementalist");
    assert.deepEqual(p.names(), ["Player-A"]);
    p.calls.length = 0;
    p.$("members").querySelector(".lg-eye").click();
    await flush();
    assert.equal(p.calls[0][1].hint.class, "Spiritmaster");
  },

  async "before the app has said where it stands, or if it won't, the head has its words all the same"() {
    const p = await open({ legions_setup: () => { throw "made up"; } });
    assert.deepEqual([p.text("crumbs"), p.text("site"), p.text("credit")], ["Legions", "Open on kisk.app", "Legions and members from kisk.app, seen in the last 30 days."]);
  },

  async "the eye: what the row says goes along; looked up ahead from it alone; none for one with no name, or with lookups off"() {
    const p = await open();
    await p.pick("Teapot");
    const eyes = () => p.$("members").querySelectorAll(".lg-eye");
    assert.deepEqual(eyes().map((e) => [e.dataset.look, e.dataset.lookServer]), [["Player-C", "2503"], ["Player-A", "2503"], ["Player-B[Siel]", "2503"]]);
    assert.equal(p.root.querySelectorAll("[data-look]").length, 3);
    p.calls.length = 0;
    eyes()[1].click();
    await flush();
    assert.deepEqual(p.calls, [["open_inspect", { name: "Player-A", server: 2503, hint: { class: "Cleric", level: 45, gear_score: 3100, combat_power: 900000, legion: "Teapot" } }]]);
    p.inspect = false;
    await p.hears("inspect-changed", false);
    assert.equal(eyes().length, 0);
    assert.match(p.text("members"), /Character lookups are off, so there's no eye to open one with\. The switch is in Settings, General\.Open settings$/);
  },

  async "the sites' own pages: the list's at the top, the legion's by its name"() {
    const p = await open();
    await p.pick("Teapot");
    p.calls.length = 0;
    assert.equal(p.text("site"), "Open on aion2index.com");
    p.$("site").click();
    await p.click("legion", "Open its page");
    await p.click("source", "kisk");
    p.$("site").click();
    await p.click("legion", "Open its page");
    assert.deepEqual(p.calls.filter(([c]) => c.startsWith("open_")), [
      ["open_aion2index_servers", { server: 2503 }],
      ["open_aion2index", { server: 2503, class: null, page: 1, legion: "Teapot" }],
      ["open_kisk", { server: 2503, legion: null }],
      ["open_kisk", { server: 2503, legion: "Teapot" }],
    ]);
  },

  async "where members are read from: one of two, gone to by the arrows but picked by Enter or a click only"() {
    const p = await open();
    const box = p.$("source");
    assert.deepEqual(box.children.map((b) => [b.textContent, b.getAttribute("role"), b.getAttribute("aria-checked")]), [["kisk", "radio", "false"], ["aion2index", "radio", "true"]]);
    p.calls.length = 0;
    box.children[1].focus();
    box.children[1].fire("keydown", { key: "ArrowRight" });
    assert.equal(p.doc.activeElement.textContent, "kisk");
    await p.click("source", "aion2index");
    assert.deepEqual(p.calls, [], "neither going there nor the one it is asks anything");
    await p.click("source", "kisk");
    assert.deepEqual(p.calls.map(([c, a]) => [c, a]), [["set_legion_members", { source: "kisk" }]]);
  },

  async "a row pressed as the members come isn't put away under the pointer, and the keys stay where they were"() {
    const [gate, go] = held();
    const p = await open({ legions_members: async () => (await gate, { source: "aion2index", rows: MEMBERS }) });
    const row = await p.pick("Teapot");
    const now = () => p.$("list").querySelectorAll(".lg-row")[1];
    // (By ===: said by assert.equal, a whole page would be written out.)
    assert.ok(now() !== row);
    now().focus();
    const [at, head] = [now(), p.$("legion").querySelector(".lg-out")];
    p.press(head);
    await go();
    assert.ok(p.$("legion").querySelector(".lg-out") === head, "not while it's pressed");
    await p.letGo();
    assert.equal(p.names().length, 4);
    assert.ok(now() === at, "the list is as it was");
    // Drawn again by a click in it, the place is kept by the legion's name.
    await p.click("cols", "Legion");
    assert.equal(p.doc.activeElement.dataset.key, "legion:Teapot");
    assert.ok(p.doc.activeElement.isConnected);
  },

  async "class and age with no column of their own stand beside the name's head: sorted by them, it's still said"() {
    assert.match(read("legions.css"), /@container pane \(max-width: 44rem\) \{[^@]*\.lg-pane > \.gk-scroll \{ --under: 1; \}[^@]*\.lg-table\.wide \.lg-c-class \{ display: none; \}[^@]*\.lg-c-updated \{ display: none; \}/, "the script goes by what the sheet hides");
    const p = await open();
    const heads = () => p.$("members").querySelectorAll("[aria-sort]").map((h) => h.textContent + ({ ascending: " up", descending: " down" }[h.getAttribute("aria-sort")] || ""));
    await p.pick("Teapot");
    await p.click("members", "Class");
    assert.deepEqual(heads(), ["Character", "Class up", "Lv", "Gear", "Power", "Read"]);
    assert.deepEqual(p.names(), ["Player-C", "Player-A", "Player-B[Siel]", "Unnamed"]);
    p.online();
    p.sized(true);
    assert.deepEqual(heads(), ["Character", "Class up", "Read", "Lv", "Gear", "Power"]);
    assert.deepEqual(p.$("members").querySelectorAll("th").map((h) => h.textContent), ["CharacterClassRead", "Lv", "Gear", "Power", ""]);
    assert.equal(p.$("members").querySelector(".lg-member").textContent, "Player-CCleric, 5m ago453,0001,200,000", "each said once");
    assert.deepEqual(p.names(), ["Player-C", "Player-A", "Player-B[Siel]", "Unnamed"]);
    await p.click("members", "Read");
    await p.click("members", "Read");
    assert.deepEqual([heads(), p.names()], [["Character", "Class", "Read down", "Lv", "Gear", "Power"], ["Player-B[Siel]", "Player-A", "Player-C", "Unnamed"]]);
    // (Drawn again only when that changes: any width goes by here.)
    const row = p.$("members").querySelector(".lg-member");
    p.sized(true);
    assert.ok(p.$("members").querySelector(".lg-member") === row);
    p.sized(false);
    assert.deepEqual(heads(), ["Character", "Class", "Lv", "Gear", "Power", "Read down"]);
    // kisk's members have a column for their class at any width.
    p.sized(true);
    await p.click("source", "kisk");
    assert.deepEqual(heads(), ["Character", "Class", "Power down"]);
    p.well();
  },

  async "the keyboard's place is kept where what it was on goes: a glance, a server, Try again, the arrow"() {
    let refuse = "";
    let wait = null;
    const answer = (what) => async () => {
      if (wait) await wait;
      if (refuse) throw refuse;
      return what;
    };
    const p = await open({ legions_list: answer(LEGIONS), legions_members: answer({ source: "aion2index", rows: MEMBERS }) });
    const press = (id, words) => {
      const b = p.$(id).all().find((n) => n.tag === "button" && n.textContent.startsWith(words));
      b.focus();
      b.click();
      return flush();
    };
    await press("members", "Night Shift");
    assert.equal(p.at(), "legion:Night Shift", "its row in the list");
    await press("crumbs", "All servers");
    // While it's read there's nothing to be on.
    let go;
    [wait, go] = held();
    await press("list", "Otherholm");
    assert.equal(p.at(), "");
    await go();
    wait = null;
    assert.equal(p.at(), "legion:Pancake");
    refuse = "couldn't reach it";
    await press("list", "2Teapot");
    await press("members", "Try again");
    assert.equal(p.at(), "again");
    assert.ok(p.$("members").contains(p.doc.activeElement));
    refuse = "";
    await press("members", "Try again");
    assert.equal(p.at(), "sort:name");
    refuse = "couldn't reach it";
    await press("crumbs", "All servers");
    await press("list", "Farholm");
    assert.equal(p.at(), "Try again");
    refuse = "";
    await press("empty", "Try again");
    assert.equal(p.at(), "legion:Pancake");
    // Not taken from where it has gone meanwhile: on the page, or in the launcher.
    for (const elsewhere of [() => p.$("filter").focus(), () => (p.doc.hasFocus = () => false)]) {
      await press("crumbs", "All servers");
      [wait, go] = held();
      await press("list", "Otherholm");
      elsewhere();
      const at = p.doc.activeElement;
      await go();
      wait = null;
      assert.ok(p.doc.activeElement === at);
    }
  },

  async "another legion, one let go and a class begin at the top; what's picked from elsewhere comes into sight"() {
    const p = await open();
    const [members, pane, view] = [p.$("members"), p.$("pane"), p.$("view")];
    const down = () => (members.scrollTop = pane.scrollTop = 400);
    const fromTop = (why) => assert.deepEqual([members.scrollTop, pane.scrollTop], [0, 0], why);
    down();
    await p.pick("Teapot");
    fromTop("one picked");
    down();
    await p.click("members", "Gear");
    assert.equal(members.scrollTop, 400, "a sort leaves it");
    await p.click("classes", "Cleric");
    fromTop("a class");
    down();
    await p.pick("Pancake");
    fromTop("another");
    down();
    await p.pick("Pancake");
    fromTop("let go");
    // The list's row, 30 high, 400 down, in a list from 100 to 300 with heads of 28 that stay.
    const was = Node.prototype.getBoundingClientRect;
    Node.prototype.getBoundingClientRect = function () {
      const y = this.id === "view" ? [100, 300] : this.id === "cols" ? [100, 128] : this.classList.contains("wanted") ? [500 - view.scrollTop, 530 - view.scrollTop] : [0, 0];
      return { top: y[0], bottom: y[1], width: 100, height: y[1] - y[0] };
    };
    try {
      view.scrollTop = 0;
      await p.click("members", "Night Shift");
      assert.equal(p.$("list").querySelector(".wanted").children[0].dataset.key, "legion:Night Shift");
      assert.equal(view.scrollTop, 230, "from the glance, up to the list's end");
      view.scrollTop = 450;
      await p.hears("legions-open", { server: 2503, legion: "Two Of Us" });
      assert.equal(p.$("list").querySelector(".wanted").children[0].dataset.key, "legion:Two Of Us");
      assert.equal(view.scrollTop, 372, "by a link, down from under the heads");
    } finally {
      Node.prototype.getBoundingClientRect = was;
    }
  },

  async "another server's list begins with an empty search, and at the top"() {
    const p = await open();
    await p.click("crumbs", "All servers");
    p.$("filter").value = "far";
    p.$("filter").fire("input");
    p.$("view").scrollTop = 300;
    await p.click("list", "Farholm");
    assert.deepEqual([p.$("filter").value, p.$("view").scrollTop, p.text("count")], ["", 0, "4 legions"]);
    assert.equal(p.$("list").querySelectorAll(".lg-row").length, 4);
  },

  async "a server's side has its colour, by its class"() {
    const p = await open();
    assert.ok(p.$("crumbs").querySelector(".lg-side").classList.contains("asmodian"));
    await p.click("crumbs", "All servers");
    assert.deepEqual(p.$("list").querySelectorAll(".lg-side").map((s) => [s.textContent, s.className]), ["Asmodian", "Elyos", "Asmodian", "Asmodian"].map((s) => [s, `gk-state lg-side ${s.toLowerCase()}`]));
    for (const side of ["elyos", "asmodian"]) assert.match(read("pagekit.css"), new RegExp(`\\.gk-state\\.${side}::before \\{ background: #`));
  },

  async "what isn't known counts for nothing: no place by combat power, and out of a class's average"() {
    const p = await open({
      legions_list: [...LEGIONS, { name: "Quiet Ones", members: 3, combat_power: 0 }],
      legions_members: { source: "aion2index", rows: [...MEMBERS, { name: "Player-D", class: "Cleric", combat_power: 0, level: 45, gear_score: 0, updated: "" }] },
    });
    await p.pick("Quiet Ones");
    assert.match(p.text("legion"), /^Not rankedits combat power isn't knownQuiet OnesOpen its page3Membersby kisk\.app–Combat power/);
    assert.match(p.text("makeup"), /AverageCleric31\.05MClass not known1–Ranger1800\.0K/);
    await p.pick("Two Of Us");
    assert.match(p.text("legion"), /^4th of 5by combat power/);
  },

  async "what's read again by itself doesn't put away a row that's being pressed"() {
    let gate = null;
    const p = await open({ legions_list: async () => (gate && (await gate), LEGIONS) });
    const row = () => p.$("list").querySelector(".lg-row");
    const [wait, go] = held();
    gate = wait;
    p.$("again").click();
    let pressed = row();
    p.press(pressed);
    await go();
    assert.ok(row() === pressed, "the list, asked again");
    await p.letGo();
    assert.ok(row() !== pressed);
    // The setup, as the page is told something of it changed.
    pressed = row();
    p.press(pressed);
    p.inspect = false;
    await p.hears("inspect-changed", false);
    assert.ok(row() === pressed, "the setup");
    await p.letGo();
    assert.ok(row() !== pressed);
  },
});
