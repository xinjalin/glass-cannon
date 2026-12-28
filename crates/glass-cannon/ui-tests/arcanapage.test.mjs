// The arcana window's page (ui/arcana.js), run as the page has it (arcana.html's elements,
// arcanaplan.js, panel.js's helpers) around a stand-in for the app:
// node crates/glass-cannon/ui-tests/arcanapage.test.mjs (exits non-zero on a failure).
// A made-up character, skills and cards only.
//
// What it holds the page to: nothing is asked while its window is hidden but where it
// stands; your cards are read when it's shown, on [reload my cards] and when you're back on
// another character, and never with lookups off; cards of another class aren't planned from; a stepper never leaves the levels
// the app says can be reached, however fast it's clicked; one plan is asked for at a time,
// the last change's; keep, new card and family go into what's asked and what's saved; a card
// says what it is and what changes on it, up and down told apart; the skill levels are your
// own character's, and follow the plan; and everything from the app is text.

import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");

// ---------------------------------------------------------------- just enough of a page

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const VOID = new Set(["input", "img", "br", "meta", "link", "hr", "source"]);

class Node {
  constructor(tag, doc) {
    this.localName = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.attrs = {};
    this.kids = [];
    this.parentElement = null;
    this.on = {};
    this.dataset = {};
    this.style = {};
    this.scrollTop = 0;
    this.clientWidth = 320;
    this.disabled = false;
    this.onclick = null;
    this.title = "";
    this.label = "";
    this.type = "";
    this.placeholder = "";
    this._value = null;
    const self = this;
    this.classList = {
      add: (c) => self.classList.toggle(c, true),
      remove: (c) => self.classList.toggle(c, false),
      contains: (c) => self.className.split(" ").includes(c),
      toggle(c, force) {
        const has = self.className.split(" ").filter(Boolean);
        const on = force === undefined ? !has.includes(c) : !!force;
        self.className = (on ? [...new Set([...has, c])] : has.filter((x) => x !== c)).join(" ");
        return on;
      },
    };
  }
  get id() {
    return this.attrs.id || "";
  }
  get className() {
    return this.attrs.class || "";
  }
  set className(v) {
    this.attrs.class = String(v);
  }
  get hidden() {
    return "hidden" in this.attrs;
  }
  set hidden(v) {
    if (v) this.attrs.hidden = "";
    else delete this.attrs.hidden;
  }
  get options() {
    const out = [];
    const walk = (n) => {
      for (const k of n.kids) if (typeof k !== "string") k.localName === "option" ? out.push(k) : walk(k);
    };
    walk(this);
    return out;
  }
  get value() {
    if (this.localName === "option") return this._value != null ? this._value : this.textContent;
    if (this.localName === "select") return this._value != null ? this._value : this.options[0] ? this.options[0].value : "";
    return this._value != null ? this._value : "";
  }
  set value(v) {
    v = String(v);
    if (this.localName === "select" && !this.options.some((o) => o.value === v)) v = this.options[0] ? this.options[0].value : "";
    this._value = v;
  }
  get textContent() {
    return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join("");
  }
  set textContent(v) {
    this.replaceChildren(String(v));
  }
  get childNodes() {
    return this.kids;
  }
  get children() {
    return this.kids.filter((k) => typeof k !== "string");
  }
  setAttribute(k, v) {
    v = String(v);
    this.attrs[k] = v;
    if (k.startsWith("data-")) this.dataset[camel(k.slice(5))] = v;
    else if (k === "value") this._value = v;
    else if (k === "disabled") this.disabled = true;
    else if (k === "title") this.title = v;
    else if (k === "type") this.type = v;
  }
  getAttribute(k) {
    return k in this.attrs ? this.attrs[k] : null;
  }
  removeAttribute(k) {
    delete this.attrs[k];
  }
  append(...kids) {
    for (const k of kids) {
      if (typeof k !== "string") {
        if (k.parentElement) k.remove();
        k.parentElement = this;
      }
      this.kids.push(typeof k === "string" ? k : k);
    }
  }
  prepend(...kids) {
    const old = this.kids;
    this.kids = [];
    this.append(...kids);
    this.kids.push(...old);
  }
  replaceChildren(...kids) {
    for (const k of this.kids) if (typeof k !== "string") k.parentElement = null;
    this.kids = [];
    this.append(...kids);
  }
  replaceWith(n) {
    const p = this.parentElement;
    if (!p) return;
    const i = p.kids.indexOf(this);
    if (n.parentElement) n.remove();
    n.parentElement = p;
    p.kids[i] = n;
    this.parentElement = null;
  }
  remove() {
    if (this.parentElement) this.parentElement.kids = this.parentElement.kids.filter((k) => k !== this);
    this.parentElement = null;
  }
  addEventListener(type, fn) {
    (this.on[type] = this.on[type] || []).push(fn);
  }
  removeEventListener() {}
  fire(type, more) {
    const e = { type, target: this, key: undefined, stopped: false, preventDefault() {}, stopPropagation() { this.stopped = true; }, ...more };
    for (const fn of this.on[type] || []) fn(e);
    if (type === "click" && this.onclick) this.onclick(e);
    return e;
  }
  click() {
    assert.ok(!this.disabled, `${this.textContent}: not to be clicked, it's disabled`);
    this.fire("click");
  }
  focus() {
    this.doc.activeElement = this;
  }
  blur() {
    this.doc.activeElement = this.doc.body;
  }
  select() {
    this.selected = (this.selected || 0) + 1;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: 150 };
  }
  matches(part) {
    if (part.startsWith("#")) return this.id === part.slice(1);
    const m = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(part);
    if (m) return m[1] in this.attrs || (m[1].startsWith("data-") && camel(m[1].slice(5)) in this.dataset) ? m[2] === undefined || (this.attrs[m[1]] ?? this.dataset[camel(m[1].slice(5))]) === m[2].replace(/\\(.)/g, "$1") : false;
    return this.localName === part;
  }
  all() {
    return this.children.flatMap((k) => [k, ...k.all()]);
  }
  querySelectorAll(sel) {
    const parts = sel.trim().split(/\s+(?![^[]*\])/);
    const last = parts.pop();
    return this.all().filter((n) => {
      if (!n.matches(last)) return false;
      let want = parts.length - 1;
      for (let a = n.parentElement; a && want >= 0; a = a.parentElement) if (a.matches(parts[want])) want--;
      return want < 0;
    });
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  closest(sel) {
    const tags = sel.split(",").map((s) => s.trim());
    for (let n = this; n; n = n.parentElement) if (tags.some((t) => n.matches(t))) return n;
    return null;
  }
}

// The page's body as elements.
function parse(html, doc) {
  const body = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
  const root = new Node("html", doc);
  const stack = [root];
  const re = /<(\/?)([a-zA-Z0-9]+)((?:[^>"]|"[^"]*")*)>|([^<]+)/g;
  let m;
  while ((m = re.exec(body))) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) {
      if (m[4].trim()) top.append(m[4].replace(/\s+/g, " "));
      continue;
    }
    if (m[1]) {
      stack.pop();
      continue;
    }
    const n = new Node(m[2], doc);
    for (const a of m[3].matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) n.setAttribute(a[1], a[2] === undefined ? "" : a[2].replace(/&amp;/g, "&"));
    top.append(n);
    if (!VOID.has(n.localName) && !m[3].trim().endsWith("/")) stack.push(n);
  }
  return root;
}

// ---------------------------------------------------------------- the app, made up

