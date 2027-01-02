// The party cooldowns widget and its settings, whole (ui/party-cooldowns.html and
// partycooldownssettings.html with their scripts, theme.js and panel.js), around a stand-in
// for the app and just enough of a page: node crates/glass-cannon/ui-tests/partycooldowns.test.mjs
// (exits non-zero on a failure). Made-up members only.
//
// What it holds the widget to: each layout, by player and by class; a new look drawn though
// nothing else is new; the page built again only as who or what is in it changes, and between
// that only the times that changed written, by the whole second; auto's layout by how many
// there are and by the screen's height; and nothing ever cut off without a word: smaller
// first, then the last ones left out and counted. A picked skill nobody's been seen using is
// never called ready. A picked block or immunity of the player's own is told apart by a small
// shield. And the settings' Skills tab: a class's skills asked for once, the party's and the
// personal ones each in their group, picked, moved and taken off, each change sent as the
// whole look.

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

// All that's written on the page: texts, and what goes through an element's style.
let writes = [];
class PageNode extends Node {
  constructor(tag, doc) {
    super(tag, doc);
    const set = this.style.setProperty;
    this.style = new Proxy({ setProperty: (k, v) => (writes.push([this.className, k, v]), set(k, v)), removeProperty() {} }, {
      set: (to, k, v) => (writes.push([this.className, k, v]), (to[k] = v), true),
    });
  }
  hasAttribute(k) { return k in this.attrs; }
  get textContent() { return super.textContent; }
  set textContent(v) { writes.push([this.className, "text", v]); super.textContent = v; }
  querySelectorAll(s) { return super.querySelectorAll(s.replace(/'/g, '"')); }
  getClientRects() { return []; }
  removeEventListener(type, fn) { this.on[type] = (this.on[type] || []).filter((f) => f !== fn); }
  setPointerCapture() {}
  // Icons in a row, 40 px each.
  getBoundingClientRect() {
    const i = this.parentElement ? this.parentElement.children.indexOf(this) : 0;
    return { left: i * 40, right: i * 40 + 34, top: 0, bottom: 34, width: 34, height: 34 };
  }
}

const LOOK = { layout: "auto", group: "player", columns: 0, size: 100, names: true, class_colours: true, show: "all", party_only: false, most: 0, you: "first", times: true, tracked: {} };
const NAMES = { 11: "Gladiator", 12: "Templar", 17: "Cleric", 18: "Chanter" };
const skill = (id, remaining_ms, duration_ms, more = {}) => ({ skill: id, name: `Made-up Skill ${id}`, icon_key: null, remaining_ms, duration_ms, party: false, ...more });
const member = (entity, name, class_code, skills, is_self = false) => ({ entity, name, class_code, class_name: NAMES[class_code], is_self, ready: 0, total: skills.length, skills });
const PARTY = () => [
  member(1, "Nerevane", 18, [skill(18010000, 0, 120_000), skill(18020000, 63_200, 120_000, { party: true }), skill(18030000, 9_400, 60_000)], true),
  member(2, "Kaelvar", 12, [skill(12010000, 30_000, 120_000)]),
  member(3, "Myrrine", 17, [skill(17010000, 0, 90_000), skill(17020000, 45_000, 60_000)]),
  member(4, "Seliane", 12, [skill(12010001, 0, 120_000)]),
];
// Two of a class with skills picked for it: one seen using one of them, one seen using none.
const PICKED = { 12: [12030000, 12010000, 12020000] };
const PICKED_PARTY = () => [
  member(2, "Kaelvar", 12, [skill(12030000, 0, 90_000, { place: 0, unseen: true }), skill(12010000, 0, 120_000, { place: 1 }), skill(12020000, 30_000, 60_000, { place: 2 })]),
  member(4, "Seliane", 12, [skill(12030000, 0, 90_000, { place: 0, unseen: true }), skill(12010000, 0, 120_000, { place: 1, unseen: true, party: true }), skill(12020000, 0, 60_000, { place: 2, unseen: true })]),
];
const ALL_LOOKS = ["list", "rows", "grid"].flatMap((layout) => ["player", "class"].map((group) => ({ layout, group })));
const crowd = (n) => Array.from({ length: n }, (_, i) => member(i + 1, `Orrin${i}`, 11, [skill(11010000, 30_000, 60_000)], i === 0));

async function open(page, answers, { height = 1080, tall = () => 100 } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const html = read(`${page}.html`);
  const root = parse(html, doc, PageNode);
  root.className = html.match(/<html[^>]* class="([^"]*)"/)[1];
  const body = new PageNode("body", doc);
  for (const a of html.match(/<body([^>]*)>/)[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) body.setAttribute(a[1], a[2] ?? "");
  Object.assign(doc, {
    documentElement: root, body,
    getElementById: (id) => root.all().find((n) => n.id === id) || null,
    createElement: (tag) => new PageNode(tag, doc),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener() {}, removeEventListener() {},
  });
  let now = 1e6, made = 0, timers = [];
  const heard = {}, on = {};
  const p = { doc, $: doc.getElementById, calls: [], answers, height };
  const invoke = async (cmd, args) => {
    p.calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
    const a = p.answers[cmd];
    const got = typeof a === "function" ? await a(args) : a;
    return got === undefined ? null : structuredClone(got);
  };
  const parent = { get innerHeight() { return p.height; }, postMessage() {}, __TAURI__: { core: { invoke }, event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) } } };
  const context = {
    console, document: doc, queueMicrotask, structuredClone, parent, innerWidth: 330,
    performance: { now: () => now },
    Date: class extends Date { static now() { return now; } },
    setTimeout: (fn, ms = 0) => (timers.push({ id: (made += 1), at: now + ms, fn }), made),
    clearTimeout: (id) => (timers = timers.filter((t) => t.id !== id)),
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    getComputedStyle: () => ({ marginBottom: "0", paddingBottom: "0" }),
    requestAnimationFrame() { assert.fail("a frame loop"); }, setInterval() { assert.fail("a timer of its own"); },
    addEventListener: (type, fn) => (on[type] ||= []).push(fn),
  };
  context.window = context;
  vm.createContext(context);
  // How tall the widget would be: `tall(layout, how many are drawn, the size)`.
  const list = p.$("members"), panel = p.$("panel");
  if (list) {
    p.built = 0;
    const put = list.replaceChildren.bind(list);
    list.replaceChildren = (...k) => ((p.built += 1), put(...k));
    p.measured = 0;
    Object.defineProperty(panel, "scrollHeight", { get: () => ((p.measured += 1), tall(list.dataset.layout, list.children.length, parseFloat(panel.style.fontSize || "1"), list.children)) });
    Object.assign(root.querySelector(".scroll"), { scrollHeight: 0, clientHeight: 0 });
  }
  for (const [, f] of html.matchAll(/<script src="([^"]+)"/g)) if (f !== "inshell.js") vm.runInContext(read(f), context, { filename: f });
  await flush();
  return Object.assign(p, {
    q: (s) => root.querySelector(s),
    all: (s) => root.querySelectorAll(s),
    async wait(ms) {
      for (const end = now + ms; now < end; ) {
        now = Math.min(end, now + 50);
        const due = timers.filter((t) => t.at <= now);
        timers = timers.filter((t) => t.at > now);
        for (const t of due) t.fn();
        await flush();
      }
    },
    async tell(event, payload) { for (const fn of heard[event] || []) fn({ payload }); await flush(); },
    async resize(w) { context.innerWidth = w; for (const fn of on.resize || []) fn(); },
  });
}
const widget = (members, look = {}, at = {}, more = {}) =>
  open("party-cooldowns", { party_cooldowns: { by_class: false, people: members.length, members }, party_cooldowns_look: { ...LOOK, ...look }, ...more }, at);
const give = (p, members, people = members.length) => (p.answers.party_cooldowns = { by_class: false, people, members });
// A class's skills as the app lists them: ten of its own, four stigmas; the third for the party
// by a specialty, the tenth and the last personal, the last for the party too by a specialty.
const classSkills = (c) => Array.from({ length: 14 }, (_, i) => ({ id: c * 1_000_000 + (i + 1) * 10_000, name: `Made-up Skill ${c * 1_000_000 + (i + 1) * 10_000}`, icon_key: null, stigma: i >= 10, cooldown_s: 30 * (i + 1), personal: i === 9 || i === 13, by_specialty: i === 2 || i === 13, auto: i === 1 }));
// The settings page, on its Skills tab.
async function skillsTab({ mine = 17, tracked = { 12: [12010000, 12020000] }, skills = ({ class: c }) => classSkills(c), open: opened = true } = {}) {
  let saved = { ...LOOK, size: 120, tracked };
  const p = await open("partycooldownssettings", { party_cooldowns_look: () => saved, set_party_cooldowns_look: ({ look }) => (saved = { ...look }), action_bar_setup: { class: mine }, class_skills: skills });
  const click = async (n) => { assert.ok(n, "nothing to click"); n.click(); await flush(); };
  Object.assign(p, {
    sent: () => p.calls.filter(([c]) => c === "set_party_cooldowns_look").map(([, a]) => a.look),
    tab: (t) => click(p.q(`.bs-tabs [data-tab="${t}"]`)),
    chips: () => p.$("pc-classes").children.map((c) => c.textContent),
    chip: (name) => click(p.$("pc-classes").children.find((c) => c.textContent.startsWith(name))),
    pick: (id) => click(p.all(".pc-tile").find((t) => t.dataset.key === String(id))),
    ticked: () => p.all(".pc-tile").filter((t) => t.getAttribute("aria-pressed") === "true").map((t) => Number(t.dataset.key)),
  });
  if (opened) await p.tab("skills");
  return p;
}
const texts = (at, s) => at.querySelectorAll(s).map((n) => n.textContent);
const layout = (p) => p.$("members").dataset.layout;

await run({
  async "a list by player: a head, then a line a skill with its time over its bar"() {
    const p = await widget(PARTY(), { layout: "list" });
    assert.equal(layout(p), "list");
    const blocks = p.all(".pc-block");
    assert.deepEqual(blocks.map((b) => b.querySelector(".pc-head").querySelector(".pc-who").textContent), ["Nerevane", "Kaelvar", "Myrrine", "Seliane"]);
    assert.deepEqual(texts(blocks[0], ".pc-time"), ["ready", "1:04", "0:10"]);
    assert.deepEqual(texts(blocks[0], ".pc-name"), ["Made-up Skill 18010000", "Made-up Skill 18020000", "Made-up Skill 18030000"]);
    assert.deepEqual(blocks[0].querySelectorAll(".pc-line").map((l) => l.classList.contains("ready")), [true, false, false]);
    assert.deepEqual(blocks[0].querySelectorAll(".pc-fill").map((f) => f.style.transform), ["scaleX(0.000)", "scaleX(0.533)", "scaleX(0.167)"]);
    // In their class's colour, and you in bold.
    assert.ok(p.$("panel").classList.contains("class-colours"));
    assert.equal(blocks[0].querySelector(".pc-who").className, "pc-who c18 self");
    assert.equal(p.$("empty").hidden, true);
  },

  // A member's cooldown runs shorter than the data's: the bar and the shade are out of theirs, and
  // the order is still the data's.
  async "the bar and the shade start full whatever a member has off their cooldowns"() {
    const theirs = [skill(12020000, 24_000, 60_000, { full_ms: 48_000 }), skill(12010000, 51_000, 60_000, { full_ms: 51_000 })];
    const bars = async (layout, what, of) => (await widget([member(2, "Kaelvar", 12, theirs)], { layout })).all(what).map(of);
    assert.deepEqual(await bars("list", ".pc-fill", (f) => f.style.transform), ["scaleX(0.500)", "scaleX(1.000)"]);
    assert.deepEqual(await bars("rows", ".pc-sweep", (s) => s.props["--done"]), ["180deg", "0deg"]);
    const p = await widget([member(2, "Kaelvar", 12, theirs)], { layout: "list", group: "class" });
    assert.deepEqual(texts(p.$("members"), ".pc-name").slice(0, 2), ["Made-up Skill 12010000", "Made-up Skill 12020000"]);
  },

  async "rows and a grid by player: a line or a cell each, the time on the icons, the party's rimmed"() {
    for (const [name, one] of [["rows", ".pc-row"], ["grid", ".pc-cell"]]) {
      const p = await widget(PARTY(), { layout: name });
      assert.equal(layout(p), name);
      const all = p.all(one);
      assert.equal(all.length, 4);
      assert.deepEqual(texts(all[0], ".pc-on"), ["", "2m", "10"]);
      assert.deepEqual(all[0].querySelectorAll(".pc-chip").map((c) => c.className), ["pc-chip ready", "pc-chip party cooling", "pc-chip cooling"]);
      assert.deepEqual(all[0].querySelectorAll(".pc-sweep").map((s) => s.props["--done"]), ["360deg", "168deg", "300deg"]);
      assert.deepEqual(texts(all[2], ".pc-on"), ["", "45"]);
    }
  },

  async "a party skill's mark is beside its name, not in what's cut short"() {
    for (const look of [{ layout: "list" }, ...["list", "rows", "grid"].map((layout) => ({ layout, group: "class" }))]) {
      const p = await widget(PARTY(), look);
      const marked = p.all(".pc-skill").filter((s) => s.querySelector(".pc-mark"));
      assert.deepEqual(marked.map((s) => s.children.map((c) => [c.className, c.textContent])), [[["pc-name", "Made-up Skill 18020000"], ["w-i i-party pc-mark", ""]]]);
    }
  },

  async "a personal pick has a small shield, after the party's, and nothing else has"() {
    const own = [skill(12320000, 0, 60_000, { party: true, place: 0 }), skill(12260000, 30_000, 60_000, { personal: true, place: 1 })];
    for (const look of ALL_LOOKS) {
      const p = await widget([member(2, "Kaelvar", 12, own)], { ...look, tracked: { 12: [12320000, 12260000] } });
      const what = `${look.layout} by ${look.group}`;
      if (look.group === "player" && look.layout !== "list") {
        assert.deepEqual(p.all(".pc-chip").map((c) => c.className), ["pc-chip party ready", "pc-chip own cooling"], what);
        continue;
      }
      assert.deepEqual(p.all(".pc-skill").map((s) => s.children.map((c) => c.className)), [["pc-name", "w-i i-party pc-mark"], ["pc-name", "w-i pc-mark own"]], what);
    }
    const p = await widget(PARTY(), { layout: "rows" });
    assert.equal(p.all(".own").length, 0);
    // Its sign is drawn by the page itself.
    assert.match(read("partycooldowns.css"), /\.pc-mark\.own \{ --i: url\("data:image\/svg/);
  },

  async "one with two uses: a cooldown for each that's out, the first one's time, then ready with how many still run"() {
    const at = (remaining_ms, running) => [member(1, "Nerevane", 18, [skill(18140000, remaining_ms, 20_000, { running, place: 0, personal: true }), skill(18170000, 20_000, 30_000, { running: 0, place: 1 })], true)];
    // What each use makes of it, by the second: both out, one back, one out again, all back.
    const steps = [[19_500, 1, "0:20", "x1"], [19_100, 2, "0:20", "x2"], [0, 1, "ready", "x1"], [12_000, 2, "0:12", "x2"], [0, 0, "ready", ""]];
    for (const times of [true, false]) {
      for (const look of ALL_LOOKS) {
        const p = await widget(at(0, 0), { ...look, times, tracked: { 18: [18140000, 18170000] } });
        const what = `${look.layout} by ${look.group}, times ${times}`;
        const icons = look.group === "player" && look.layout !== "list";
        const [one, time] = look.layout === "list" ? [".pc-line", ".pc-time"] : icons ? [".pc-chip", ".pc-on"] : [".pc-owner", ".pc-time"];
        for (const [left, running, says, count] of steps) {
          give(p, at(left, running));
          await p.wait(300);
          const shown = icons ? (times && left ? says.replace("0:", "") : "") : look.layout === "list" || left ? says : "";
          const [a, b] = p.all(one);
          assert.deepEqual([a.classList.contains("cooling"), a.classList.contains("ready"), a.querySelector(time).textContent, a.querySelector(".pc-runs").textContent], [left > 0, left === 0, shown, count], `${what}: ${says} ${count}`);
          // At the end of the line, after the time; and nothing by a skill with one use.
          assert.equal(a.querySelector(".pc-runs").parentElement.children.at(-1), a.querySelector(".pc-runs"), what);
          assert.deepEqual([b.classList.contains("cooling"), b.querySelector(".pc-runs").textContent], [true, ""], what);
        }
      }
    }
    // In the cooling colour, "ready" beside it in its own; and with nothing to say it takes no room.
    const css = read("partycooldowns.css");
    assert.match(css, /\.pc-runs \{ flex: none; color: var\(--accent-2\);/);
    assert.match(css, /\.pc-runs:empty \{ display: none; \}/);
  },

  async "a use more in the same second writes the count and nothing is built again"() {
    const at = (running) => [member(1, "Nerevane", 18, [skill(18140000, 12_300, 20_000, { running, place: 0 })], true)];
    const p = await widget(at(1), { layout: "list", tracked: { 18: [18140000] } });
    const built = p.built;
    give(p, at(2));
    await p.wait(300);
    assert.deepEqual([p.q(".pc-time").textContent, p.q(".pc-runs").textContent, p.built], ["0:13", "x2", built]);
    writes = [];
    await p.wait(1000);
    assert.deepEqual(writes, []);
  },

  async "one with many more skills than the rest has a row of the grid"() {
    const many = PARTY();
    many[0].skills = Array.from({ length: 8 }, (_, i) => skill(18010000 + i * 10_000, 0, 60_000));
    const p = await widget(many, { layout: "grid" });
    assert.deepEqual(p.all(".pc-cell").map((c) => c.classList.contains("wide")), [true, false, false, false]);
  },

  async "by class: each skill once, who has it ready first"() {
    let p = await widget(PARTY(), { layout: "list", group: "class" });
    assert.deepEqual(texts(p.$("members"), ".pc-head"), ["Chanter", "Cleric", "Templar"]);
    const templar = p.all(".pc-block")[2];
    assert.deepEqual(texts(templar, ".pc-over"), ["Made-up Skill 12010000Selianeready", "Kaelvar0:30"]);
    for (const [name, one] of [["rows", ".pc-row"], ["grid", ".pc-cell"]]) {
      p = await widget(PARTY(), { layout: name, group: "class" });
      const all = p.all(one);
      assert.equal(all.length, 6);
      assert.deepEqual(texts(all.at(-1), ".pc-owner"), ["Seliane", "Kaelvar0:30"]);
      assert.deepEqual(all.at(-1).querySelectorAll(".pc-owner").map((o) => o.classList.contains("ready")), [true, false]);
      assert.deepEqual(all.map((r) => r.classList.contains("first")), [true, false, false, true, false, true]);
    }
  },

  async "names, class colours, times, columns and size as set"() {
    let p = await widget(PARTY(), { layout: "rows", names: false, class_colours: false, times: false, size: 150 });
    assert.equal(p.all(".pc-who").length, 0);
    assert.equal(p.all(".pc-class").length, 4);
    assert.deepEqual([...new Set(texts(p.$("members"), ".pc-on"))], [""]);
    assert.ok(!p.$("panel").classList.contains("class-colours"));
    assert.equal(p.$("panel").style.fontSize, "1.5em");
    assert.match(p.$("members").props["--pc-cols"], /auto-fill/);
    p = await widget(PARTY(), { layout: "grid", columns: 3 });
    assert.equal(p.$("members").props["--pc-cols"], "repeat(3, minmax(0, 1fr))");
    assert.equal(p.$("members").props["--pc-list"], "auto 3");
    // As many columns as fit: a cell never wider than the widget, and by class a wider list,
    // for the two names on a line.
    p = await widget(PARTY(), { layout: "grid" });
    assert.equal(p.$("members").props["--pc-cols"], "repeat(auto-fill, minmax(min(8.5em, 100%), 1fr))");
    assert.equal(p.$("members").props["--pc-list"], "13em auto");
    for (const [look, list] of [[{}, "19em auto"], [{ names: false }, "13em auto"], [{ columns: 2 }, "auto 2"]]) {
      p = await widget(PARTY(), { layout: "list", group: "class", ...look });
      assert.equal(p.$("members").props["--pc-list"], list);
    }
  },

  async "a new look is drawn though the cooldowns are the same"() {
    const p = await widget(PARTY());
    assert.equal(layout(p), "list");
    await p.tell("party-cooldowns-look", { ...LOOK, layout: "grid" });
    assert.equal(layout(p), "grid");
    await p.tell("party-cooldowns-look", { ...LOOK, group: "class" });
    assert.equal(p.$("members").dataset.group, "class");
    await p.tell("party-cooldowns-look", LOOK);
    assert.deepEqual([layout(p), p.$("members").dataset.group], ["list", "player"]);
  },

  async "nothing new, nothing written; a second gone, only its times; nothing measured"() {
    for (const look of [{ layout: "list" }, { layout: "rows" }, { layout: "grid" }]) {
      const party = PARTY();
      const p = await widget(party, look);
      const [built, measured] = [p.built, p.measured];
      writes = [];
      await p.wait(1000);
      assert.deepEqual(writes, []);
      // Less than a second gone: the same whole second, nothing to write.
      party[0].skills[1].remaining_ms = 63_010;
      give(p, party);
      await p.wait(500);
      assert.deepEqual(writes, []);
      party[0].skills[1].remaining_ms = 62_900;
      party[2].skills[1].remaining_ms = 43_900;
      give(p, party);
      await p.wait(500);
      const icons = look.layout !== "list";
      // (Two minutes on an icon either way.)
      assert.equal(writes.filter(([, what]) => what === "text").length, icons ? 1 : 2);
      assert.equal(writes.filter(([, what]) => what !== "text").length, 2);
      for (const [, what, v] of writes) if (what === "--done") assert.match(v, /^\d+deg$/);
      assert.deepEqual([p.built, p.measured], [built, measured]);
    }
  },

  async "a cooldown that ends is ready, one that starts isn't, without the page built again"() {
    const party = PARTY();
    const p = await widget(party, { layout: "list" });
    const built = p.built;
    party[0].skills[2].remaining_ms = 0;
    party[0].skills[0].remaining_ms = 120_000;
    give(p, party);
    await p.wait(500);
    assert.deepEqual(texts(p.all(".pc-block")[0], ".pc-time"), ["2:00", "1:04", "ready"]);
    assert.deepEqual(p.all(".pc-block")[0].querySelectorAll(".pc-line").map((l) => l.className), ["pc-line cooling", "pc-line cooling", "pc-line ready"]);
    assert.equal(p.built, built);
    // Someone new: built again, once.
    give(p, [...party, member(9, "Ysolde", 11, [skill(11010000, 0, 60_000)])]);
    await p.wait(1000);
    assert.equal(p.all(".pc-block").length, 5);
    assert.equal(p.built, built + 1);
  },

  async "auto: a list for up to five, rows from six, by how many there are and not how many show"() {
    assert.equal(layout(await widget(crowd(5))), "list");
    const p = await widget(crowd(6));
    assert.equal(layout(p), "rows");
    // Six there, two with something to show.
    give(p, crowd(2), 6);
    await p.wait(15_000);
    assert.equal(layout(p), "rows");
    give(p, crowd(2));
    await p.wait(15_000);
    assert.equal(layout(p), "list");
  },

  async "auto: the next layout before it's taller than the screen, and back only after a while"() {
    const tall = (l, n) => n * { list: 200, rows: 60, grid: 20 }[l];
    const p = await widget(crowd(5), {}, { height: 900, tall });
    assert.equal(layout(p), "rows");
    assert.equal(layout(await widget(crowd(16), {}, { height: 900, tall })), "grid");
    // Room for the list again: not at once.
    give(p, crowd(4));
    await p.wait(1000);
    assert.equal(layout(p), "rows");
    await p.wait(10_500);
    assert.equal(layout(p), "list");
    // A smaller screen, seen within two seconds or so.
    p.height = 500;
    await p.wait(2600);
    assert.equal(layout(p), "rows");
    assert.equal(p.$("panel").style.fontSize, "1em");
  },

  async "a layout picked stays, and what doesn't fit is smaller, then left out and counted"() {
    const tall = (l, n, size) => n * 100 * size + 20;
    let p = await widget(crowd(10), { layout: "list" }, { height: 900, tall });
    assert.equal(layout(p), "list");
    assert.equal(p.$("panel").style.fontSize, "0.8em");
    assert.equal(p.all(".pc-block").length, 10);
    assert.equal(p.$("more").hidden, true);
    p = await widget(crowd(16), { layout: "list" }, { height: 700, tall });
    assert.equal(p.$("panel").style.fontSize, "0.7em");
    assert.equal(p.all(".pc-block").length, 9);
    assert.equal(p.$("more").textContent, "+7 more players: no room on the screen");
    assert.equal(p.$("more").hidden, false);
    // Room again: all of them, as big as set, and nothing said.
    p.height = 2000;
    await p.wait(2600);
    assert.equal(p.all(".pc-block").length, 16);
    assert.equal(p.$("panel").style.fontSize, "1em");
    assert.equal(p.$("more").hidden, true);
    // One alone too tall: as small as it takes.
    p = await widget(crowd(1), { layout: "list" }, { height: 41, tall: (l, n, size) => n * 100 * size });
    assert.ok(parseFloat(p.$("panel").style.fontSize) * 100 <= 40);
    assert.equal(p.$("more").hidden, true);
  },

  async "another width is another height: measured again"() {
    const p = await widget(PARTY());
    const measured = p.measured;
    await p.resize(560);
    await p.wait(300);
    assert.ok(p.measured > measured);
  },

  async "with nothing to show it says why"() {
    const p = await widget([]);
    assert.equal(p.$("empty").hidden, false);
    assert.match(p.$("empty").textContent, /once they've used them/);
    p.answers.party_cooldowns = { by_class: false, people: 3, members: [] };
    await p.tell("party-cooldowns-look", { ...LOOK, show: "cooling" });
    assert.match(p.$("empty").textContent, /is running/);
    p.answers.party_cooldowns = () => Promise.reject(new Error("not now"));
    await p.wait(500);
    assert.match(p.$("empty").textContent, /is running/);
  },

  async "a picked skill not seen used: dimmed with a dash in every layout, never ready"() {
    for (const look of ALL_LOOKS) {
      const what = `${look.layout} by ${look.group}`;
      const p = await widget(PICKED_PARTY(), { ...look, tracked: PICKED });
      const list = p.$("members");
      const each = list.all().filter((n) => ["pc-line", "pc-chip", "pc-owner"].some((c) => n.classList.contains(c)));
      const has = (c) => each.filter((n) => n.classList.contains(c));
      assert.deepEqual([each.length, has("unseen").length, has("ready").length, has("cooling").length], [6, 4, 1, 1], what);
      for (const n of has("unseen")) {
        assert.equal((n.querySelector(".pc-time") || n.querySelector(".pc-on")).textContent, "–", what);
        assert.ok(!/ready/.test(`${n.className} ${n.textContent}`), what);
      }
      // Only those never seen: nothing on the page says ready at all.
      const none = await widget(PICKED_PARTY().slice(1), { ...look, tracked: PICKED });
      assert.ok(!/ready/.test(none.$("members").textContent), what);
      assert.equal(none.all(".ready").length, 0, what);
    }
    // No times on the icons: no dash either.
    const p = await widget(PICKED_PARTY(), { layout: "rows", times: false, tracked: PICKED });
    assert.deepEqual([...new Set(texts(p.$("members"), ".pc-on"))], [""]);
  },

  async "by class: the skills as picked, and who hasn't been seen using one last"() {
    for (const [layout, one, whos] of [["list", ".pc-group", ".pc-who"], ["rows", ".pc-row", ".pc-who"], ["grid", ".pc-cell", ".pc-who"]]) {
      const party = [PICKED_PARTY()[1], PICKED_PARTY()[0], member(5, "Brannoc", 11, [skill(11010000, 0, 60_000), skill(11020000, 0, 90_000)])];
      const p = await widget(party, { layout, group: "class", tracked: PICKED });
      const all = p.all(one);
      assert.deepEqual(all.map((g) => g.querySelector(".pc-name").textContent.split(" ").at(-1)), ["11020000", "11010000", "12030000", "12010000", "12020000"], layout);
      assert.deepEqual(all.slice(2).map((g) => texts(g, whos)), [["Kaelvar", "Seliane"], ["Kaelvar", "Seliane"], ["Kaelvar", "Seliane"]], layout);
    }
  },

  async "the first use of a picked skill counts down, and only then is it ready"() {
    for (const look of ALL_LOOKS) {
      const party = PICKED_PARTY().slice(1);
      const p = await widget(party, { ...look, tracked: PICKED });
      const built = p.built;
      const now = () => p.$("members").all().filter((n) => ["unseen", "cooling", "ready"].some((c) => n.classList.contains(c))).map((n) => [...n.classList.contains("unseen") ? ["unseen"] : [], ...n.classList.contains("cooling") ? ["cooling"] : [], ...n.classList.contains("ready") ? ["ready"] : []].join());
      party[0].skills[0] = skill(12030000, 90_000, 90_000, { place: 0 });
      give(p, party);
      await p.wait(500);
      assert.deepEqual(now(), ["cooling", "unseen", "unseen"]);
      party[0].skills[0].remaining_ms = 0;
      give(p, party);
      await p.wait(500);
      assert.deepEqual(now(), ["ready", "unseen", "unseen"]);
      // (By player nothing's built again for it. Straight to ready, it's written as well.)
      if (look.group === "player") assert.equal(p.built, built);
      party[0].skills[1] = skill(12010000, 0, 120_000, { place: 1, party: true });
      give(p, party);
      await p.wait(500);
      assert.deepEqual(now(), ["ready", "ready", "unseen"]);
    }
  },

  async "with skills picked and nobody to show, it says when they come"() {
    const p = await widget([], { tracked: PICKED });
    assert.match(p.$("empty").textContent, /skills you picked show here as soon as/);
  },

  async "the settings: every choice sent whole, a slider once, the greyed say why"() {
    let saved = { ...LOOK };
    const p = await open("partycooldownssettings", { party_cooldowns_look: () => saved, set_party_cooldowns_look: ({ look }) => (saved = { ...look }) });
    const sent = () => p.calls.filter(([c]) => c === "set_party_cooldowns_look").map(([, a]) => a.look);
    // A control for all of it, and what's sent is what the look has.
    assert.deepEqual(new Set(p.all("[data-key]").map((n) => n.dataset.key)), new Set(Object.keys(LOOK).filter((k) => k !== "tracked")));
    for (const c of p.all(".bs-choice")) {
      for (const b of c.children) {
        b.click();
        await flush();
        assert.deepEqual({ ...sent().at(-1) }, saved);
        assert.equal(saved[c.dataset.key], b.dataset.v);
        assert.deepEqual(c.children.filter((x) => x.getAttribute("aria-checked") === "true"), [b]);
      }
      c.children[0].click();
      await flush();
    }
    assert.deepEqual(saved, LOOK);
    for (const t of p.all(".bs-toggle")) {
      t.click();
      await flush();
      assert.equal(saved[t.dataset.key], !LOOK[t.dataset.key]);
      t.click();
      await flush();
    }
    const before = sent().length;
    const slider = p.q('input[data-key="columns"]');
    for (const v of ["1", "2", "3"]) {
      slider.value = v;
      slider.fire("input");
    }
    assert.equal(p.q('[data-for="columns"]').textContent, "3");
    await p.wait(400);
    assert.equal(sent().length, before + 1);
    assert.equal(saved.columns, 3);
    // Set somewhere else.
    await p.tell("party-cooldowns-look", { ...LOOK, layout: "list" });
    const times = p.q('[data-line="times"]');
    assert.ok(times.classList.contains("off") && times.querySelector(".bs-toggle").disabled);
    assert.equal(times.querySelector(".why").textContent, "In rows or a grid only");
    await p.tell("party-cooldowns-look", { ...LOOK, layout: "rows" });
    assert.ok(!times.classList.contains("off"));
    assert.equal(p.q('[data-for="columns"]').textContent, "Fit");
    assert.equal(p.q('[data-for="most"]').textContent, "All");
  },

  async "the Skills tab: your class first, each class's skills asked for once, and nothing before it's opened"() {
    const p = await skillsTab({ open: false });
    assert.deepEqual([...new Set(p.calls.map(([c]) => c))].filter((c) => c !== "appearance"), ["party_cooldowns_look"]);
    await p.tab("skills");
    assert.ok(p.q('.bs-tab[data-tab="general"]').hidden && !p.q('.bs-tab[data-tab="skills"]').hidden);
    assert.deepEqual(p.chips(), ["Cleric", "Gladiator", "Templar2", "Assassin", "Ranger", "Sorcerer", "Elementalist", "Chanter", "Brawler"]);
    assert.equal(p.q('#pc-classes [aria-pressed="true"]').textContent, "Cleric");
    assert.deepEqual([p.$("pc-on-head").textContent, p.$("pc-state").textContent, p.$("pc-auto").hidden], ["Shown for a Cleric", "Automatic", true]);
    assert.match(p.$("pc-hint").textContent, /up to 12/);
    assert.deepEqual([p.$("pc-for-party").children.length, p.$("pc-personal").children.length], [12, 2]);
    // What it takes on automatic is told on its tile.
    assert.deepEqual(texts(p.$("pc-for-party"), "small").slice(0, 3), ["30 s", "1 min, auto", "90 s, by specialty"]);
    await p.chip("Templar");
    assert.deepEqual(texts(p.$("pc-for-party"), "small").slice(0, 3), ["30 s", "1 min", "90 s, by specialty"]);
    assert.deepEqual([p.$("pc-state").textContent, p.$("pc-auto").hidden], ["2 of 12 picked", false]);
    assert.deepEqual(p.ticked(), [12010000, 12020000]);
    await p.chip("Cleric");
    await p.chip("Assassin");
    assert.equal(p.$("pc-on-head").textContent, "Shown for an Assassin");
    assert.deepEqual(p.calls.filter(([c]) => c === "class_skills").map(([, a]) => a.class), [17, 12, 13]);
    // Your class not known: the first with skills picked.
    const other = await skillsTab({ mine: null });
    assert.equal(other.q('#pc-classes [aria-pressed="true"]').textContent, "Templar2");
    assert.equal(other.chips()[0], "Gladiator");
  },

  async "two groups: the party's skills and the personal ones, and none that's neither"() {
    const p = await skillsTab();
    const ids = (id) => p.$(id).children.map((t) => Number(t.dataset.key) % 1_000_000 / 10_000);
    assert.deepEqual([p.$("pc-for-party-head").textContent, p.$("pc-personal-head").textContent], ["Party", "Personal"]);
    assert.deepEqual(ids("pc-for-party"), [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13]);
    assert.deepEqual(ids("pc-personal"), [10, 14]);
    assert.deepEqual(texts(p.$("pc-personal"), "small"), ["5 min", "7 min, stigma, party by specialty"]);
    assert.match(p.all(".pc-tile")[2].title, /only with one of its specialties/);
    const own2 = p.$("pc-personal").children.map((t) => t.title);
    assert.ok(!/specialt/.test(own2[0]) && /\nWith one of its specialties it reaches another party member too$/.test(own2[1]) && !/only with/.test(own2[1]));
    // Just what the app lists: with one of its skills left out there (no party skill, and not
    // personal), it's nowhere on the page.
    const fewer = await skillsTab({ skills: ({ class: c }) => classSkills(c).filter((s) => s.id % 1_000_000 !== 50_000) });
    assert.ok(!fewer.all(".pc-tile").some((t) => t.dataset.key === "17050000") && !/17050000/.test(fewer.q('.bs-tab[data-tab="skills"]').textContent));
    // Fewer than can be picked: it says how many there are, and no more of a limit.
    const few = await skillsTab({ tracked: { 17: [17010000] }, skills: ({ class: c }) => classSkills(c).slice(8, 11) });
    assert.equal(few.$("pc-state").textContent, "1 of 3 picked");
    await few.chip("Templar");
    assert.equal(few.$("pc-hint").textContent, "Click skills below to show just those instead.");
    // Personal ones alone: the party's group says there's none; not while searching.
    const own = await skillsTab({ mine: 14, skills: ({ class: c }) => classSkills(c).slice(9, 10) });
    assert.ok(!own.$("pc-for-party-part").hidden && !own.$("pc-no-party").hidden);
    assert.equal(own.$("pc-no-party").textContent, "None of a Ranger's skills is known to reach the party.");
    own.$("pc-search").value = "14100000";
    own.$("pc-search").fire("input");
    await flush();
    assert.ok(own.$("pc-for-party-part").hidden && !own.$("pc-personal-part").hidden);
  },

  async "a personal pick goes after the party's, however it's put, and says when it's hidden"() {
    const p = await skillsTab({ tracked: {} });
    await p.pick(17100000);
    await p.pick(17030000);
    assert.deepEqual(p.sent().at(-1).tracked, { 17: [17030000, 17100000] });
    const n = p.sent().length;
    const on = p.$("pc-on").querySelectorAll(".bs-pick");
    on[1].focus();
    on[1].fire("keydown", { key: "ArrowLeft" });
    await flush();
    assert.equal(p.sent().length, n, "it can't go before them");
    assert.equal(p.$("pc-personal-says").textContent, "The player's own blocks and immunities");
    await p.tell("party-cooldowns-look", { ...LOOK, party_only: true, tracked: { 17: [17030000, 17100000] } });
    assert.match(p.$("pc-personal-says").textContent, /Only party skills is on/);
  },

  async "a pick, one taken off, and back to automatic: the whole look sent, the other classes' lists as they were"() {
    const p = await skillsTab();
    await p.pick(17030000);
    assert.deepEqual(p.sent().at(-1), { ...LOOK, size: 120, tracked: { 12: [12010000, 12020000], 17: [17030000] } });
    await p.pick(17110000);
    assert.deepEqual(p.sent().at(-1).tracked[17], [17030000, 17110000]);
    assert.deepEqual(p.ticked(), [17030000, 17110000]);
    assert.equal(p.chips()[0], "Cleric2");
    // Ticked again: off. The last one off: no list, so automatic again.
    await p.pick(17030000);
    assert.deepEqual(p.sent().at(-1).tracked[17], [17110000]);
    await p.pick(17110000);
    assert.deepEqual(p.sent().at(-1), { ...LOOK, size: 120, tracked: { 12: [12010000, 12020000] } });
    assert.equal(p.$("pc-state").textContent, "Automatic");
    await p.chip("Templar");
    p.$("pc-auto").click();
    await flush();
    assert.deepEqual(p.sent().at(-1), { ...LOOK, size: 120, tracked: {} });
    assert.ok(p.$("pc-auto").hidden);
    assert.equal(p.doc.activeElement.textContent, "Templar", "the keys go on from the class");
    // Set somewhere else, with the tab open.
    await p.tell("party-cooldowns-look", { ...LOOK, tracked: { 12: [12050000] } });
    assert.deepEqual(p.ticked(), [12050000]);
    // On the first tab, what a pick makes of the other settings.
    await p.tab("general");
    assert.ok(!p.$("pc-most").hidden && /all but the personal/.test(p.$("pc-party").textContent));
    await p.tell("party-cooldowns-look", LOOK);
    assert.ok(p.$("pc-most").hidden && !/personal/.test(p.$("pc-party").textContent));
  },

  async "the picked ones: moved by the arrow keys and the pointer, taken off by either"() {
    const p = await skillsTab({ tracked: { 17: [17010000, 17020000, 17030000] } });
    const on = () => p.$("pc-on").querySelectorAll(".bs-pick");
    const key = async (n, k) => { n.focus(); n.fire("keydown", { key: k }); await flush(); };
    const list = () => p.sent().at(-1).tracked[17].map((id) => (id / 10_000) % 100);
    assert.equal(on()[0].title, "Made-up Skill 17010000 · drag it or use the arrow keys to move it · click to take it off");
    await key(on()[0], "ArrowRight");
    assert.deepEqual(list(), [2, 1, 3]);
    assert.equal(p.doc.activeElement, on()[1], "the keyboard goes with it");
    await key(on()[1], "End");
    assert.deepEqual(list(), [2, 3, 1]);
    await key(on()[2], "Home");
    await key(on()[2], "ArrowLeft");
    assert.deepEqual(list(), [1, 3, 2]);
    const n = p.sent().length;
    await key(on()[0], "ArrowLeft");
    await key(on()[2], "ArrowRight");
    await key(on()[1], "Tab");
    assert.equal(p.sent().length, n, "at an end it stays");
    // Dropped on the right half of the last.
    const at = async (b, type, x) => { b.fire(type, { button: 0, pointerId: 1, clientX: x, clientY: 17 }); await flush(); };
    const first = on()[0];
    await at(first, "pointerdown", 17);
    await at(first, "pointermove", 110);
    await at(first, "pointerup", 110);
    assert.deepEqual(list(), [3, 2, 1]);
    const last = on()[2];
    await at(last, "pointerdown", 97);
    await at(last, "pointerup", 97);
    assert.deepEqual(list(), [3, 2]);
    await key(on()[0], "Delete");
    assert.deepEqual(list(), [2]);
    assert.ok(p.doc.activeElement === on()[0], "the keyboard goes to the next one");
    // The last one off, by a key: on from the class. By the pointer, the keyboard's left where it was.
    await key(on()[0], "Delete");
    assert.deepEqual(p.sent().at(-1).tracked, {});
    assert.ok(p.doc.activeElement === p.q('#pc-classes [aria-pressed="true"]'), "the keys go on from the class");
    await p.pick(17010000);
    p.$("pc-search").focus();
    await at(on()[0], "pointerdown", 17);
    await at(on()[0], "pointerup", 17);
    assert.deepEqual(p.sent().at(-1).tracked, {});
    assert.ok(p.doc.activeElement === p.$("pc-search"), "a click leaves the keyboard where it was");
  },

  async "twelve at the most, of both groups together, and it says so"() {
    const twelve = [...Array(10)].map((_, i) => 17010000 + i * 10_000).concat(17110000, 17120000);
    const p = await skillsTab({ tracked: { 17: twelve.slice(0, 11) } });
    assert.ok(p.all(".pc-tile").every((t) => !t.disabled));
    await p.pick(17120000);
    assert.equal(p.$("pc-state").textContent, "12 of 12 picked");
    assert.equal(p.$("pc-hint").textContent, "12 is the most for one class: take one off to add another.");
    const left = p.all(".pc-tile").filter((t) => t.disabled);
    assert.deepEqual(left.map((t) => Number(t.dataset.key)), [17130000, 17140000]);
    assert.match(left[0].title, /12 are picked: take one off first/);
    const n = p.sent().length;
    await p.pick(17130000);
    assert.equal(p.sent().length, n);
    await p.pick(17010000);
    assert.ok(p.all(".pc-tile").every((t) => !t.disabled));
  },

  async "the search goes by the name, in both lists, and asks for nothing"() {
    const p = await skillsTab();
    const type = async (v) => { p.$("pc-search").value = v; p.$("pc-search").fire("input"); await flush(); };
    const asked = p.calls.length;
    await type(" SKILL 1711");
    assert.deepEqual(p.all(".pc-tile").map((t) => Number(t.dataset.key)), [17110000]);
    assert.ok(!p.$("pc-for-party-part").hidden && p.$("pc-personal-part").hidden && p.$("pc-none").hidden);
    await type("nothing of the kind");
    assert.equal(p.all(".pc-tile").length, 0);
    assert.equal(p.$("pc-none").textContent, "No skill of a Cleric's has that in its name.");
    assert.equal(p.calls.length, asked);
    await p.chip("Templar");
    assert.deepEqual([p.$("pc-search").value, p.all(".pc-tile").length], ["", 14]);
  },

  async "a class whose skills can't be read says so, and is asked again when it's picked again"() {
    const p = await skillsTab({ skills: () => Promise.reject("made-up refusal") });
    assert.equal(p.$("pc-none").textContent, "Its skills couldn't be read: made-up refusal");
    assert.ok(!p.$("pc-none").hidden && p.$("pc-search").disabled);
    // What's picked can still be taken off.
    await p.chip("Templar");
    p.$("pc-on").querySelectorAll(".bs-pick")[0].fire("keydown", { key: "Delete" });
    await flush();
    assert.deepEqual(p.sent().at(-1).tracked, { 12: [12020000] });
    p.answers.class_skills = ({ class: c }) => classSkills(c);
    await p.chip("Cleric");
    assert.ok(p.$("pc-none").hidden && !p.$("pc-search").disabled);
    assert.equal(p.all(".pc-tile").length, 14);
  },
});
