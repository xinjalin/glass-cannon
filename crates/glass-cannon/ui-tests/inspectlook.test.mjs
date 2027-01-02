// What the inspect page shows, drawn whole (its elements, and every script of theirs in its order)
// around a stand-in for the app: every tab's words, the states, what a click changes, and that
// picking what has been read asks nobody anything. (What it asks and when, and leaving it:
// characterpages.test.mjs and wholepages.test.mjs.) Made-up characters only.
// node crates/glass-cannon/ui-tests/inspectlook.test.mjs (exits non-zero on a failure).

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

class PageNode extends Node {
  get parentNode() { return this.parentElement; }
  append(...kids) {
    // (Moved, it leaves where it was.)
    for (const k of kids) if (typeof k !== "string" && k.parentElement) k.parentElement.kids = k.parentElement.kids.filter((x) => x !== k);
    super.append(...kids);
  }
  prepend(...kids) {
    const old = this.kids;
    this.kids = [];
    this.append(...kids);
    this.kids.push(...old);
  }
  replaceWith(n) {
    const { kids } = this.parentElement;
    n.parentElement = this.parentElement;
    kids[kids.indexOf(this)] = n;
    this.parentElement = null;
  }
  get nextSibling() { return this.parentElement.kids[this.parentElement.kids.indexOf(this) + 1] || null; }
  insertBefore(n, before) {
    n.remove();
    n.parentElement = this;
    this.kids.splice(before ? this.kids.indexOf(before) : this.kids.length, 0, n);
  }
  getBoundingClientRect() { return { left: 0, top: 0, bottom: 76, width: 100, height: 76 }; }
  cloneNode() {
    const n = new PageNode(this.tag, this.doc);
    Object.assign(n.attrs, this.attrs);
    n.value = this.value;
    return n;
  }
}
Object.defineProperty(PageNode.prototype, "type", { get() { return this.attrs.type || ""; }, set(v) { this.attrs.type = String(v); } });

// (`home`: what the page has of the launcher, or of a window of its own: GCInShell.)
async function open(answers, { settings, home = settings ? { settings } : null } = {}) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const root = parse(read("inspect.html"), doc, PageNode);
  const first = new Set();
  const listen = (type, fn, capture) => { (doc.on[type] ||= []).push(fn); if (capture) first.add(fn); };
  Object.assign(doc, {
    documentElement: root, body: new PageNode("body", doc),
    getElementById: (id) => root.all().find((n) => n.id === id) || null,
    createElement: (tag) => new PageNode(tag, doc),
    querySelector: (s) => root.querySelector(s), querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: listen, removeEventListener: (type, fn) => (doc.on[type] = (doc.on[type] || []).filter((f) => f !== fn)),
  });
  const p = { doc, $: doc.getElementById, calls: [], left: 0 };
  const heard = {};
  const store = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  };
  const context = {
    console, document: doc, localStorage: store(), sessionStorage: store(), queueMicrotask,
    Option: function (text, value) { const n = new PageNode("option", doc); n.append(text); n.value = value; return n; },
    setInterval() {}, clearInterval() {}, clearTimeout() {}, setTimeout: (fn, ms = 0) => (ms ? 0 : setImmediate(fn)),
    requestAnimationFrame: (fn) => setImmediate(fn),
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
    // (Less motion: a card turns at once.)
    matchMedia: () => ({ matches: true, addEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => "" }),
    applyAppearance() {}, addEventListener() {},
    ...(home ? { GCInShell: home } : {}),
    __TAURI__: {
      core: { invoke: async (cmd, args) => {
        p.calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
        const a = answers[cmd];
        const got = typeof a === "function" ? await a(args) : a;
        return got === undefined ? null : structuredClone(got);
      } },
      event: { listen: async (name, fn) => ((heard[name] ||= []).push(fn), () => {}) },
      window: { getCurrentWindow: () => ({ hide: async () => { p.left += 1; }, setAlwaysOnTop: async () => {} }) },
    },
  };
  context.window = context.parent = context;
  vm.createContext(context);
  for (const [, f] of read("inspect.html").matchAll(/<script src="([^"]+)"/g)) {
    if (!["inshell.js", "theme.js", "eager.js"].includes(f)) vm.runInContext(read(f), context, { filename: f });
  }
  await flush();
  return Object.assign(p, {
    has: (code) => vm.runInContext(code, context),
    text: (id) => p.$(id).textContent,
    find: (s) => root.querySelector(s),
    asked: () => p.calls.splice(0).map(([c]) => c).filter((c) => !["appearance", "inspect_setup"].includes(c)),
    // The same with what was asked for.
    sent: () => p.calls.splice(0).filter(([c]) => !["appearance", "inspect_setup", "inspect_piece", "inspect_against"].includes(c)),
    // Esc where the keys are: whether the page was left by it (the capturing listeners first, as
    // the browser goes).
    async esc() {
      const was = p.left;
      let stopped = false;
      const e = { key: "Escape", target: doc.activeElement || doc.body, preventDefault() {}, stopPropagation: () => (stopped = true) };
      const all = [...doc.on.keydown];
      for (const fn of all.filter((f) => first.has(f))) fn(e);
      if (!stopped) for (const fn of all.filter((f) => !first.has(f))) fn(e);
      await flush();
      return p.left > was;
    },
    async tell(event, payload) { for (const fn of heard[event] || []) fn({ payload }); await flush(); },
    async click(n) {
      n = typeof n === "string" ? root.querySelector(n) : n;
      assert.ok(n && !n.disabled, "something to click");
      n.fire("click", { stopPropagation() {} });
      await flush();
    },
    // Every word there is and every title, wherever it stands.
    words: () => root.all().flatMap((n) => [n.title, n.getAttribute("aria-label"), n.getAttribute("placeholder"), ...n.kids.filter((k) => typeof k === "string")]).filter(Boolean),
  });
}

// The parts of `words` (between its .*) are in the text, in that order. One after another and not
// as one pattern: a long one that doesn't fit takes minutes to say so.
function says(text, words, why = "") {
  let from = 0;
  for (const part of words.source.split(".*")) {
    const m = new RegExp(part).exec(text.slice(from));
    assert.ok(m, `${why ? `${why}: ` : ""}/${part}/ isn't in, or not after what's before it: ${text.slice(from, from + 400)}`);
    from += m.index + m[0].length;
  }
}

// ---------------------------------------------------------------- someone made up