const CLASSES = [[11, "Gladiator"], [12, "Templar"], [13, "Assassin"], [14, "Ranger"], [15, "Sorcerer"], [16, "Elementalist"], [17, "Cleric"], [18, "Chanter"], [19, "Brawler"]].map(([code, name]) => ({ code, name }));
const KINDS = [
  ...[["Chalice", [2, 3, 4, 5]], ["Parchment", [2]], ["Compass", [3]], ["Bell", [4]], ["Mirror", [5]], ["Scales", [2, 3, 4, 5]]].map(([name, pools], i) => ({ id: i + 1, name, slot: 41 + i, carries: "skills", pools })),
  { id: 7, name: "Key", slot: 47, carries: "stats", pools: [] },
];
const FAMILIES = [
  { id: 1, name: "Testfire", kinds: [1, 2, 3, 4, 5], confirmed: "global index", item_levels: { Unique: 80, Rare: 40 } },
  { id: 5, name: "Testwater", kinds: [1, 2, 3, 4, 5, 6, 7], confirmed: "global index", item_levels: { Unique: 90, Rare: 50 } },
];
// The Unique cards' main stats: the Bells', and how a Chalice's and a Mirror's grow.
const CARDS = [
  { kind: 1, family: 5, stats: [], stat_per_enchant: 2 },
  { kind: 4, family: 1, stats: [{ name: "Ringing", base: 20 }], stat_per_enchant: 1 },
  { kind: 4, family: 5, stats: [{ name: "Tolling", base: 20 }], stat_per_enchant: 2 },
];
const HOSTILE = "<img src=x onerror=alert(1)>";
// 22 skills a class: 6, 6, 5 and 5 on the small cards.
const skillsOf = (cls) => [6, 6, 5, 5].flatMap((n, k) => Array.from({ length: n }, (_, i) => ({ kind: k + 2, i }))).map(({ kind }, i) => ({ id: cls * 1_000_000 + (i + 1) * 10_000, name: i === 2 ? HOSTILE : `Skill ${i + 1}`, icon: null, passive: kind > 3, kind }));
const S = skillsOf(18).map((s) => s.id);

const card = (kind, family, enchant, skills, more) => ({
  slot: 40 + kind, id: 810_030_000 + kind * 100_000 + family, name: `${KINDS[kind - 1].name} of ${FAMILIES.find((f) => f.id === family).name}`, grade: "Unique", enchant, max_enchant: 5, kind, family, icon: `Card_${kind}_${family}`, picture: null,
  skills: skills.map(([n, level]) => ({ id: S[n], name: `Skill ${n + 1}`, level })), stats: [], set: null, ...more,
});
const SIX = () => [
  card(1, 5, 2, [[0, 2], [6, 2], [12, 1], [17, 1]]),
  card(2, 5, 1, [[0, 2], [1, 1], [2, 1], [3, 1]]),
  card(3, 5, 0, [[6, 1], [7, 1], [8, 1], [9, 1]]),
  card(4, 1, 0, [[12, 1], [13, 1], [14, 1], [15, 1]]),
  card(5, 1, 0, [[17, 1], [18, 1], [19, 1], [20, 1]]),
  card(6, 5, 0, [[0, 1], [7, 1], [13, 1], [18, 1]]),
];

// The character's own levels: 10 and what the cards worn give.
const levelsWith = (cards) => Object.fromEntries(S.map((id) => [id, 10 + cards.flatMap((c) => c.skills).filter((s) => s.id === id).reduce((n, s) => n + s.level, 0)]));

function setupAnswer(o, cls) {
  const none = { targets: {}, keep: [], new_card: [], families: {} };
  return {
    showing: o.showing, lookups: o.lookups, class: cls, your_class: o.yours, you: o.you === undefined ? { name: "Testchanter", server: 2503 } : o.you, classes: CLASSES, problem: o.problem || null, table_date: "2026-12-23",
    rules: { slots: 4, max_level: 4, max_enchant: 5, max_target: 12, levels_most: 54 }, kinds: KINDS, families: FAMILIES,
    sets: [], cards: CARDS, skills: cls ? skillsOf(cls) : [], plan: (o.plans || {})[cls] || none,
  };
}

// A plan in the app's shape. `can`: a skill's reachable levels by its ID, where they aren't
// 0 to 12.
function planAnswer(o, args) {
  const { plan, cards } = args;
  const works = !(o.broken && o.broken(plan));
  const nowOf = (id) => cards.flatMap((c) => c.skills).filter((s) => s.id === id).reduce((n, s) => n + s.level, 0);
  const all = Array.from({ length: 13 }, (_, i) => i);
  const skills = skillsOf(args.class).map(({ id }) => {
    const target = plan.targets[id] || 0;
    const reachable = (typeof o.can === "function" ? o.can(id, plan) : (o.can || {})[id]) || (works ? all : []);
    return { id, now: nowOf(id), target, met: target > 0 && nowOf(id) === target, reachable, max: Math.max(0, ...reachable), kept: 0 };
  });
  const rows = (c, id) => c.skills.map((s, i) => (i === 0 && id === 1 ? { old: s, new: { id: s.id, level: s.level + 1 }, filler: false, change: "up" } : i === 3 && id === 1 ? { old: s, new: { id: S[1], level: 1 }, filler: true, change: "changed" } : { old: s, new: s, filler: false, change: "same" }));
  return {
    class: args.class, feasible: works, reasons: works ? [] : [{ kind: "kept_more", skill: S[0], text: `Skill 1: a made-up reason ${HOSTILE}` }],
    levels_asked: Object.values(plan.targets).reduce((a, b) => a + b, 0), levels_fit: plan.keep.length ? 40 : 54, levels_most: 54, skills,
    cards: KINDS.slice(0, 6).map((k) => {
      const c = cards.find((x) => x.kind === k.id);
      const picked = plan.families[k.id];
      const action = !works ? null : !c ? "add" : plan.keep.includes(k.id) ? "kept" : plan.new_card.includes(k.id) || (picked && picked !== c.family) ? "new_card" : k.id === 1 ? "change_skills" : "unchanged";
      return {
        kind: k.id, state: "stay", action, new_because: action === "new_card" ? "asked" : null, worn: !!c, family: picked || (c ? c.family : null), name: c ? c.name : k.name, icon: c ? c.icon : null, grade: "Unique",
        enchant: works ? 1 : null, enchants_to_do: 0, levels_now: 4, levels: 5,
        rows: !works ? [] : c ? rows(c, action === "change_skills" ? 1 : 0) : [{ old: null, new: { id: S[5], level: 1 }, filler: true, change: "added" }],
      };
    }),
    cost: works ? { skill_changes: 1, level_changes: 1, enchants: 0, filler_rank: 0 } : null,
    sets: cards.length ? [{ family: 5, name: "Test tide", now: 4, planned: 3, stat_cards: 0, confirmed: "global index", effects: [{ pieces: 2, text: "+5% testing", now: true, planned: true }, { pieces: 4, text: HOSTILE, now: true, planned: false }] }] : [],
    cards_used: true,
  };
}

// A page of its own. `respond` answers a command (undefined: the made-up default); every
// command the page sends is kept, in order. `slow`: plans wait to be let go (p.answer()).
async function page(o = {}) {
  const opts = { showing: true, lookups: true, yours: 18, cls: 18, cards: SIX(), ...o };
  const doc = { activeElement: null, hidden: false, on: {} };
  const root = parse(read("arcana.html"), doc);
  doc.body = root.querySelector("body");
  doc.activeElement = doc.body;
  doc.getElementById = (id) => root.all().find((n) => n.id === id) || null;
  doc.createElement = (tag) => new Node(tag, doc);
  const win = { on: {}, addEventListener: (type, fn) => (win.on[type] = win.on[type] || []).push(fn) };
  let clock = 0;
  let nextTimer = 1;
  const timers = new Map();
  const listeners = {};
  const calls = [];
  const waiting = [];
  const respond = (cmd, args) => {
    const mine = opts.respond ? opts.respond(cmd, args, opts) : undefined;
    if (mine !== undefined) return mine;
    if (cmd === "arcana_setup") return setupAnswer(opts, args.class ?? opts.cls);
    if (cmd === "arcana_cards") return opts.error ? Promise.reject(opts.error) : { name: "Testchanter", server_name: "Testworld", class: opts.cardsClass === undefined ? 18 : opts.cardsClass, fetched_ms: 1_798_400_000_000, cards: opts.cards, levels: opts.levels || levelsWith(opts.cards) };
    if (cmd === "arcana_plan") return opts.slow ? new Promise((r) => waiting.push(() => r(planAnswer(opts, args)))) : planAnswer(opts, args);
    if (cmd === "collection_icon") return `data:image/webp;base64,${args.icon}`;
    return null;
  };
  const ctx = vm.createContext({
    console, Date, Math, JSON, Number, String, Object, Array, Map, Set, Promise, Error, queueMicrotask,
    document: doc,
    window: win,
    Option: function Option(text, value) {
      const n = new Node("option", doc);
      n.textContent = text;
      if (value !== undefined) n._value = String(value);
      return n;
    },
    setTimeout: (fn, ms) => (timers.set(nextTimer, { at: clock + (ms || 0), fn }), nextTimer++),
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (fn) => (timers.set(nextTimer, { at: clock + 16, fn }), nextTimer++),
    tauri: { event: { listen: (name, fn) => ((listeners[name] = listeners[name] || []).push(fn), Promise.resolve(() => {})) } },
    invoke: (cmd, args) => {
      const kept = args === undefined ? undefined : JSON.parse(JSON.stringify(args));
      calls.push({ cmd, args: kept });
      return Promise.resolve(respond(cmd, kept));
    },
  });
  const cut = (file, from, to) => {
    const text = read(file);
    const a = text.indexOf(from);
    assert.ok(a >= 0, `${file} has ${from.trim()}`);
    return text.slice(a, text.indexOf(to, a) + to.length);
  };
  vm.runInContext("const $ = (id) => document.getElementById(id);", ctx);
  for (const name of ["el", "timeOfDay"]) vm.runInContext(cut("panel.js", `\nfunction ${name}(`, "\n}\n"), ctx);
  vm.runInContext("const lastSeen = new Map();", ctx);
  vm.runInContext(cut("theme.js", "\nfunction setText(", "\n}\n"), ctx);
  // panel.js's skill icons, as they are.
  vm.runInContext(cut("panel.js", "const icons = new Map();", 'label[0] : "");\n}\n'), ctx);
  for (const file of ["arcanaplan.js", "arcana.js"]) vm.runInContext(read(file), ctx, { filename: file });

  const flush = async () => {
    for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  };
  const has = (n, c) => n.className.split(" ").includes(c);
  const p = {
    ctx, calls, opts, flush, waiting,
    $: doc.getElementById,
    run: (code) => vm.runInContext(code, ctx),
    of: (cmd) => calls.filter((c) => c.cmd === cmd).map((c) => c.args),
    last: (cmd) => p.of(cmd).at(-1),
    async tick(ms) {
      const end = clock + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        clock = due[1].at;
        due[1].fn();
        await flush();
      }
      clock = end;
      await flush();
    },
    // Lets the plans on their way through, the next ones too.
    async answer() {
      while (waiting.length) {
        waiting.shift()();
        await flush();
      }
    },
    async emit(name, payload) {
      for (const fn of listeners[name] || []) fn({ payload });
      await flush();
    },
    async focus() {
      for (const fn of win.on.focus || []) fn();
      await flush();
    },
    async click(n) {
      n.click();
      await flush();
    },
    all: (cls, from) => (from || root).all().filter((n) => has(n, cls)),
    one: (cls, from) => p.all(cls, from)[0],
    tab: (name) => p.$("classes").children.find((b) => b.textContent === name),
    view: (name) => p.$("views").children.find((b) => b.textContent === name),
    // A skill's row by its number, and its parts.
    row(n) {
      const li = p.all("ar-skill")[n];
      const [less, more] = p.all("ar-step", li);
      return { li, less, more, box: p.one("ar-target", li), max: p.one("ar-max", li), met: p.one("ar-met", li), now: p.one("ar-now", li) };
    },
    // The skill levels: a skill's line by its number, as it reads.
    own(n) {
      const li = p.all("ar-own")[n];
      return [p.one("ar-own-now", li), p.one("ar-own-to", li), p.one("ar-mark", li)].map((x) => x.textContent).filter(Boolean).join(" ");
    },
    // A card's rows as they read, each with its level and what colours it.
    lines: (name) => p.card(name).rows.map((r) => `${p.one("ar-row-level", r).textContent}${["up", "down", "changed", "gone", "out"].filter((c) => has(r, c)).map((c) => ` [${c}]`).join("")}`),
    marks: (name) => p.card(name).dots.children.map((d) => ({ on: "#", add: "+", off: "." })[d.className]).join(""),
    async type(n, text, key = "Enter") {
      const box = p.row(n).box;
      box.value = text;
      box.fire("input");
      const e = box.fire("keydown", { key });
      await flush();
      return e;
    },
    // A card by its kind's name.
    card(name) {
      const li = p.$("cards").children[KINDS.findIndex((k) => k.name === name)];
      const [keep, fresh] = p.all("ar-flag", li);
      return { li, keep, fresh, flags: p.one("ar-flags", li), family: p.one("ar-family", li), act: p.one("ar-act", li), name: p.one("ar-card-name", li), sub: p.one("ar-card-sub", li), plus: p.one("ar-plus", li), level: p.one("ar-card-level", li), dots: p.one("ar-dots", li), stats: p.all("ar-stat-line", li), rows: p.all("ar-row", li) };
    },
  };
  await flush();
  await p.tick(20);
  return p;
}

const failed = [];
async function check(name, fn) {
  try {
    await fn();
  } catch (e) {
    failed.push(name);
    console.error(`FAILED: ${name}\n  ${e.message.split("\n").slice(0, 6).join("\n  ")}`);
  }
}

// ---------------------------------------------------------------- when it asks

await check("hidden, as at the app's start: it asks where it stands and nothing else", async () => {
  const p = await page({ showing: false });
  await p.tick(5000);
  assert.deepEqual(p.calls.map((c) => c.cmd), ["arcana_setup"]);
  assert.equal(p.calls[0].args.class, null);
  // The event comes on hiding too: still nothing.
  await p.emit("arcana-shown");
  await p.emit("inspect-changed", true);
  assert.deepEqual([...new Set(p.calls.map((c) => c.cmd))], ["arcana_setup"]);
  // Shown: your cards and a plan.
  p.opts.showing = true;
  await p.emit("arcana-shown");
  assert.deepEqual(p.of("arcana_cards"), [{ fresh: false }]);
  assert.equal(p.last("arcana_plan").class, 18);
  assert.equal(p.last("arcana_plan").cards.length, 6);
});

await check("shown, it's still while nothing is done; the focus reads no cards; the reload does", async () => {
  const p = await page();
  const n = p.calls.length;
  await p.tick(60_000);
  assert.equal(p.calls.length, n);
  await p.focus();
  assert.deepEqual(p.calls.slice(n).map((c) => c.cmd), ["arcana_setup"]);
  assert.equal(p.last("arcana_setup").class, 18);
  await p.click(p.$("reload"));
  assert.deepEqual(p.of("arcana_cards"), [{ fresh: false }, { fresh: true }]);
});

const chosen = (p) => p.$("classes").children.filter((b) => b.getAttribute("aria-selected") === "true").map((b) => b.textContent);

await check("back on another character: their class and their cards, read once", async () => {
  const p = await page();
  // Of the same class: nothing but who you are says so.
  p.opts.you = { name: "Testalt", server: 2503 };
  p.opts.respond = (cmd) => (cmd === "arcana_cards" ? Promise.reject("the made-up index is away") : undefined);
  await p.focus();
  assert.equal(p.of("arcana_cards").length, 2);
  assert.ok(!p.$("mine").textContent.includes("Testchanter"), "the other's cards aren't yours");
  assert.deepEqual(p.last("arcana_plan").cards, []);
  await p.focus();
  assert.equal(p.of("arcana_cards").length, 2, "one that failed isn't asked for on every look");
  // Of another class: the tab follows.
  p.opts.respond = null;
  Object.assign(p.opts, { you: { name: "Testcleric", server: 2503 }, yours: 17, cls: 17, cardsClass: 17 });
  await p.focus();
  assert.deepEqual(chosen(p), ["Cleric"]);
  assert.deepEqual(p.of("arcana_cards").slice(2), [{ fresh: false }]);
  assert.equal(p.last("arcana_plan").class, 17);
  assert.equal(p.last("arcana_plan").cards.length, 6);
  // Not away from a tab you picked.
  await p.click(p.tab("Ranger"));
  Object.assign(p.opts, { you: { name: "Testchanter", server: 2503 }, yours: 18, cls: 18, cardsClass: 18 });
  await p.focus();
  assert.deepEqual(chosen(p), ["Ranger"]);
  assert.equal(p.of("arcana_cards").length, 4);
});

await check("opened before the meter knows you: your class and cards once it does", async () => {
  const p = await page({ you: null, yours: null, cls: 11, error: "the meter doesn't know your character yet" });
  assert.deepEqual(chosen(p), ["Gladiator"], "the one last planned for");
  await p.focus();
  assert.equal(p.of("arcana_cards").length, 1);
  Object.assign(p.opts, { you: undefined, yours: 18, cls: 18, error: null });
  await p.focus();
  assert.deepEqual(chosen(p), ["Chanter"]);
  assert.equal(p.of("arcana_cards").length, 2);
  assert.ok(p.$("mine").textContent.startsWith("your cards: Testchanter"));
});