const part = (share, weight = share) => ({ share, of_largest: 0.9, weight, elsewhere: false });
const piece = (slot, group, label, name, more) => ({ slot, id: 1000 + slot, group, label, name, grade: "Unique", enchant: 12, exceed: 0, icon: "", ...more });
const GEAR = [piece(1, "weapons", "weapon", "Test Blade", { exceed: 3 }), piece(3, "armour", "helmet", "Test Helm"), piece(5, "armour", "torso", ""), piece(10, "accessories", "necklace", "Test Necklace"), piece(22, "accessories", "amulet", "Test Amulet", { enchant: 10 }), piece(41, "arcana", "arcana", "Test Chalice", { enchant: 3 })];
const NONE = { level: 86, category: "", soul_bind: "100", max_enchant: 15, max_exceed: 5, rerolls: 4, grade: null, plan: null, ideal: null, stone_slots: 0, theostone_slots: 0, main: [], lines: [], skills: [], stones: [], theostones: [], set: null };
const ideal = { have: 1, lines: [{ name: "Combat Speed", value: "13.0%", skill: false, share: 1, elsewhere: false, have: false }, { name: "Might", value: "32", skill: false, share: 0.94, elsewhere: false, have: true }] };
const plan = (score, more) => ({ rerolls: [{ name: "Status Resist", now: 0 }], reset_all: false, hopes: [{ name: "Combat Speed", skill: false, share: 1, adds: 16.4, elsewhere: false }, { name: "Impact Hit", skill: true, share: 0.4, adds: 8.2, elsewhere: false }], potential: { score, letter: "S+" }, room: 1, room_adds: 12.3, ...more });
const DETAIL = {
  1: { ...NONE, category: "Staff", grade: { score: 48, letter: "S" }, ideal, plan: plan(60), lines: [{ id: "STR", name: "Might", value: "31", part: part(0.94) }, { id: "X", name: "Status Resist", value: "4%", part: part(0) }], main: [{ name: "Attack", value: "486", extra: "146" }] },
  3: { ...NONE, soul_bind: "76.1", grade: { score: 16, letter: "B" }, ideal, plan: plan(70), stone_slots: 3, lines: [{ id: "HP", name: "HP", value: "189", part: part(0) }], skills: [{ id: 7, name: "Made-up Promise", level: 1, icon: null, part: part(0.3) }], stones: [{ name: "Block", value: "+20", grade: "Rare" }], theostone_slots: 1 },
  5: { ...NONE, grade: { score: 30, letter: "A" }, ideal, plan: plan(35, { rerolls: [], potential: { score: 30.1, letter: "A" } }), lines: [{ id: "HP", name: "HP", value: "100", part: part(0.5) }] },
  10: { error: true },
  22: { ...NONE, max_enchant: 10, max_exceed: 0, rerolls: 0, main: [{ name: "Penetration", value: "700", extra: "300" }] },
  41: { ...NONE, category: "Chalice", max_enchant: 5, level: 80, grade: { score: 40, letter: "S" }, ideal: { have: 0, lines: [{ name: "Made-up Slam", value: "+4", skill: true, share: 0.8, elsewhere: false, have: false }, { name: "Made-up Cut", value: "+3", skill: true, share: 0.003, elsewhere: false, have: false }] }, plan: { ...plan(0), rerolls: [{ name: "Made-up Blow", now: 9 }], hopes: [{ name: "Made-up Slam", skill: true, share: 0.8, adds: 0, elsewhere: false }], potential: null, room: 0, room_adds: 0 }, skills: [{ id: 8, name: "Made-up Blow", level: 3, icon: null, part: part(0.1) }], main: [{ name: "Time [Siel]", value: "20", extra: "5" }], set: { name: "Test Vigor", worn: 2, bonuses: [{ pieces: 2, text: "+60 Attack" }, { pieces: 4, text: "+150 Attack" }] } },
};
const WHO = (name, more) => ({
  key: `key-${name}`, name, server: 2503, server_name: "Testholm", region: "Test", class: "Chanter", level: 45, race: "Asmodians", legion: "Made-up Legion", title: "Made-up Vanguard", title_grade: "Special",
  fetched_ms: 1_796_900_400_000, combat_power: 186815, gear_score: 2896, portrait: null,
  stats: [{ name: "Might", value: 97, kind: "main", effects: ["Attack increase +9.7%"] }, { name: "Time [Siel]", value: 76, kind: "divine", effects: ["Combat Speed +7.6%"] }],
  titles: { owned: 228, total: 307, worn: [{ category: "offensive", name: "Test Title", grade: "Unique", owned: 75, total: 106, effects: ["Attack Bonus +34"] }] },
  boards: [{ id: 81, name: "Testekan", open: 63, total: 88 }, { id: 82, name: "Testikel", open: 40, total: 152 }],
  gear: GEAR, pet: { name: "Test Kumiho", level: 3, icon: null }, wings: { name: "Test Wings", grade: "Unique", enchant: 2, icon: null },
  skills: [{ id: 1, name: "Made-up Cut", level: 16, group: "active", equipped: true, icon: null }, { id: 2, name: "Made-up Slam", level: 22, group: "active", equipped: false, icon: null }, { id: 3, name: "Made-up Promise", level: 18, group: "passive", equipped: false, icon: null }],
  ...more,
});
const RIVAL = () => WHO("Player-B", { combat_power: 235387, skills: WHO("").skills.map((s) => ({ ...s, level: s.id === 3 ? s.level : s.level + 10 })), boards: [{ id: 81, name: "Testekan", open: 67, total: 88 }, { id: 82, name: "Testikel", open: 111, total: 152 }], stats: [{ name: "Might", value: 97, kind: "main", effects: [] }, { name: "Time [Siel]", value: 52, kind: "divine", effects: [] }] });
const SETUP = {
  enabled: true, search: true, legions: true, party: [{ name: "Player-B", server: 2503 }], favourites: [{ name: "Player-C", server: 2503 }], target: null, your_server: 2503, classes: ["Gladiator", "Chanter"],
  servers: [{ id: 2503, name: "Testholm", region: "Test", side: "Asmodian" }, { id: 2504, name: "Testmere", region: "Test", side: "Asmodian" }],
  grades: { available: true, mode: "pve", modes: ["pve", "pvp", "all"], system: "kisk", systems: ["kisk", "aion2index"], letters: [[90, "BiS"], [55, "S+"], [35, "S"], [22, "A"], [12, "B"], [5, "C"], [0, "D"]], taken: "2026-01-02" },
};
const NODE = (row, col, more) => ({ row, col, kind: "stat", grade: "Common", name: "HP", effects: ["HP +100"], open: true, ...more });
const ANSWERS = {
  inspect_setup: SETUP,
  inspect_lookup: ({ name }) => { if (name === "Nobody") throw "no character named Nobody on Testholm"; return name === "Player-B" ? RIVAL() : WHO(name); },
  inspect_piece: ({ slot }) => { if (DETAIL[slot].error) throw "the index has no detail for this piece"; return { slot, ...DETAIL[slot] }; },
  inspect_board: ({ board }) => ({ id: board, nodes: [NODE(1, 1), NODE(1, 2, { kind: "skill", grade: "Rare", name: "Skill Level Up - Made-up Cut", effects: ["Made-up Cut +1"], open: false })], stats: [{ name: "HP", value: board, percent: false }], skills: [{ name: "Made-up Cut", value: 1, percent: false }] }),
  inspect_against: { mode: "pve", players: 758 },
  find_ranked: ({ class: c, page }) => ({ rows: [0, 1, 2].map((i) => ({ rank: i + 1 + (page - 1) * 50, name: `Ranked-${page}${"ABC"[i]}`, class: c || "Chanter", level: 45, gear_score: 3000 + i * 10, combat_power: 9000 - i, updated: "9 minutes ago" })), total: 87017, page, more: page < 2 }),
};
const full = async (more = {}, options) => {
  const p = await open({ ...ANSWERS, ...more }, options);
  await p.tell("inspect-select", { name: "Player-A", server: 2503, hint: null });
  return p;
};