await check("closed and opened while your cards are read: one read, made again only if it was cut short", async () => {
  const reads = [];
  const p = await page({ respond: (cmd) => (cmd === "arcana_cards" ? new Promise((ok, no) => reads.push({ ok, no })) : undefined) });
  const reopen = async () => {
    p.opts.showing = false;
    await p.emit("arcana-shown");
    p.opts.showing = true;
    await p.emit("arcana-shown");
  };
  await reopen();
  await reopen();
  assert.equal(reads.length, 1);
  reads[0].no("the arcana window isn't open");
  await p.flush();
  assert.equal(reads.length, 2);
  assert.ok(p.$("mine").textContent.startsWith("reading your cards"));
  reads[1].no("away");
  await p.flush();
  assert.equal(reads.length, 2, "not over and over");
  assert.ok(p.$("mine").textContent.includes("couldn't read your cards: away"));
});

await check("it opens on the class the app says, with its 22 skills by small card", async () => {
  const p = await page();
  assert.deepEqual(p.$("classes").children.map((b) => b.textContent), CLASSES.map((c) => c.name));
  assert.deepEqual(p.$("classes").children.filter((b) => b.getAttribute("aria-selected") === "true").map((b) => b.textContent), ["Chanter"]);
  const groups = p.all("ar-group", p.$("skills"));
  assert.deepEqual(groups.map((g) => [p.one("ar-group-name", g).children.length, p.all("ar-skill", g).length]), [[1, 6], [1, 6], [1, 5], [1, 5]]);
  assert.deepEqual(groups.map((g) => p.one("ar-group-name", g).textContent), ["Parchmentactives", "Compassactives", "Bellpassives", "Mirrorpassives"]);
  // Levels now: over all the worn cards.
  assert.equal(p.row(0).now.textContent, "now 5");
  assert.equal(p.row(4).now.textContent, "now 0");
  assert.equal(p.$("asked").textContent, "levels asked: 0 of 54");
  assert.ok(p.$("mine").textContent.startsWith("your cards: Testchanter · Testworld"));
  assert.ok(p.$("credit").textContent.includes("NCSOFT's published Arcana table (the Korean one, 2026-12-23)") && p.$("credit").textContent.includes("random"));
});

await check("no class known: it asks for one, and plans once it's picked", async () => {
  const p = await page({ cls: null, yours: null });
  assert.equal(p.$("empty").textContent, "pick your class above");
  assert.ok(!p.$("empty").hidden && p.$("view").hidden);
  assert.deepEqual(p.of("arcana_plan"), []);
  await p.click(p.tab("Chanter"));
  assert.ok(p.$("empty").hidden && !p.$("view").hidden);
  assert.equal(p.last("arcana_plan").class, 18);
  // Remembered as the class to open on.
  await p.tick(1000);
  assert.equal(p.last("save_arcana_plan").class, 18);
});

await check("without the app's data it says so, and asks for no plan", async () => {
  const p = await page({ problem: "the made-up data is missing" });
  assert.equal(p.$("empty").textContent, "the made-up data is missing");
  assert.ok(p.$("view").hidden);
  assert.deepEqual(p.of("arcana_plan"), []);
});

// ---------------------------------------------------------------- your cards

await check("lookups off: no lookup, it says so, and plans from nothing", async () => {
  const p = await page({ lookups: false });
  assert.deepEqual(p.of("arcana_cards"), []);
  assert.ok(p.$("mine").textContent.includes("character lookups are off (settings → general)") && p.$("mine").textContent.includes("planning from nothing"), p.$("mine").textContent);
  assert.ok(p.$("reload").disabled && p.$("use-mine").disabled);
  assert.deepEqual(p.last("arcana_plan").cards, []);
  // What isn't known isn't 0, nor "not yet".
  assert.equal(p.row(0).now.textContent, "now ?");
  await p.click(p.row(0).more);
  assert.equal(p.row(0).met.textContent, "");
  assert.equal(p.card("Bell").act.textContent, "+ a card");
  // Switched on: your cards are read then.
  p.opts.lookups = true;
  await p.emit("inspect-changed", true);
  assert.deepEqual(p.of("arcana_cards"), [{ fresh: false }]);
  assert.equal(p.last("arcana_plan").cards.length, 6);
  // And off again: they're gone.
  p.opts.lookups = false;
  await p.emit("inspect-changed", false);
  assert.deepEqual(p.last("arcana_plan").cards, []);
});

await check("a lookup that fails: its reason, and a plan from nothing; one that fails on reload keeps the cards", async () => {
  const p = await page({ error: "the made-up index is away" });
  assert.ok(p.$("mine").textContent.includes("couldn't read your cards: the made-up index is away · planning from nothing"));
  assert.deepEqual(p.last("arcana_plan").cards, []);
  p.opts.error = null;
  await p.click(p.$("reload"));
  assert.deepEqual(p.of("arcana_cards"), [{ fresh: false }, { fresh: false }], "only what's missing is asked for again");
  assert.equal(p.last("arcana_plan").cards.length, 6);
  p.opts.error = "away again";
  await p.click(p.$("reload"));
  assert.ok(p.$("mine").textContent.startsWith("⚠ your cards: Testchanter") && p.$("mine").textContent.includes("couldn't read them again: away again"));
  assert.equal(p.last("arcana_plan").cards.length, 6);
  // Nor does opening the window again lose them.
  await p.emit("arcana-shown");
  assert.ok(p.$("mine").textContent.startsWith("⚠ your cards: Testchanter"));
  assert.equal(p.last("arcana_plan").cards.length, 6);
});

await check("a class that isn't the character's plans from nothing, and says whose the cards are", async () => {
  const p = await page();
  const cards = p.of("arcana_cards").length;
  const tab = p.tab("Cleric");
  await p.click(tab);
  assert.ok(p.tab("Cleric") === tab, "the tab pressed is still the one there: it keeps the focus");
  assert.equal(p.last("arcana_setup").class, 17);
  assert.equal(p.last("arcana_plan").class, 17);
  assert.deepEqual(p.last("arcana_plan").cards, []);
  assert.equal(p.$("mine").textContent, "Testchanter is a Chanter, so those cards don't count here: planning from nothing");
  assert.equal(p.card("Bell").sub.textContent, "none for this class");
  await p.click(p.tab("Chanter"));
  assert.equal(p.last("arcana_plan").cards.length, 6);
  assert.equal(p.of("arcana_cards").length, cards, "a tab reads nothing again");
});

await check("wearing none: known, and none", async () => {
  const p = await page({ cards: [], cardsClass: null });
  assert.equal(p.$("mine").textContent, "Testchanter wears no Arcana: planning from nothing");
  assert.equal(p.row(0).now.textContent, "now 0");
  assert.equal(p.card("Bell").sub.textContent, "nothing worn");
  assert.ok(p.card("Bell").flags.hidden, "nothing to keep");
});

// ---------------------------------------------------------------- the steppers

await check("a stepper goes only through the reachable levels", async () => {
  const p = await page({ can: { [S[0]]: [0, 3, 4, 7] } });
  assert.ok(p.row(0).less.disabled && !p.row(0).more.disabled);
  assert.equal(p.row(0).box.value, "-");
  assert.equal(p.row(0).max.textContent, "max 7");
  const seen = [];
  while (!p.row(0).more.disabled) {
    await p.click(p.row(0).more);
    seen.push(p.row(0).box.value);
  }
  assert.deepEqual(seen, ["3", "4", "7"]);
  assert.deepEqual(p.last("arcana_plan").plan.targets, { [S[0]]: 7 });
  while (!p.row(0).less.disabled) {
    await p.click(p.row(0).less);
    seen.push(p.row(0).box.value);
  }
  assert.deepEqual(seen.slice(3), ["4", "3", "-"]);
  assert.deepEqual(p.last("arcana_plan").plan.targets, {});
});

await check("a typed number goes to the nearest; nonsense and Esc put it back", async () => {
  const p = await page({ can: { [S[0]]: [0, 3, 4, 8] } });
  await p.type(0, "7");
  assert.equal(p.row(0).box.value, "8");
  assert.deepEqual(p.last("arcana_plan").plan.targets, { [S[0]]: 8 });
  const n = p.of("arcana_plan").length;
  await p.type(0, "lots");
  assert.equal(p.row(0).box.value, "8");
  const e = await p.type(0, "3", "Escape");
  assert.ok(e.stopped, "Esc doesn't close the window here");
  assert.equal(p.row(0).box.value, "8");
  assert.equal(p.of("arcana_plan").length, n, "nothing asked");
  // The next Esc isn't the page's: it closes the window.
  assert.ok(!p.row(0).box.fire("keydown", { key: "Escape" }).stopped);
  p.row(0).box.fire("keydown", { key: "ArrowDown" });
  await p.flush();
  assert.equal(p.row(0).box.value, "4");
  await p.type(0, "-");
  assert.deepEqual(p.last("arcana_plan").plan.targets, {});
});

await check("the first key of a number takes the place of the one shown", async () => {
  const p = await page();
  const box = p.row(0).box;
  const selects = (key) => {
    const before = box.selected || 0;
    box.fire("keydown", { key });
    return (box.selected || 0) - before;
  };
  // (No focus event between them: after an Enter, an arrow or a second click there's none.)
  assert.deepEqual([selects("7"), selects("-"), selects("ArrowLeft"), selects("Backspace")], [1, 1, 0, 0]);
  box.value = "1";
  box.fire("input");
  assert.equal(selects("2"), 0, "the next one goes after it");
  await p.type(0, "5");
  assert.equal(selects("7"), 1);
});

await check("clicked faster than the plans come: one at a time, the last change's, and never past what's reachable", async () => {
  // Eight levels between the first two skills, however they're split.
  const can = (id, plan) => (id === S[0] || id === S[1] ? Array.from({ length: 9 - (plan.targets[id === S[0] ? S[1] : S[0]] || 0) }, (_, i) => i) : null);
  const p = await page({ slow: true, can });
  await p.answer();
  const before = p.of("arcana_plan").length;
  for (let i = 0; i < 6; i++) p.row(0).more.click();
  // Another skill meanwhile: it waits until its own levels are known.
  for (let i = 0; i < 5; i++) if (!p.row(1).more.disabled) p.row(1).more.click();
  await p.flush();
  assert.equal(p.of("arcana_plan").length, before + 1, "one on its way");
  await p.answer();
  const asks = p.of("arcana_plan").slice(before).map((a) => a.plan.targets);
  assert.deepEqual(asks[1], { [S[0]]: 6 }, "then the last change, not each");
  for (const t of asks) assert.ok((t[S[0]] || 0) + (t[S[1]] || 0) <= 8, JSON.stringify(t));
  assert.deepEqual(asks.at(-1), { [S[0]]: 6, [S[1]]: 2 });
  assert.equal(p.row(1).box.value, "2");
  assert.ok(p.row(1).more.disabled);
});

await check("[use my levels], [clear], and what the worn cards already meet", async () => {
  const p = await page();
  await p.click(p.$("use-mine"));
  const targets = p.last("arcana_plan").plan.targets;
  assert.equal(targets[S[0]], 5);
  assert.equal(targets[S[4]], undefined);
  assert.equal(Object.values(targets).reduce((a, b) => a + b, 0), 27);
  assert.equal(p.$("asked").textContent, "levels asked: 27 of 54");
  assert.equal(p.row(0).met.textContent, "✓ met");
  await p.click(p.row(0).more);
  assert.equal(p.row(0).met.textContent, "✗ not yet");
  await p.click(p.$("clear"));
  assert.deepEqual(p.last("arcana_plan").plan.targets, {});
  assert.ok(p.$("clear").disabled);
});

await check("what's asked is saved a moment later, once; and at once when the class changes", async () => {
  const p = await page({ plans: { 18: { targets: { [S[3]]: 2 }, keep: [2], new_card: [], families: { 6: 5 } } } });
  assert.equal(p.row(3).box.value, "2");
  assert.ok(p.card("Parchment").keep.textContent.includes("✓"));
  assert.deepEqual(p.of("save_arcana_plan"), [], "what was read isn't written back");
  for (let i = 0; i < 3; i++) await p.click(p.row(0).more);
  assert.deepEqual(p.of("save_arcana_plan"), []);
  await p.tick(1000);
  assert.deepEqual(p.of("save_arcana_plan"), [{ class: 18, plan: { targets: { [S[0]]: 3, [S[3]]: 2 }, keep: [2], new_card: [], families: { 6: 5 } } }]);
  await p.click(p.row(0).more);
  await p.click(p.tab("Cleric"));
  const order = p.calls.map((c) => c.cmd);
  assert.ok(order.lastIndexOf("arcana_setup") > order.lastIndexOf("save_arcana_plan"), "saved before the other class is asked for");
  assert.equal(p.last("save_arcana_plan").plan.targets[S[0]], 4);
  assert.equal(p.last("save_arcana_plan").class, 18);
  // One made while the other class is on its way isn't lost.
  await p.click(p.tab("Chanter"));
  await p.tick(1000);
  const saved = p.of("save_arcana_plan").length;
  p.tab("Cleric").click();
  p.row(1).more.click();
  await p.flush();
  await p.tick(1000);
  const last = p.of("save_arcana_plan").slice(saved);
  assert.deepEqual(last.map((s) => s.class), [18, 17]);
  assert.equal(last[0].plan.targets[S[1]], 1);
});

// ---------------------------------------------------------------- the cards

await check("the worn cards at first; the changes once a target is set; the view picked stays", async () => {
  const p = await page();
  const on = () => p.$("views").children.find((b) => b.getAttribute("aria-selected") === "true").textContent;
  assert.equal(on(), "current");
  assert.equal(p.$("cards").children.length, 6);
  assert.equal(p.card("Chalice").name.textContent, "+2 Chalice of Testwater");
  assert.equal(p.card("Chalice").sub.textContent, "Unique Chalice");
  assert.deepEqual(p.lines("Chalice"), ["Lv +2", "Lv +2", "Lv +1", "Lv +1"]);
  assert.ok(p.card("Chalice").act.hidden);
  await p.click(p.row(0).more);
  assert.equal(on(), "changes");
  await p.click(p.view("planned"));
  await p.click(p.row(0).more);
  assert.equal(on(), "planned");
  await p.click(p.$("clear"));
  assert.equal(on(), "current");
  // A new card or another family is a change too; a kept card isn't.
  await p.click(p.card("Bell").keep);
  assert.equal(on(), "current");
  await p.click(p.card("Bell").fresh);
  assert.equal(on(), "changes");
  await p.click(p.card("Bell").fresh);
  assert.equal(on(), "current");
});

await check("the changes: each row's old and new with a mark, and the card's action", async () => {
  const p = await page();
  await p.click(p.row(0).more);
  const c = p.card("Chalice");
  assert.equal(c.act.textContent, "⇄ change 1 skillon the same card");
  // (Five rows: the skill that goes, struck out over the one in its place.)
  assert.deepEqual(p.lines("Chalice"), ["Lv +2→3 ▲ [up]", "Lv +2", "Lv +1", "Lv +1 [out]", "Lv +1 new [changed]"]);
  assert.deepEqual([3, 4].map((i) => p.one("ar-row-name", c.rows[i]).textContent), ["Skill 18", "Skill 2"]);
  assert.ok(c.rows[4].className.includes("filler"));
  assert.deepEqual([0, 3, 4].map((i) => c.rows[i].title), ["Skill 1: goes up", "Skill 18: goes off the card, for Skill 2", "Skill 2: comes onto the card; no target, it only fills the card"]);
  assert.equal(p.card("Bell").act.textContent, "= no change");
  assert.ok(!p.$("cards-note").hidden, "what italics mean");
  assert.equal(p.$("todo").textContent, "1 card to work on · 1 skill to change");
  await p.click(p.view("planned"));
  assert.deepEqual(p.lines("Chalice"), ["Lv +3", "Lv +2", "Lv +1", "Lv +1"]);
  assert.ok(p.card("Chalice").act.hidden);
  // The colours of the changes go by the view, so the card says which it is.
  assert.ok(p.card("Chalice").li.className.includes("planned"));
});

// A plan of one's own for a place: what the made-up planner says of it, changed.
const planned = (kind, more, plan = {}) => (cmd, args, o) => {
  if (cmd !== "arcana_plan") return undefined;
  const a = planAnswer(o, args);
  return { ...a, ...plan, cards: a.cards.map((c) => (c.kind === kind ? { ...c, ...more } : c)) };
};
const row = (id, was, now) => ({ old: { id: S[id], level: was }, new: { id: S[id], level: now }, filler: false, change: now > was ? "up" : now < was ? "down" : "same" });