await run({
  async "every tab says what's known of them, and no word or title has a bracket round it"() {
    const p = await full();
    const words = [];
    const look = () => words.push(...p.words());
    says(p.text("who"), /Made-up Vanguard.*Player-A.*Chanter.*Level 45.*Made-up Legion.*Testholm, Test.*186,815Combat power.*2,896Gear score.*A31Gear grade/);
    says(p.text("gear"), /Gear5 pieces.*Test Blade\+12 weapon exceed 3.*S48.*Test Helm.*B16.*Unnamed.*A30.*Test Amulet.*ArcanaGraded by our own estimate.*Test Chalice.*S40/);
    says(p.text("piece"), /\+12 Test BladeWeapon, StaffLevel 86Exceeded 3 times.*S48.*LinesRollCarried by.*Might3194%.*Status Resist4%–.*BaseAttack 486 \(\+146\).*To raise it.*RerollStatus Resist/);
    says(p.text("stats"), /97Might.*Time Siel76.*Titles228 of 307.*OffensiveTest Title75 of 106Attack Bonus \+34.*Testekan63 of 88.*Test KumihoLevel 3.*\+2 Test WingsWings/);
    says(p.text("skills"), /Skills2, 1 off their bars.*Made-up Cut16.*Made-up Slam22.*Passives1.*Made-up Promise18/);
    assert.match(p.text("sources"), /aion2\.plaync\.com\. Grades as kisk\.app, counts by cielui\.com, 2026-01-02, of the PvE gear of 758 top Chanters in Korea\.$/);
    look();
    await p.click('[data-piece="41"]');
    says(p.text("piece"), /Made-up Blow\+310%.*GivesTime Siel 20 \(\+5\).*Test Vigor, 2 worn2 pieces: \+60 Attack4 pieces/);
    look();
    await p.click('[data-tab="upgrades"]');
    says(p.text("up-list"), /^Most to gain.*1TTest HelmHelmet\+542TTest BladeWeapon\+12To fill in.*UnnamedHope for, add a line, enchant.*Test ChaliceEnchant, fewest carry, wanted$/);
    says(p.text("up-plan"), /Test HelmUp next.*B16S\+70Reroll.*Hope forCarried byAddsCombat Speed100%\+16Impact Hit \+140%\+8\.2Add a lineRoom for 1 more line.*up to \+12\.Bind76\.1% bound\. Bind its lines fully once the rerolls have landed\.Enchant\+12 of \+15Stones2 manastone slots empty of 3TheostoneNone set/);
    look();
    await p.click('[data-tab="daevanion"]');
    says(p.text("dv-boards"), /Testekan72%63 of 88 nodes.*Testikel26%/);
    says(p.text("dv-board"), /Testekan board63 of 88 nodes open.*StatUnique statRare skillLegend skillLocked/);
    assert.equal(p.$("dv-board").querySelectorAll(".dv-grid .dv-node").length, 2);
    says(p.text("dv-gives"), /This board givesHP\+81Skill levels.*Made-up Cut\+1/);
    says(p.text("dv-gives"), /Skill levelsThis board/);
    says(p.text("dv-all"), /Skill levelsAll boards/);
    says(p.text("dv-all"), /All boards giveHP\+163Skill levels.*Made-up Cut\+2/);
    look();
    await p.click('[data-tab="compare"]');
    says(p.text("cmp-picker"), /^Compare Player-A withCompare.*Player-B.*Player-C.*A name and server/);
    look();
    await p.click('#cmp-picker [data-look="Player-B"]');
    says(p.text("cmp-board"), /APlayer-AChanter 45, Made-up LegionAhead in 1 of 7.*BPlayer-B.*Ahead in 3 of 7.*186,815Combat power\+48,572235,387.*Daevanion nodes/);
    says(p.text("cmp-list"), /What sets them apart.*APlayer-A aheadTime Siel7652\+24BPlayer-B ahead.*Testikel board40111\+71 nodes.*Made-up Cut1626\+10 levels.*Equipment.*Weapon.*Attributes.*97Might97.*Skills/);
    look();
    await p.click("#find");
    says(p.text("finder"), /ClassAll classesGladiatorChanterTestholm, all classes87,017 ranked, the top 3 shown.*Character.*Combat powerRead1Ranked-1AChanter453,0009,0009m agoCompare.*Next 50Open on aion2index\.com.*From aion2index\.com's rankings/);
    look();
    assert.ok(words.length > 1500, String(words.length));
    for (const w of words) assert.ok(!/\[[^\]]*\]/.test(w), w);
  },

  async "a piece picked is open beside the gear, and nobody is asked for it"() {
    const p = await full();
    assert.equal(p.find('[data-piece="1"]').getAttribute("aria-pressed"), "true", "the first to begin with");
    p.asked();
    await p.click('#parts [data-value="stats"]');
    await p.click('[data-piece="3"]');
    assert.match(p.text("piece"), /^T\+12 Test HelmHelmetLevel 86Bound 76\.1%/);
    assert.equal(p.$("rest").dataset.part, "piece", "shown, whatever stood there");
    assert.deepEqual(p.$("gear").querySelectorAll('[aria-pressed="true"]').map((b) => b.dataset.piece), ["3"]);
    assert.equal(p.doc.querySelectorAll("[data-slot]").length, 1, "one card");
    await p.click('[data-piece="10"]');
    assert.match(p.text("piece"), /The index has no detail for this piece\./);
    assert.ok(!p.$("piece").querySelector(".in-flip"));
    await p.click('[data-tab="upgrades"]');
    await p.click('[data-key="up-1"]');
    assert.match(p.text("up-plan"), /^T\+12 Test Blade/);
    assert.deepEqual(p.asked(), []);
  },

  async "a piece still to come is said so, and its row, the card and the plan fill in as it does"() {
    const waiting = [];
    const p = await full({ inspect_piece: (a) => new Promise((ok) => waiting.push([a.slot, () => ok({ slot: a.slot, ...DETAIL[a.slot] })])) });
    says(p.text("piece"), /Test Blade.*Reading it…/);
    assert.match(p.text("up-said"), /Reading their pieces, 0 of 6…/);
    const come = async (slot) => { waiting.find(([s]) => s === slot)[1](); await flush(); };
    await come(1);
    says(p.text("piece"), /S48.*Might31/);
    says(p.text("up-plan"), /^T\+12 Test Blade.*Up next/);
    await come(3);
    says(p.text("up-plan"), /^T\+12 Test Helm.*Up next/, "the most to gain leads while nothing is picked");
    await p.click('[data-tab="upgrades"]');
    await p.click('[data-key="up-1"]');
    await come(5);
    assert.match(p.text("up-plan"), /^T\+12 Test Blade/, "the one picked stays");
    assert.ok(!p.text("up-plan").includes("Up next"));
    assert.equal(p.find('[data-key="up-1"]').getAttribute("aria-pressed"), "true");
  },

  async "a graded piece turns to the best of its slot by its corner or by the choice, which say the same"() {
    const p = await full();
    const up = () => [p.find(".in-card").classList.contains("flipped"), p.find('.ip-faces [data-value="best"]').getAttribute("aria-checked"), p.find(".in-flip").getAttribute("aria-pressed")];
    says(p.find(".in-face.back").textContent, /Best weapon for a ChanterTheirs has 1 of these 2.*BiS100.*Combat Speed13\.0%100%Might3294%/);
    assert.deepEqual(up(), [false, "false", "false"]);
    await p.click(".in-flip");
    assert.deepEqual(up(), [true, "true", "true"]);
    await p.click('.ip-faces [data-value="own"]');
    assert.deepEqual(up(), [false, "false", "false"]);
    await p.click('.ip-faces [data-value="best"]');
    await p.click('[data-piece="22"]');
    assert.ok(!p.$("piece").querySelector(".in-flip"), "one that isn't graded has none");
    assert.equal(p.$("piece").querySelector(".ip-faces").hidden, true);
    await p.click('[data-piece="1"]');
    assert.deepEqual(up(), [true, "true", "true"], "as it was left");
  },

  async "an Arcana's best is of its own kind of card, and a skill is wanted only when it lacks a better one"() {
    const back = (p) => p.find(".in-face.back");
    const all = (p) => p.$("piece").textContent;
    const p = await full();
    await p.click('[data-piece="41"]');
    says(back(p).textContent, /Best Chalice for a ChanterTheirs has 0 of these 2BiS100.*SkillLevelCarried by.*Made-up Slam\+480%Made-up Cut\+3<1%$/);
    assert.match(p.find(".in-face.back .in-card-sub").title, /^Of the skills a Chalice can carry, the ones top Chanters carry most on their gear$/);
    assert.match(p.find(".in-flip").title, /^The best Chalice for a Chanter: the skills to aim for/);
    says(all(p), /Enchant\+3 of \+5\. Each level raises one of its skills\.Fewest carryMade-up BlowWantedCarried byMade-up Slam80%/);
    assert.ok(!/It can hold/.test(back(p).textContent));
    assert.ok(p.words().every((w) => !/four most carried|every enchant on/.test(w)));
    // One with the best skills there are for it, few as carry them: nothing to want. A lower
    // grade is named, and one of stats only has no skills to raise and no best.
    const card = (gear, detail) => full({ inspect_lookup: ({ name }) => WHO(name, { gear: [{ ...GEAR[5], ...gear }] }), inspect_piece: ({ slot }) => ({ slot, ...DETAIL[41], ...detail }) });
    const q = await card({ grade: "Legend" }, { plan: { ...DETAIL[41].plan, rerolls: [], hopes: [] } });
    says(back(q).textContent, /Best Legend Chalice for a Chanter/);
    says(all(q), /Each level adds a skill or raises one\./);
    assert.ok(!/Fewest carry|Wanted/.test(all(q)));
    // Its score is of its own grade's best, and its badge says so; a Unique one's needn't.
    const badgeOf = (page) => page.$("gear").querySelector('[data-piece="41"] .in-grade').title;
    assert.match(badgeOf(q), /100 is the best Legend Chalice there can be.*\nA Unique one is held against a better card than that, so the two scores don't compare$/);
    assert.ok(!/two scores/.test(badgeOf(p)));
    const r = await card({ name: "Test Key" }, { category: "Key", grade: null, plan: null, ideal: null, skills: [] });
    says(all(r), /Enchant\+3 of \+5\.$/);
    assert.ok(!back(r) && !r.$("piece").querySelector(".in-flip"));
  },

  async "compared: an Arcana below Unique says its score is of its own grade"() {
    const p = await full({ inspect_lookup: ({ name }) => WHO(name, { gear: GEAR.map((g) => (g.slot === 41 && name === "Player-B" ? { ...g, grade: "Legend" } : g)) }) });
    await p.click('[data-tab="compare"]');
    await p.click('#cmp-picker [data-look="Player-B"]');
    const sides = p.$("cmp-list").querySelectorAll(".cmp-piece").filter((c) => /Test Chalice/.test(c.textContent));
    assert.equal(sides.length, 2);
    const [mine, theirs] = sides;
    says(mine.textContent, /S40.*Level 80/);
    says(theirs.textContent, /S40.*Level 80, scored as a Legend/);
    assert.ok(!/scored as/.test(mine.textContent));
    assert.match(mine.querySelector(".in-grade").title, /^Grade S, 40\.0 of 100, our own estimate\n100 is the best Chalice there can be$/);
    assert.match(theirs.querySelector(".in-grade").title, /\n100 is the best Legend Chalice there can be\nA Unique one is held/);
    // A piece of gear has its gear grade, whatever its rarity.
    const blade = p.$("cmp-list").querySelectorAll(".cmp-piece").find((c) => /Test Blade/.test(c.textContent));
    assert.match(blade.querySelector(".in-grade").title, /^Gear grade S, 48\.0 of 100$/);
  },

  async "the best piece says when theirs can't hold all its lines"() {
    const six = { have: 1, lines: [0, 1, 2, 3, 4, 5].map((n) => ({ ...ideal.lines[n % 2], name: `Line ${n}` })) };
    const shown = async (system, rerolls) => {
      const p = await full({ inspect_setup: { ...SETUP, grades: { ...SETUP.grades, system } }, inspect_piece: ({ slot }) => ({ slot, ...DETAIL[1], rerolls, ideal: six }) });
      return p.find(".in-face.back .in-card-sub").textContent;
    };
    assert.equal(await shown("kisk", 3), "Theirs has 1 of these 6It can hold 4");
    assert.equal(await shown("kisk", 5), "Theirs has 1 of these 6");
    // (aion2index's best piece has only as many as theirs does.)
    assert.equal(await shown("aion2index", 3), "Theirs has 1 of these 6");
  },

  async "compared: levels are written whole, only what differs on asking, and someone else without losing the two"() {
    const p = await full();
    await p.click('[data-tab="compare"]');
    assert.equal(p.$("cmp-detail").hidden, true);
    await p.click('#cmp-picker [data-look="Player-B"]');
    assert.equal(p.$("cmp-picker").hidden, true);
    assert.ok(p.doc.body.classList.contains("ip-two"));
    const skills = () => p.$("cmp-list").querySelector('[data-part="skills"]').querySelectorAll(".cmp-duel").map((d) => d.querySelectorAll(".cmp-v").map((v) => v.textContent));
    assert.deepEqual(skills(), [["22", "32"], ["16", "26"], ["18", "18"]]);
    assert.ok(!p.$("cmp-list").classList.contains("cmp-diff-only"));
    await p.click("#cmp-diff");
    assert.ok(p.$("cmp-list").classList.contains("cmp-diff-only"));
    assert.equal(p.$("cmp-diff").getAttribute("aria-checked"), "true");
    assert.match(p.$("cmp-list").querySelector('[data-part="skills"]').textContent, /No difference$/, "the passives are level");
    await p.click('[data-key="slot-3"]');
    assert.equal(p.find('[data-key="slot-3"]').getAttribute("aria-expanded"), "true");
    assert.equal(p.$("cmp-list").querySelectorAll(".cmp-lines").length, 2);
    p.asked();
    await p.click('#cmp-views [data-value="skills"]');
    assert.equal(p.$("cmp-detail").dataset.view, "skills");
    await p.click('[data-key="someone"]');
    assert.equal(p.$("cmp-picker").hidden, false);
    assert.deepEqual(p.asked(), []);
    p.has('compareWith("Nobody", 2503)');
    await flush();
    assert.match(p.text("cmp-picker"), /No character named Nobody on Testholm\./);
    assert.match(p.text("cmp-board"), /Player-B/, "the two stay");
    p.has("compareWith('Player-A', 2503)");
    await flush();
    assert.match(p.text("cmp-picker"), /That's Player-A too: pick someone else\./);
    assert.equal(p.$("cmp-board").hidden, true);
    await p.click('[data-tab="sheet"]');
    assert.ok(!p.doc.body.classList.contains("ip-two"));
  },

  async "the ranking: a class or the next page is asked for on a click, an order isn't, and an error leaves the list"() {
    let down = false;
    const p = await full({ find_ranked: (a) => { if (down) throw "couldn't reach aion2index.com"; return ANSWERS.find_ranked(a); } });
    p.asked();
    await p.click("#find");
    assert.deepEqual(p.asked(), ["find_ranked"]);
    const names = () => p.$("fd-list").querySelectorAll(".fd-name").map((n) => n.textContent);
    assert.deepEqual(names(), ["Ranked-1A", "Ranked-1B", "Ranked-1C"]);
    await p.click('[data-key="by-gear"]');
    assert.deepEqual(names(), ["Ranked-1C", "Ranked-1B", "Ranked-1A"]);
    assert.equal(p.find('[data-key="by-gear"]').parentElement.getAttribute("aria-sort"), "descending");
    assert.match(p.find('[data-key="by-gear"]').title, /this isn't the whole server's order/);
    assert.deepEqual(p.asked(), []);
    await p.click('[data-key="next"]');
    assert.equal(names().length, 6);
    assert.deepEqual(p.asked(), ["find_ranked"]);
    down = true;
    await p.click('[data-key="ask"]');
    assert.equal(p.text("fd-said"), "Couldn't reach aion2index.com. Showing the list as last read.");
    assert.equal(names().length, 6);
    await p.click('[data-key="class-Gladiator"]');
    says(p.text("fd-list"), /Couldn't read the ranking.*List them/);
    down = false;
    await p.click('[data-key="ask"]');
    assert.match(p.text("fd-what"), /Testholm, Gladiators/);
    p.asked();
    await p.click(p.$("fd-list").querySelector(".fd-vs"));
    assert.equal(p.$("finder").hidden, true);
    says(p.text("cmp-board"), /Player-A.*Ranked-1/);
    // The arrow keys only go along the tabs and the classes: opening one asks a site.
    assert.equal(p.$("tabs").dataset.arrows, "go");
    assert.ok(p.$("fd-classes").classList.contains("gk-list"));
  },

  async "someone in a window of their own: by the button at their name, or a row's, with this page as it was"() {
    const done = [];
    const home = { popped: false, say: (text) => done.push(["say", text]), title: (text) => done.push(["title", text]), keep: (fn) => (home.kept = fn) };
    let full6 = false;
    const p = await full({ open_inspect: () => { if (full6) throw "six Inspect windows are open: close one first"; } }, { home });
    const own = (name, hint) => ["open_inspect", { name, server: 2503, hint, window: true }];
    p.sent();
    await p.click("#who .in-out");
    assert.equal(p.find("#who .in-out").title, "Open Player-A in a new window");
    assert.deepEqual(p.sent(), [own("Player-A", null)]);
    await p.click("#find");
    p.sent();
    const rows = () => p.$("fd-list").querySelectorAll(".fd-out");
    assert.deepEqual([rows().length, rows()[1].title], [3, "Open Ranked-1B in a new window"]);
    await p.click(rows()[1]);
    const [[, { hint }]] = p.calls;
    assert.deepEqual([Object.keys(hint).sort(), hint.class], [["class", "combat_power", "gear_score", "level"], p.has("found.rows[1].class")]);
    assert.deepEqual(p.sent(), [own("Ranked-1B", hint)]);
    // (The same for Ctrl+click on the name: eager.js reads it there.)
    assert.deepEqual(JSON.parse(p.$("fd-list").querySelectorAll(".fd-name")[1].dataset.lookHint), hint);
    assert.equal(p.$("finder").hidden, false, "the list stays");
    full6 = true;
    await p.click(rows()[0]);
    assert.deepEqual(done.filter(([what]) => what === "say"), [["say", "Six Inspect windows are open: close one first."]]);
    // It saves where it is without being left.
    home.kept();
    assert.deepEqual(JSON.parse(p.has('sessionStorage.getItem("inspect-kept")')).name, "Player-A");
    // The strip says whom it's on, and nobody where there is none.
    assert.deepEqual(done.filter(([what]) => what === "title").at(-1), ["title", "Player-A"]);
    p.has('say("Nobody", "made up")');
    assert.deepEqual(done.at(-1), ["title", ""]);
    // In a window of its own there's no button for the same one again; and none out of the launcher.
    for (const at of [{ ...home, popped: true }, null]) {
      const q = await full({}, { home: at });
      assert.deepEqual([!!q.find("#who .in-fav"), !!q.find("#who .in-out")], [true, false]);
    }
  },

  async "a class goes by the app's name wherever it's written, and by the index's in what's asked"() {
    const p = await full({
      inspect_setup: { ...SETUP, classes: ["Gladiator", "Spiritmaster"] },
      inspect_lookup: ({ name }) => WHO(name, { class: "Spiritmaster" }),
    });
    assert.match(p.text("who"), /Elementalist/);
    assert.deepEqual(p.calls.filter(([c]) => c === "inspect_against").map(([, a]) => a), [{ class: "Spiritmaster" }]);
    p.sent();
    await p.click("#find");
    await p.click('[data-key="class-Spiritmaster"]');
    assert.equal(p.sent().at(-1)[1].class, "Spiritmaster");
    assert.equal(p.find('[data-key="class-Spiritmaster"]').textContent, "Elementalist");
    assert.match(p.text("fd-what"), /Testholm, Elementalists/);
    assert.match(p.text("fd-list"), /Ranked-1AElementalist/);
    await p.click('[data-key="site"]');
    assert.equal(p.sent().at(-1)[1].class, "Spiritmaster");
    const words = p.words();
    assert.ok(!words.some((w) => /Spiritmaster/.test(w)), words.find((w) => /Spiritmaster/.test(w)));
    assert.ok(words.some((w) => w.includes("for an Elementalist")) && !words.some((w) => /\ba [AEIO]\w+ist\b/.test(w)));
  },

  async "Refresh pressed by the keys has them again once the index has answered, if they went nowhere else"() {
    for (const elsewhere of [false, true]) {
      // (Hidden while it's asked, it has them no more: as a browser does it.)
      const p = await full({ inspect_lookup: ({ name }) => ((p0 && (p0.doc.activeElement = elsewhere ? p0.$("name") : p0.doc.body)), WHO(name)) });
      var p0 = p;
      p.$("again").focus();
      await p.click("#again");
      assert.equal(p.$("again").hidden, false);
      assert.equal(p.doc.activeElement.id, elsewhere ? "name" : "again");
      p0 = null;
    }
  },

  async "each control asks for what it says, or shows it"() {
    const names = ["Player-C", "Player-D", "Player-E"].map((name) => ({ name, server: 2503 }));
    const p = await full({
      inspect_setup: { ...SETUP, favourites: names },
      set_inspect_favourite: ({ name, on }) => (on ? [...names, { name, server: 2503 }] : names.filter((f) => f.name !== name)),
      order_inspect_favourites: ({ order }) => order,
    });
    p.sent();
    // ---- the star, the favourites
    await p.click("#who .in-fav");
    assert.deepEqual(p.sent(), [["set_inspect_favourite", { name: "Player-A", server: 2503, on: true }]]);
    assert.equal(p.find("#who .in-fav").getAttribute("aria-pressed"), "true");
    await p.click("#who .in-fav");
    assert.deepEqual(p.sent(), [["set_inspect_favourite", { name: "Player-A", server: 2503, on: false }]]);
    assert.equal(p.$("favs").querySelector(".in-chip-x"), null);
    await p.click("#favs .in-fav-more");
    const shown = () => p.$("favs").querySelectorAll(".in-fav-chip").map((c) => c.dataset.name);
    assert.deepEqual(shown(), ["Player-E", "Player-D", "Player-C"], "the newest first");
    const list = p.find("#favs .in-fav-list");
    const [from, , to] = p.$("favs").querySelectorAll(".in-fav-chip");
    p.doc.elementFromPoint = () => to;
    list.fire("pointerdown", { target: from, button: 0, pointerId: 1, clientX: 5, clientY: 5 });
    list.fire("pointermove", { target: from, pointerId: 1, clientX: 90, clientY: 5 });
    list.fire("pointerup", { target: from, pointerId: 1, clientX: 90, clientY: 5 });
    await flush();
    assert.deepEqual(p.sent(), [["order_inspect_favourites", { order: ["Player-E", "Player-C", "Player-D"].map((name) => ({ name, server: 2503 })) }]], "kept the newest last");
    assert.deepEqual(shown(), ["Player-D", "Player-C", "Player-E"]);
    await p.click(p.$("favs").querySelector('[data-name="Player-C"]').querySelector(".in-chip-x"));
    assert.deepEqual(p.sent(), [["set_inspect_favourite", { name: "Player-C", server: 2503, on: false }]]);
    assert.deepEqual(shown(), ["Player-E", "Player-D"]);
    // ---- the head
    await p.click('#modes [data-value="pvp"]');
    await p.click('#systems [data-value="aion2index"]');
    await p.click("#who .in-legion");
    assert.deepEqual(p.sent(), [["set_inspect_grades", { mode: "pvp" }], ["set_inspect_grading", { system: "aion2index" }], ["open_legions", { server: 2503, legion: "Made-up Legion" }]]);
    await p.click('#modes [data-value="pve"]');
    assert.deepEqual(p.sent(), [], "the one it's by already");
    await p.click("#again");
    assert.deepEqual(p.sent(), [["inspect_lookup", { name: "Player-A", server: 2503, fresh: true, shown: true }]]);
    // ---- the views' own choices
    for (const part of ["stats", "skills", "piece"]) {
      await p.click(`#parts [data-value="${part}"]`);
      assert.equal(p.$("rest").dataset.part, part);
      assert.equal(p.find(`#parts [data-value="${part}"]`).getAttribute("aria-checked"), "true");
    }
    await p.click('[data-tab="daevanion"]');
    p.sent();
    await p.click('[data-key="board-82"]');
    says(p.text("dv-board"), /^Testikel board40 of 152 nodes open/);
    assert.equal(p.find('[data-key="board-82"]').getAttribute("aria-pressed"), "true");
    await p.click('#dv-what [data-value="all"]');
    assert.equal(p.$("dv-lists").dataset.part, "all");
    assert.deepEqual(p.sent(), []);
    // ---- the search
    p.$("name").value = " Player-D ";
    p.$("server").value = "2504";
    p.$("search").fire("submit");
    await flush();
    assert.deepEqual(p.sent(), [["inspect_lookup", { name: "Player-D", server: 2504, fresh: false, shown: true }]]);
    // ---- the ranking's own page
    await p.click("#find");
    p.sent();
    await p.click('[data-key="class-Chanter"]');
    await p.click('[data-key="site"]');
    assert.deepEqual(p.sent().at(-1), ["open_aion2index", { server: 2504, class: "Chanter", page: 1, legion: null }]);
  },

  async "compared: swapped, stopped, and someone typed in"() {
    const p = await full();
    await p.click('[data-tab="compare"]');
    p.sent();
    const form = p.$("cmp-picker").querySelector(".cmp-pick");
    form.querySelector("input").value = "Player-B";
    form.querySelector(".ip-server").value = "2504";
    form.fire("submit");
    await flush();
    assert.deepEqual(p.sent(), [["inspect_lookup", { name: "Player-B", server: 2504, fresh: false }]]);
    says(p.text("cmp-board"), /APlayer-A.*BPlayer-B/);
    await p.click('[data-key="swap"]');
    assert.deepEqual(p.sent(), [["inspect_lookup", { name: "Player-B", server: 2503, fresh: false, shown: true }]]);
    says(p.text("cmp-board"), /APlayer-B.*BPlayer-A/);
    await p.click('[data-key="stop"]');
    assert.deepEqual([p.$("cmp-detail").hidden, p.$("cmp-picker").hidden], [true, false]);
    assert.deepEqual(p.sent(), []);
  },

  async "compared, and asked for again: the two stay as they stand, it's said, and once is enough"() {
    let wait = null;
    let down = false;
    const p = await full({ inspect_lookup: async (a) => { if (wait) await wait.come; if (down) throw "couldn't reach the index"; return ANSWERS.inspect_lookup(a); } });
    const hold = () => { let go; wait = { come: new Promise((ok) => (go = ok)) }; wait.go = () => { wait = null; go(); return flush(); }; };
    await p.click('[data-tab="compare"]');
    await p.click('#cmp-picker [data-look="Player-B"]');
    p.sent();
    hold();
    await p.click('[data-key="again"]');
    assert.equal(p.$("cmp-picker").hidden, true);
    says(p.text("cmp-board"), /Ahead in 1 of 7.*Asking again…/);
    await p.click('[data-key="again"]');
    assert.deepEqual(p.sent(), [["inspect_lookup", { name: "Player-B", server: 2503, fresh: true }]]);
    await wait.go();
    assert.ok(!p.text("cmp-board").includes("Asking again"));
    // Graded another way meanwhile, the look is dropped, and nothing goes on saying it's made.
    hold();
    await p.click('[data-key="again"]');
    await p.tell("inspect-grades", "pvp");
    await wait.go();
    await p.click('#cmp-views [data-value="skills"]');
    assert.ok(!p.text("cmp-board").includes("Asking again"));
    assert.equal(p.$("cmp-picker").hidden, true);
    // Someone else is said in the picker, which stays for it.
    await p.click('[data-key="someone"]');
    hold();
    await p.click('#cmp-picker [data-look="Player-C"]');
    assert.equal(p.$("cmp-picker").hidden, false);
    assert.match(p.text("cmp-picker"), /Looking Player-C up…/);
    await wait.go();
    assert.equal(p.$("cmp-picker").hidden, true);
    // What went wrong is said there too, and the button shuts it.
    down = true;
    await p.click('[data-key="again"]');
    assert.match(p.text("cmp-picker"), /Couldn't reach the index\./);
    assert.equal(p.find('[data-key="someone"]').getAttribute("aria-expanded"), "true");
    await p.click('[data-key="someone"]');
    assert.equal(p.$("cmp-picker").hidden, true);
  },

  async "Esc takes back what's typed, then the picker over the two, and only then leaves"() {
    const p = await full();
    await p.click('[data-tab="compare"]');
    await p.click('#cmp-picker [data-look="Player-B"]');
    await p.click('[data-key="someone"]');
    const box = p.$("cmp-picker").querySelector("input");
    assert.equal(p.doc.activeElement, box);
    box.value = "Pla";
    assert.equal(await p.esc(), false);
    assert.equal(p.$("cmp-picker").hidden, false, "the name only");
    box.value = "";
    assert.equal(await p.esc(), false);
    assert.equal(p.$("cmp-picker").hidden, true);
    assert.equal(p.doc.activeElement.dataset.key, "someone", "the keys where they came from");
    assert.equal(await p.esc(), true);
    // The name of who's shown, in the search's box, is none being typed.
    await p.click('[data-key="someone"]');
    p.$("name").focus();
    assert.equal(await p.esc(), false);
    assert.equal(p.$("cmp-picker").hidden, true);
    // With nobody to compare yet there's nothing to take back.
    await p.click('[data-key="stop"]');
    assert.equal(await p.esc(), true);
  },

  async "a wide window's two choices for four: the one that stands for the one picked is marked"() {
    const p = await full();
    await p.click('[data-tab="compare"]');
    await p.click('#cmp-picker [data-look="Player-B"]');
    const marked = () => p.$("cmp-views").querySelectorAll('[aria-checked="true"]').map((b) => b.dataset.value).join();
    await p.click('#cmp-views [data-value="skills"]');
    assert.equal(marked(), "skills");
    for (const b of p.$("cmp-views").querySelectorAll("button")) b.checkVisibility = () => !["equipment", "skills"].includes(b.dataset.value);
    p.has("pickView()");
    assert.equal(marked(), "attributes");
    p.has('cmpView = "equipment"; pickView()');
    assert.equal(marked(), "summary");
    // (Not shown at all: as it was picked.)
    for (const b of p.$("cmp-views").querySelectorAll("button")) b.checkVisibility = () => false;
    p.has("pickView()");
    assert.equal(marked(), "equipment");
  },

  async "whose gear they're graded by goes with them, and when they were read"() {
    let wait = null;
    let on = true;
    let down = false;
    const p = await full({ inspect_setup: () => ({ ...SETUP, enabled: on }), inspect_lookup: async (a) => { if (wait) await wait; if (down) throw "couldn't reach the index"; return ANSWERS.inspect_lookup(a); } });
    const whose = () => /top Chanters/.test(p.text("sources") + p.$("sources").title);
    assert.ok(whose());
    let come;
    wait = new Promise((ok) => (come = ok));
    await p.tell("inspect-select", { name: "Player-C", server: 2503 });
    assert.ok(!whose(), "not while someone else is looked up");
    wait = null;
    come();
    await flush();
    assert.ok(whose());
    await p.tell("inspect-select", { name: "Nobody", server: 2503 });
    assert.ok(!whose(), "nor with nobody");
    assert.match(p.text("sources"), /aion2\.plaync\.com\. Grades as kisk\.app, counts by cielui\.com/);
    await p.tell("inspect-select", { name: "Player-A", server: 2503 });
    assert.match(p.text("when"), /^As of/);
    down = true;
    await p.click("#again");
    assert.match(p.text("empty"), /^Couldn't look Player-A up/);
    assert.ok(!whose(), "nor with the one shown, asked for again and not come");
    down = false;
    await p.tell("inspect-select", { name: "Player-A", server: 2503 });
    on = false;
    await p.tell("inspect-changed");
    assert.match(p.text("empty"), /^Character lookups are off/);
    assert.deepEqual([p.$("again").hidden, p.text("when"), whose()], [true, "", false]);
    // Switched off while someone was being looked up, and on again: nobody, and it says so.
    on = true;
    await p.tell("inspect-changed");
    wait = new Promise((ok) => (come = ok));
    await p.tell("inspect-select", { name: "Player-A", server: 2503 });
    on = false;
    await p.tell("inspect-changed");
    on = true;
    await p.tell("inspect-changed");
    assert.match(p.text("empty"), /^Nobody looked up yet/);
    come();
    await flush();
    assert.equal(p.$("who").hidden, true, "what was asked before that isn't shown");
  },

  async "nobody to show: why, and the way to the switch"() {
    const p = await open(ANSWERS);
    assert.match(p.text("empty"), /^Nobody looked up yetLook a character up by name, or click the eye/);
    assert.deepEqual(["who", "views", "view"].map((id) => p.$(id).hidden), [true, true, true]);
    // (With it to open on you, and the meter not knowing who that is.)
    const unknown = await open({ ...ANSWERS, inspect_setup: { ...SETUP, own: true, you: null, opens_on: null } });
    says(unknown.text("empty"), /^The meter doesn't know your character yet.*log in/);
    await p.tell("inspect-select", { name: "Nobody", server: 2503 });
    assert.equal(p.text("empty"), "Couldn't look Nobody upNo character named Nobody on Testholm.");
    assert.equal(p.$("again").hidden, true);
    await p.tell("inspect-select", { name: "Player-A", server: 2503 });
    assert.deepEqual([p.$("empty").hidden, p.$("who").hidden, p.$("view").hidden], [true, false, false]);
    const opened = [];
    const off = await open({ ...ANSWERS, inspect_setup: { ...SETUP, enabled: false } }, { settings: (tab) => opened.push(tab) });
    assert.match(off.text("empty"), /^Character lookups are offWith them on, this page reads a character from the official character index, aion2\.plaync\.com, .*The switch is in Settings, General, Character lookups\.Open settings$/);
    await off.click(off.$("empty").querySelector("button"));
    assert.deepEqual(opened, ["general"]);
    assert.deepEqual([off.$("name").disabled, off.$("party").hidden, off.$("favs").hidden, off.$("find").hidden], [true, true, true, false]);
    // (Where the launcher has no such way, the words alone.)
    const alone = await open({ ...ANSWERS, inspect_setup: { ...SETUP, enabled: false } });
    assert.ok(!alone.$("empty").querySelector("button"));
  },

  async "someone with nothing, and no counts to grade by"() {
    const bare = await full({ inspect_lookup: ({ name }) => WHO(name, { gear: [], boards: [], skills: [], stats: [], titles: { owned: 0, total: 0, worn: [] }, pet: null, wings: null, legion: "", title: "" }) });
    assert.match(bare.text("gear"), /Nothing worn/);
    says(bare.text("stats"), /None worn\..*None open\..*None out\./);
    assert.match(bare.text("skills"), /No skills/);
    assert.match(bare.text("up-list"), /Nothing to do/);
    await bare.click('[data-tab="daevanion"]');
    assert.match(bare.text("dv-board"), /No boards open/);
    const plain = ({ slot }) => { const d = DETAIL[slot]; if (d.error) throw "made up"; return { slot, ...d, grade: null, plan: null, ideal: null, lines: d.lines.map((l) => ({ ...l, part: null })), skills: d.skills.map((l) => ({ ...l, part: null })) }; };
    const p = await full({ inspect_setup: { ...SETUP, grades: { ...SETUP.grades, available: false } }, inspect_piece: plain, inspect_against: null });
    assert.equal(p.$("grading").hidden, true);
    assert.equal(p.text("overall"), "");
    assert.ok(!p.text("sources").includes("cielui"));
    assert.match(p.text("up-said"), /No counts to grade by: only what's empty or not enchanted shows\./);
    assert.ok(!p.text("piece").includes("Carried by"));
    const none = await full({ inspect_against: null });
    assert.match(none.text("sources"), /, none for Chanter\.$/);
  },
});