await check("a card laid out as the game's tooltip: enchant and name, grade and kind, item level, enchants, stat, skills", async () => {
  const cards = SIX();
  cards[3] = { ...cards[3], enchant: 5, stats: [{ name: "Ringing", value: "20", extra: "5" }] };
  cards[4] = { ...cards[4], grade: "Rare", enchant: 0, max_enchant: 3 };
  const p = await page({ cards });
  const c = p.card("Bell");
  assert.deepEqual([c.name, c.sub, c.level].map((n) => n.textContent), ["+5 Bell of Testfire", "Unique Bell", "item level 80 (+5)"]);
  assert.equal(p.marks("Bell"), "#####");
  assert.equal(c.dots.getAttribute("aria-label"), "5 of 5 enchants done");
  assert.deepEqual(c.stats.map((s) => [p.one("ar-stat-name", s).textContent, p.one("ar-stat-value", s).textContent]), [["Ringing", "20 (+5)"]]);
  assert.ok(c.li.className.includes("grade-unique"));
  // A lower grade: its own colour, item level and number of enchants, and nothing for +0.
  const r = p.card("Mirror");
  assert.deepEqual([r.sub.textContent, r.level.textContent, p.marks("Mirror")], ["Rare Mirror", "item level 40", "..."]);
  assert.ok(r.li.className.includes("grade-rare"));
  // One whose stat the index didn't say has no line for it.
  assert.ok(p.one("ar-main", r.li).hidden && !r.stats.length);
  // The soul binding rate is a gear thing.
  assert.ok(!/soul|bind/i.test(p.$("cards").textContent));
});

await check("a card to enchant further: the title, the item level, the enchants and the stat say from what to what", async () => {
  const cards = SIX();
  cards[0].stats = [{ name: "Testing", value: "20", extra: "4" }];
  const more = { action: "enchant", enchant: 5, enchants_to_do: 3, rows: [row(0, 2, 4), row(6, 2, 1), row(12, 1, 3), row(17, 1, 1)] };
  const p = await page({ cards, respond: planned(1, more) });
  await p.click(p.row(0).more);
  const c = p.card("Chalice");
  assert.equal(c.name.textContent, "+2 → +5 Chalice of Testwater");
  assert.ok(c.plus.className.includes("up"));
  assert.equal(c.level.textContent, "item level 90 (+5)");
  assert.equal(c.level.title, "item level 90 (+2) now");
  assert.equal(p.marks("Chalice"), "##+++");
  assert.equal(c.dots.title, "2 of 5 enchants done, 3 more in the plan");
  assert.equal(p.one("ar-stat-value", c.li).textContent, "20 (+4→10)");
  assert.ok(p.one("ar-stat-extra", c.li).className.includes("up"));
  // Up and down each have their own class and their own sign.
  assert.deepEqual(p.lines("Chalice"), ["Lv +2→4 ▲ [up]", "Lv +2→1 ▼ [down]", "Lv +1→3 ▲ [up]", "Lv +1"]);
  assert.deepEqual(c.rows.map((r) => p.all("ar-mark", r).map((m) => m.className).join()), ["ar-mark up", "ar-mark down", "ar-mark up", ""]);
  assert.deepEqual(p.all("ar-mark", c.li).map((m) => m.getAttribute("aria-label")), ["goes up", "goes down", "goes up"]);
  assert.equal(c.act.textContent, "▲ enchant +3same skills");
  assert.ok(!c.act.hidden);
  // As it should end up: no before, nothing to do.
  await p.click(p.view("planned"));
  assert.deepEqual([c.name.textContent, p.marks("Chalice"), p.one("ar-stat-value", c.li).textContent], ["+5 Chalice of Testwater", "#####", "20 (+10)"]);
  assert.ok(!/→|▲|▼/.test(c.li.textContent) && !p.all("up", c.li).length && c.act.hidden);
  // And as it is.
  await p.click(p.view("current"));
  assert.deepEqual([c.name.textContent, p.marks("Chalice"), p.one("ar-stat-value", c.li).textContent], ["+2 Chalice of Testwater", "##...", "20 (+4)"]);
  assert.deepEqual(p.lines("Chalice"), ["Lv +2", "Lv +2", "Lv +1", "Lv +1"]);
});

await check("up is the theme's green and down its red, on the cards and in the skill levels", async () => {
  const css = read("arcana.css");
  const colour = (rule) => {
    const at = css.indexOf(`\n${rule} {`);
    assert.ok(at >= 0, `arcana.css has ${rule}`);
    return /[{;]\s*color: ([^;}]+)/.exec(css.slice(at, css.indexOf("}", at)))[1].trim();
  };
  for (const up of [".ar-card.changes .ar-row:is(.up, .changed, .added)", ":is(.ar-plus, .ar-item-plus, .ar-stat-extra).up", ".ar-mark:is(.up, .won, .added, .changed, .on)", ".ar-own.up .ar-own-to"]) assert.equal(colour(up), "var(--ok)", up);
  for (const down of [".ar-card.changes .ar-row:is(.down, .out)", ":is(.ar-plus, .ar-item-plus, .ar-stat-extra).down", ".ar-mark:is(.down, .gone)", ".ar-own.down .ar-own-to"]) assert.equal(colour(down), "var(--bad)", down);
  // (On the light window's band, that green made darker.)
  assert.match(colour('[data-theme="seafoam-light"] .ar-band .up'), /^color-mix\(in srgb, var\(--ok\) \d+%, #000\)$/);
  // What goes off a card is struck out, whatever the colours.
  assert.match(css, /\n\.ar-row\.out \.ar-row-name, \.ar-row\.out \.ar-level \{ text-decoration: line-through; \}/);
  // The classes those go by.
  const p = await page();
  await p.click(p.row(0).more);
  assert.deepEqual([0, 17].map((n) => [p.all("ar-own")[n].className.split(" ")[1], p.one("ar-mark", p.all("ar-own")[n]).className]), [["up", "ar-mark up"], ["down", "ar-mark down"]]);
});

await check("a stat we can't tell the growth of stays as it is now, and says so", async () => {
  const cards = SIX();
  cards[4].stats = [{ name: "Testing", value: "20", extra: "" }];
  const p = await page({ cards, respond: planned(5, { action: "enchant", enchant: 2, enchants_to_do: 2 }) });
  await p.click(p.row(0).more);
  const line = p.card("Mirror").stats[0];
  assert.equal(line.textContent, "Testing20 now");
  assert.ok(line.title.includes("isn't known"));
});

await check("a new card: its own stat and enchants, nothing of the old one's; one nobody knows the stat of has none", async () => {
  const cards = SIX();
  cards[3].stats = [{ name: "Ringing", value: "20", extra: "" }];
  cards[4].stats = [{ name: "Testing", value: "20", extra: "" }];
  const p = await page({ cards, respond: planned(4, { family: 5, name: "Bell of Testwater", enchant: 3, enchants_to_do: 3 }) });
  await p.click(p.card("Bell").fresh);
  const c = p.card("Bell");
  assert.deepEqual([c.name, c.level, c.stats[0]].map((n) => n.textContent), ["+3 Bell of Testwater", "item level 90 (+3)", "Tolling20 (+6)"]);
  assert.equal(p.marks("Bell"), "+++..");
  assert.ok(!p.all("up", c.li).length && !p.all("down", c.li).length, "a new card goes neither up nor down");
  assert.ok(c.act.textContent.startsWith("+ new card, enchant +3"));
  await p.click(p.card("Mirror").fresh);
  assert.equal(p.card("Mirror").stats.length, 0);
});

await check("a place with nothing worn: no enchants, item level or stat", async () => {
  const p = await page({ cards: [] });
  const c = p.card("Bell");
  assert.deepEqual([c.name.textContent, c.sub.textContent, c.plus], ["Bell", "nothing worn", undefined]);
  assert.ok(c.level.hidden && c.dots.hidden && p.one("ar-main", c.li).hidden);
  assert.ok(!c.li.className.includes("grade-"));
  // Planned with no family picked: no item level or stat to tell.
  await p.click(p.row(0).more);
  assert.equal(p.card("Bell").name.textContent, "+1 Bell");
  assert.ok(p.card("Bell").level.hidden && !p.card("Bell").dots.hidden && !p.card("Bell").stats.length);
});

await check("keep, new card and the family go into what's asked", async () => {
  const p = await page();
  await p.click(p.row(0).more);
  await p.click(p.card("Bell").keep);
  assert.deepEqual(p.last("arcana_plan").plan.keep, [4]);
  assert.equal(p.card("Bell").keep.getAttribute("aria-pressed"), "true");
  assert.equal(p.card("Bell").act.textContent, "■ keptas you wear it");
  assert.ok(p.card("Bell").family.disabled);
  // Six buttons of each: which card's is said.
  assert.deepEqual([p.card("Bell").keep, p.card("Scales").fresh].map((b) => b.getAttribute("aria-label")), ["Bell: keep", "Scales: new card"]);
  assert.ok(p.$("asked").textContent.includes("(40 fit with the cards you keep)"));
  // One or the other.
  await p.click(p.card("Bell").fresh);
  assert.deepEqual([p.last("arcana_plan").plan.keep, p.last("arcana_plan").plan.new_card], [[], [4]]);
  assert.ok(p.card("Bell").act.textContent.startsWith("+ new card"));
  await p.click(p.card("Bell").fresh);
  assert.deepEqual(p.last("arcana_plan").plan.new_card, []);
  // Only the families there are of the kind; the worn card's own at first.
  assert.deepEqual(p.card("Bell").family.options.map((o) => o.textContent), ["Testfire (worn)", "Testwater"]);
  assert.deepEqual(p.card("Scales").family.options.map((o) => o.textContent), ["Testwater (worn)"]);
  const pick = async (family) => {
    const s = p.card("Bell").family;
    s.value = family;
    s.fire("change");
    await p.flush();
  };
  assert.equal(p.card("Bell").family.value, "1");
  await pick("5");
  assert.deepEqual(p.last("arcana_plan").plan.families, { 4: 5 });
  await pick("1");
  assert.deepEqual(p.last("arcana_plan").plan.families, {}, "the worn one is no pick");
});

await check("a family seen only in Korea says so where it's picked", async () => {
  const families = [...FAMILIES, { id: 3, name: "Testsmoke", kinds: [4], confirmed: "Korean index" }];
  const p = await page({ respond: (cmd, args, o) => (cmd === "arcana_setup" ? { ...setupAnswer(o, args.class ?? o.cls), families } : undefined) });
  assert.deepEqual(p.card("Bell").family.options.map((o) => o.textContent), ["Testfire (worn)", "Testwater", "Testsmoke (seen only in Korea so far)"]);
});

await check("a kept card left from another day doesn't keep a place empty while your cards aren't known", async () => {
  const p = await page({ lookups: false, plans: { 18: { targets: {}, keep: [2], new_card: [3], families: {} } } });
  assert.deepEqual([p.last("arcana_plan").plan.keep, p.last("arcana_plan").plan.new_card], [[], []]);
  await p.click(p.row(0).more);
  await p.tick(1000);
  assert.deepEqual([p.last("save_arcana_plan").plan.keep, p.last("save_arcana_plan").plan.new_card], [[2], [3]], "still saved");
});

await check("targets that can't work: the reasons, what to try, and the way out", async () => {
  const p = await page({ broken: (plan) => plan.keep.includes(2) && plan.targets[S[0]] === 1, can: (id, plan) => (plan.keep.includes(2) && plan.targets[S[0]] === 1 && id === S[0] ? [0, 2, 3] : null) });
  await p.click(p.row(0).more);
  assert.ok(p.$("reasons").hidden);
  await p.click(p.card("Parchment").keep);
  assert.ok(!p.$("reasons").hidden);
  assert.ok(p.$("reasons").textContent.includes("Skill 1: a made-up reason"));
  assert.equal(p.row(0).max.textContent, "try 2–3");
  assert.ok(p.row(1).more.disabled, "nothing to add elsewhere");
  assert.equal(p.card("Chalice").sub.textContent, "no plan while the levels don't work");
  assert.equal(p.card("Chalice").rows.length, 0);
  assert.equal(p.$("todo").textContent, "");
  assert.ok(!p.card("Parchment").keep.disabled);
  await p.click(p.row(0).more);
  assert.equal(p.row(0).box.value, "2");
  assert.ok(p.$("reasons").hidden);
});

await check("what to do about them goes with the levels to try, though the reasons stay the same", async () => {
  // Three targets don't work and no one change helps; with two, a change to the first does.
  const many = (plan) => Object.keys(plan.targets).length;
  const p = await page({ plans: { 18: { targets: { [S[0]]: 1, [S[1]]: 1, [S[2]]: 1 }, keep: [], new_card: [], families: {} } }, broken: (plan) => many(plan) > 1, can: (id, plan) => (many(plan) === 2 && id === S[0] ? [3] : null) });
  const hint = () => p.$("reasons").children.at(-1).textContent;
  assert.equal(hint(), "no change to one level makes them work: take some targets off");
  await p.click(p.card("Bell").keep);
  assert.equal(hint(), "no change to one level makes them work: take some targets off, or let a kept card go");
  await p.click(p.row(2).less);
  assert.equal(p.row(0).max.textContent, "try 3");
  assert.equal(hint(), 'any one level marked "try" below would make them work');
});

await check("a plan that can't be made says why, and the next change asks again", async () => {
  let bad = false;
  const p = await page({ respond: (cmd) => (cmd === "arcana_plan" && bad ? Promise.reject("a made-up fault") : undefined) });
  bad = true;
  await p.click(p.row(0).more);
  assert.ok(p.$("reasons").textContent.includes("no plan could be made:") && p.$("reasons").textContent.includes("a made-up fault"));
  assert.ok(p.row(0).more.disabled);
  bad = false;
  await p.click(p.$("clear"));
  assert.ok(p.$("reasons").hidden && !p.row(0).more.disabled);
});

await check("the sets: how many now and planned, and each effect's mark", async () => {
  const p = await page();
  const set = p.$("set-list").children[0];
  assert.ok(!p.$("sets").hidden);
  assert.equal(p.one("ar-set-count", set).textContent, "4 worn → 3 planned");
  assert.deepEqual(p.all("ar-mark", set).map((m) => m.textContent), ["● active now and in the plan", "▼ active now, lost in the plan"]);
});

// ---------------------------------------------------------------- the skill levels

await check("your skill levels: now, and with the planned cards, fillers and all", async () => {
  const p = await page();
  assert.deepEqual(p.all("ar-group", p.$("level-list")).map((g) => [p.one("ar-group-name", g).textContent, p.all("ar-own", g).length]), [["Parchmentactives", 6], ["Compassactives", 6], ["Bellpassives", 5], ["Mirrorpassives", 5]]);
  assert.ok(!p.$("level-list").hidden && p.$("levels-why").textContent.startsWith("your character's own levels"));
  // Nothing asked: no plan is anyone's yet.
  assert.deepEqual([0, 1, 4, 17].map(p.own), ["15", "11", "10", "12"]);
  assert.equal(p.$("levels-said").textContent, "nothing asked above yet: these are the levels now");
  assert.ok(p.$("levels-note").hidden);
  // The made-up plan: one more of the first skill, and the second in the 18th's place.
  await p.click(p.row(0).more);
  assert.deepEqual([0, 1, 4, 17].map(p.own), ["15 → 16 ▲ +1", "11 → 12 ▲ +1", "10", "12 → 11 ▼ −1"]);
  assert.equal(p.$("levels-said").textContent, "2 skills go up, 1 goes down");
  // Those without a target change all the same, and are told apart.
  const aside = p.all("ar-own").map((li, n) => [n, li.className.includes("aside")]).filter(([, a]) => a).map(([n]) => n);
  assert.deepEqual(aside, [1, 17]);
  assert.ok(!p.$("levels-note").hidden && p.$("levels-note").textContent.includes("italics"));
  // Another change to the plan: the Chalice kept, so nothing changes.
  await p.click(p.card("Chalice").keep);
  assert.deepEqual([0, 1, 17].map(p.own), ["15", "11", "12"]);
  assert.equal(p.$("levels-said").textContent, "no skill's level changes");
  await p.click(p.$("clear"));
  assert.equal(p.$("levels-said").textContent, "nothing asked above yet: these are the levels now");
  assert.equal(p.$("levels").all().filter((n) => ["button", "input", "select"].includes(n.localName)).length, 0, "nothing to set here");
  assert.equal(p.of("arcana_cards").length, 1, "no lookup of its own");
});

await check("a skill not learned, one the index doesn't say, and one that doesn't add up", async () => {
  const levels = { ...levelsWith(SIX()), [S[1]]: 0, [S[0]]: 5 };
  delete levels[S[17]];
  const p = await page({ levels });
  await p.click(p.row(0).more);
  assert.deepEqual([0, 1, 17].map(p.own), ["5 → ?", "not learned", "–"]);
  assert.equal(p.$("levels-said").textContent, "no skill's level changes");
});

await check("targets that can't work, or no plan: the levels now, and that it's missing", async () => {
  let bad = false;
  const p = await page({ broken: (plan) => plan.targets[S[0]] === 2, respond: (cmd) => (cmd === "arcana_plan" && bad ? Promise.reject("a made-up fault") : undefined) });
  await p.click(p.row(0).more);
  await p.click(p.row(0).more);
  assert.deepEqual([0, 1, 17].map(p.own), ["15", "11", "12"]);
  assert.equal(p.$("levels-said").textContent, "no plan for the levels asked: these are the levels now");
  assert.ok(p.$("levels-note").hidden);
  bad = true;
  await p.click(p.$("clear"));
  await p.click(p.card("Bell").fresh);
  assert.equal(p.own(0), "15");
  assert.equal(p.$("levels-said").textContent, "no plan for the levels asked: these are the levels now");
});

await check("cards the app couldn't plan from: no new levels, as what they give isn't in the plan's", async () => {
  const works = { action: "add", enchant: 3, rows: [{ old: null, new: { id: S[0], level: 1 }, filler: false, change: "added" }] };
  const p = await page({ broken: (plan) => plan.targets[S[0]] === 2, respond: planned(1, works, { cards_used: false }) });
  await p.click(p.row(0).more);
  assert.equal(p.own(0), "15");
  // There is a plan, and it's on the cards: only the levels can't be told.
  assert.equal(p.$("levels-said").textContent, "the plan doesn't start from the cards you wear: these are the levels now");
  // Nor is the planned card said to be the worn one changed, or the place empty.
  const c = p.card("Chalice");
  assert.deepEqual([c.name.textContent, c.act.textContent, p.marks("Chalice")], ["+3 Chalice of Testwater", "+ a card", "+++.."]);
  // Targets that don't work are still that.
  await p.click(p.row(0).more);
  assert.equal(p.$("levels-said").textContent, "no plan for the levels asked: these are the levels now");
});

await check("no levels to show: one line says why", async () => {
  const says = (p, text) => {
    assert.ok(p.$("level-list").hidden && p.$("levels-note").hidden);
    assert.equal(p.$("levels-said").textContent, "");
    assert.ok(p.$("levels-why").textContent.includes(text), p.$("levels-why").textContent);
  };
  const p = await page();
  await p.click(p.row(0).more);
  await p.click(p.tab("Cleric"));
  says(p, "Testchanter's skill levels are shown only under their own class");
  await p.click(p.tab("Chanter"));
  assert.ok(!p.$("level-list").hidden);
  assert.equal(p.own(17), "12");
  p.opts.lookups = false;
  await p.emit("inspect-changed", false);
  says(p, "character lookups are off (settings → general)");
  says(await page({ error: "away" }), "haven't been read");
  says(await page({ levels: {} }), "the index gave no skill levels for Testchanter");
  says(await page({ cards: [], cardsClass: null }), "doesn't say which class");
  // Another character: never the last one's levels.
  const q = await page();
  Object.assign(q.opts, { you: { name: "Testalt", server: 2503 }, respond: (cmd) => (cmd === "arcana_cards" ? new Promise(() => {}) : undefined) });
  await q.focus();
  says(q, "reading your character's skill levels…");
});

await check("wearing none: what the planned cards give comes on top", async () => {
  const p = await page({ cards: [] });
  await p.click(p.row(5).more);
  assert.deepEqual([0, 5].map(p.own), ["10", "10 → 16 ▲ +6"]);
});

await check("a skill the plan takes off its last card loses all of it, and a line says what it's made of", async () => {
  // (The made-up plan puts another skill in the Chalice's fourth place.)
  const p = await page({ cards: [card(1, 5, 1, [[0, 1], [6, 1], [12, 1], [17, 2]])] });
  await p.click(p.row(0).more);
  assert.deepEqual([0, 6, 17].map(p.own), ["11 → 12 ▲ +1", "11", "12 → 10 ▼ −2"]);
  const [up, same, down] = [0, 6, 17].map((n) => p.all("ar-own")[n]);
  assert.deepEqual([up, same, down].map((li) => li.className), ["ar-own up", "ar-own same", "ar-own down aside"]);
  assert.equal(down.title, "Skill 18: 2 from the cards you wear, 0 from the planned ones");
  assert.ok(p.all("ar-own").every((li) => p.one("ar-skill-icon", li).children.length === 1), "a picture each");
});

await check("the levels wait for the plan that's about the cards just read", async () => {
  const p = await page({ slow: true, plans: { 18: { targets: { [S[0]]: 6 }, keep: [], new_card: [], families: {} } } });
  // Planned from nothing (your cards weren't here yet): not added to your levels.
  assert.ok(p.waiting.length && p.own(0) === "15");
  p.waiting.shift()();
  await p.flush();
  assert.ok(!/→/.test(p.$("level-list").textContent), p.$("level-list").textContent);
  await p.answer();
  assert.equal(p.own(0), "15 → 16 ▲ +1");
  // Read again, with a level more: the lines stay whole until the answer for them is here.
  p.opts.levels = { ...levelsWith(SIX()), [S[0]]: 16 };
  await p.click(p.$("reload"));
  assert.equal(p.own(0), "15 → 16 ▲ +1");
  await p.answer();
  assert.equal(p.own(0), "16 → 17 ▲ +1");
});

await check("stat Arcana: only shown when worn, with nothing to set", async () => {
  const p = await page();
  assert.ok(p.$("stats").hidden);
  const q = await page({ cards: [...SIX(), card(7, 5, 2, [], { stats: [{ name: "Testing", value: "20", extra: "2" }] })] });
  assert.ok(!q.$("stats").hidden);
  assert.equal(q.$("stat-cards").children.length, 1);
  assert.ok(q.$("stat-cards").textContent.includes("Key of Testwater") && q.$("stat-cards").textContent.includes("Testing20 (+2)"));
  // Laid out as the others.
  const c = q.$("stat-cards").children[0];
  assert.deepEqual(["ar-card-name", "ar-card-sub", "ar-card-level"].map((n) => q.one(n, c).textContent), ["+2 Key of Testwater", "Unique Key", "item level 90 (+2)"]);
  assert.equal(q.one("ar-dots", c).children.length, 5);
  assert.equal(q.$("stat-cards").all().filter((n) => n.localName === "button" || n.localName === "select").length, 0);
  // It goes to the planner as it came: it counts for the sets.
  assert.equal(q.last("arcana_plan").cards.length, 7);
});

await check("the cards' pictures: the app's own, once each", async () => {
  const p = await page();
  const names = p.of("collection_icon").map((a) => a.icon);
  assert.deepEqual([...names].sort(), SIX().map((c) => c.icon).sort());
  const art = p.one("ar-art", p.$("cards").children[0]).children[0];
  assert.equal(art.localName, "img");
  assert.equal(art.src, "data:image/webp;base64,Card_1_5");
  await p.click(p.row(0).more);
  assert.equal(p.of("collection_icon").length, names.length);
});

// ---------------------------------------------------------------- text is text

await check("a name with markup stays text, everywhere", async () => {
  const p = await page({ cards: SIX().map((c) => ({ ...c, name: HOSTILE, stats: [{ name: HOSTILE, value: "20", extra: "" }] })) });
  await p.click(p.row(2).more);
  assert.equal(p.one("ar-skill-name", p.all("ar-skill")[2]).textContent, HOSTILE);
  assert.equal(p.one("ar-own-name", p.all("ar-own")[2]).textContent, HOSTILE);
  assert.equal(p.card("Bell").name.textContent, `+0 → +1 ${HOSTILE}`);
  assert.ok(p.card("Bell").stats[0].textContent.includes(HOSTILE));
  assert.ok(p.$("set-list").textContent.includes(HOSTILE));
  assert.ok(p.$("view").all().filter((n) => n.localName === "img").every((n) => String(n.src).startsWith("data:")), "no picture out of a name");
  for (const file of ["arcana.js", "arcanaplan.js"]) assert.ok(!/\.innerHTML|insertAdjacentHTML|outerHTML|setAttribute\("style"/.test(read(file)), file);
  assert.ok(!/ style=|<script>/.test(read("arcana.html")));
});

if (failed.length) {
  console.error(`arcana page: ${failed.length} failed`);
  process.exit(1);
}
console.log("arcana page: ok");
