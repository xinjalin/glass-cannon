// The meter's frame round its rows (ui/app.js): drawn signs in place of letters, the cast's
// line written only as it changes, the boss's figures keeping the room they took, and an open
// row's chosen columns as wide in the head as under it:
// node crates/glass-cannon/ui-tests/meterlook.test.mjs (exits non-zero when something's wrong).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../ui/${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = read("app.js");

// As much of an element as these need.
class El {
  constructor(tag, className = "") {
    Object.assign(this, { tag, className, kids: [], hidden: false, title: "", props: {}, writes: 0 });
    this.style = { setProperty: (k, v) => (this.props[k] = v) };
  }
  append(...kids) {
    this.kids.push(...kids);
  }
  replaceChildren(...kids) {
    this.writes += 1;
    this.kids = kids;
  }
  get textContent() {
    return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join("");
  }
}
const el = (tag, className, text) => {
  const e = new El(tag, className);
  if (text !== undefined) e.append(text);
  return e;
};
const sign = (name, more) => new El("span", `w-i i-${name}${more ? ` ${more}` : ""}`);
const signsIn = (e) => e.kids.filter((k) => typeof k !== "string" && k.className.startsWith("w-i")).map((k) => k.className);
const page = () => {
  const made = new Map();
  return (id) => made.get(id) || made.set(id, new El("div")).get(id);
};
// A top-level function (or what's before it) out of app.js.
const cut = (pattern) => {
  const m = app.match(pattern);
  assert.ok(m, `app.js has no ${pattern}`);
  return m[0];
};
const fn = (name) => cut(new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n\\}\\n`));

const tests = {
  "how a fight ended is a tag: a word, and a drawn skull with how many"() {
    const endTag = new Function("el", "sign", `${fn("endTag")}return endTag;`)(el, sign);
    const say = (end, deaths) => {
      const t = endTag(end, deaths);
      return t && [t.className, t.textContent, signsIn(t), t.title];
    };
    assert.deepEqual(say("kill", 0), ["end-tag kill", "kill", [], "Ended on the kill"]);
    assert.deepEqual(say("wipe", 3), ["end-tag wipe", "wipe3", ["w-i i-skull"], "The boss reset (a wipe) · 3 deaths"]);
    assert.deepEqual(say(null, 1), ["end-tag ", "", ["w-i i-skull"], "1 death"]);
    assert.equal(say(null, 0), null);
  },

  "a notice's sign is drawn, its words and its title as they were"() {
    const $ = page();
    const now = Date.now() + 9999;
    const draw = (...notices) =>
      new Function("$", "el", "sign", "placeNotice", "list", `let notices = list, noticeTurn = 0;${cut(/\nconst NOTICE_SIGNS = [^\n]+\n/)}${fn("drawNotice")}drawNotice();`)($, el, sign, () => {}, notices.map((n) => ({ until: now, ...n })));
    const line = $("notice");
    draw({ text: "🔔 Dimensional Invasion in 5 min (20:30)", kind: "alert" });
    assert.deepEqual([signsIn(line), line.textContent, line.className], [["w-i i-bell"], "Dimensional Invasion in 5 min (20:30)", "alert"]);
    assert.equal(line.title, "🔔 Dimensional Invasion in 5 min (20:30)");
    draw({ text: "◆ Mossback soul +2 · 14/20 to level 3", kind: "soul" });
    assert.deepEqual([signsIn(line), line.textContent], [["w-i i-star"], "Mossback soul +2 · 14/20 to level 3"]);
    draw({ text: "+ Orrin joined", kind: "" });
    assert.deepEqual([signsIn(line), line.textContent], [[], "+ Orrin joined"]);
    // Every notice that begins with a sign has one drawn for it.
    const begins = [...app.matchAll(/\b(?:notice|keyedNotice)\((?:`[^`]*`, )?(?:invasion \? )?[`"]([^\w\s$+−{])/gu)].map((m) => m[1]);
    assert.ok(begins.length >= 4, begins.join());
    for (const s of begins) assert.ok(app.match(/\nconst NOTICE_SIGNS = ([^\n]+)\n/)[1].includes(`"${s}"`), s);
  },

  "the boss's cast is written only as it changes, a sign before it once it's to land"() {
    const $ = page();
    const say = new Function("$", "sign", `${cut(/\nlet castSaid = "";\n/)}${fn("sayCast")}return sayCast;`)($, sign);
    const name = $("bc-name");
    say("casting", "Thorn Eruption");
    say("casting", "Thorn Eruption");
    assert.deepEqual([name.writes, name.textContent, signsIn(name)], [1, "Thorn Eruption", []]);
    say("landing", "Thorn Eruption");
    assert.deepEqual([name.writes, name.textContent, signsIn(name)], [2, "Thorn Eruption", ["w-i i-warning"]]);
    say("next", "Rolling Stones");
    assert.equal(name.textContent, "next: Rolling Stones");
    say("", "");
    assert.equal(name.textContent, "");
    assert.equal((app.match(/\$\("bc-name"\)/g) || []).length, 1, "written past sayCast");
  },

  "the overlay is sent the cast to warn of, whatever the meter's own line has"() {
    const sent = [];
    const send = new Function("toHud", `${fn("sendBoss")}return sendBoss;`)((m) => sent.push(m));
    const line = { skill: 2, started_us: 20, cast_ms: 1000, cast_left_ms: 900 };
    const deadly = { skill: 1, started_us: 10, cast_ms: 3000, cast_left_ms: 2000 };
    const boss = (boss_ahead) => {
      send({ meter: { encounter: { active: true, target_boss: true, target: "Eternal Ludra", boss_cast: line } }, boss_ahead });
      const { cast, castKey, ahead } = sent.at(-1).boss;
      return [cast, castKey, ahead];
    };
    const ahead = { cast: deadly, cast_danger: true, hp_pct: 63.4, passed_pct: 81, rows: [{ id: "1:1", kind: "hp", skill: 1, name: null, cast_ms: 3000, mark: 50, in_s: null, of_s: null, learnt: false, bar: true, card: false }] };
    assert.deepEqual(boss(ahead), [deadly, 10, ahead]);
    // A harmless cast alone: on the meter's line, nothing to warn of.
    const calm = { cast: null, cast_danger: false, hp_pct: null, passed_pct: 100, rows: [] };
    assert.deepEqual(boss(calm), [null, 0, calm]);
    assert.deepEqual(boss(null), [null, 0, null]);
    // When a stagger last cut a cast of its. (That it's staggered is one of the rows.)
    const cut = (more) => {
      send({ meter: { encounter: { active: true, target_boss: true, target: "Made-up Warden", ...more } }, boss_ahead: calm });
      return sent.at(-1).boss.cut;
    };
    assert.deepEqual([cut({ boss_cut_us: 6 }), cut({})], [6, 0]);
  },

  "with the boss goes the look picked for its timers, between fights too, and none from an app that has none"() {
    const sent = [];
    const send = new Function("toHud", `${fn("sendBoss")}return sendBoss;`)((m) => sent.push(m));
    const look = (view) => {
      send({ meter: { encounter: { active: true, target_boss: true, target: "Made-up Warden" } }, boss_ahead: null, ...view });
      return [sent.at(-1).type, sent.at(-1).look];
    };
    assert.deepEqual(look({ boss_timers: { look: "ladder", learnt: true } }), ["gc-boss", "ladder"]);
    assert.deepEqual(look({ boss_timers: { look: "tags", learnt: false }, meter: { encounter: null } }), ["gc-boss", "tags"]);
    assert.equal(sent.at(-1).boss, null);
    assert.deepEqual(look({}), ["gc-boss", undefined]);
  },

  "the boss's figures keep a second line for the fight, and give it back after"() {
    const $ = page();
    const view = { meter: { encounter: { start_us: 1 } } };
    const room = new Function("$", "lastView", "appliedAppearance", `${cut(/\nlet bossRoom = [^\n]+\n/)}${fn("bossBarHeight")}return bossBarHeight;`)($, view, "");
    const bar = $("boss-bar");
    // (Its own height, or what it's told to keep.)
    let own = 28;
    Object.defineProperty(bar, "offsetHeight", { get: () => Math.max(own, parseFloat(bar.style.minHeight) || 0) });
    $("panel").offsetWidth = 420;
    assert.equal(room(), 28);
    own = 46;
    assert.equal(room(), 46);
    own = 28;
    assert.equal(room(), 46, "a shorter figure doesn't move the rows");
    assert.equal(bar.style.minHeight, "46px");
    $("panel").offsetWidth = 520;
    assert.equal(room(), 28, "made wider");
    own = 46;
    room();
    own = 28;
    view.meter.encounter.start_us = 2;
    assert.equal(room(), 28, "another fight");
    bar.hidden = true;
    assert.equal(room(), 0);
    // And the height that fits is worked out again with it.
    assert.match(fn("fitHeight"), /const key = \[[^\n]*, bossBarHeight\(\)\]\.join\("\|"\);/);
  },

  "the mode buttons say their mode: auto says auto, and smaller what it comes to; each written only as it changes"() {
    const made = new Map();
    let writes = 0;
    // (Its text, title and name count as they're written.)
    const node = () => {
      const said = { textContent: "", title: "" }, attrs = {}, classes = new Set();
      const n = { hidden: false, classes, getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => ((writes += 1), (attrs[k] = v)), classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
      for (const k of Object.keys(said)) Object.defineProperty(n, k, { get: () => said[k], set: (v) => ((writes += 1), (said[k] = v)) });
      return n;
    };
    const $ = (id) => made.get(id) || made.set(id, node()).get(id);
    const setText = new Function(`${read("theme.js").match(/\nfunction setText\([\s\S]*?\n\}\n/)[0]}return setText;`)();
    const words = cut(/\nconst SCOPES = [\s\S]*?\nconst VIEW_TITLES = [\s\S]*?\n\};\n/);
    let view = "damage";
    const [drawScope, drawView] = new Function("$", "setText", "meterView", `${words}${fn("sayMode")}${fn("drawScope")}${fn("drawViewSwitch")}return [drawScope, drawViewSwitch];`)($, setText, () => view);
    const scope = $("scope");
    const says = (meter, auto) => {
      drawScope(meter, auto);
      return [$("scope-mode").textContent, $("scope-now").hidden ? null : $("scope-now").textContent, scope.getAttribute("aria-label"), scope.title.split("\n").at(-1)];
    };
    assert.deepEqual(says({ scope: "party", party_size: 4 }, true), ["auto", "party", "Whose damage counts: auto, now party", "Click for mine"]);
    assert.match(scope.title, /^Auto: follows your party [^\n]+\nNow: Your party: [^\n]+ \(4 people\)\n/);
    const was = writes;
    says({ scope: "party", party_size: 4 }, true);
    assert.equal(writes, was, "nothing new, nothing written");
    assert.deepEqual(says({ scope: "mine", party_size: 0 }, true).slice(0, 3), ["auto", "mine", "Whose damage counts: auto, now mine"]);
    assert.match(scope.title, /\nNow: Just you/);
    assert.deepEqual(says({ scope: "mine", party_size: 0 }, false), ["mine", null, "Whose damage counts: mine", "Click for party"]);
    assert.deepEqual(says({ scope: "party", party_size: 4 }, false), ["party", null, "Whose damage counts: party", "Click for all"]);
    assert.deepEqual(says({ scope: "everyone", party_size: 0 }, false), ["all", null, "Whose damage counts: all", "Click for auto"]);
    const rows = $("view");
    drawView();
    assert.deepEqual([rows.textContent, rows.getAttribute("aria-label"), rows.title], ["dmg", "Rows show: dmg, damage dealt", "Damage dealt\nClick for healing done"]);
    view = "party";
    drawView();
    assert.deepEqual([rows.textContent, rows.getAttribute("aria-label")], ["party", "Rows show: party, your party: combat power and gear score"]);
    // The page has both words' places, the second hidden until there's something to say.
    assert.match(read("index.html"), /<button id="scope" type="button" class="scope-switch"><span id="scope-mode"><\/span><span id="scope-now" hidden><\/span><\/button>/);
  },

  "an open row's chosen columns: the head's words in a box of their own, every cell as wide as under it"() {
    const context = `${cut(/\nconst fmtCount = [^\n]+\nconst fmtPart = [^\n]+\n/)}${cut(/\nconst SKILL_FIGURES = [\s\S]*?\nconst SKILL_COLUMNS = [\s\S]*?\n\};\n/)}${fn("pickedSkillList")}return pickedSkillList;`;
    const list = new Function("el", "skillStats", "skillLabel", "rowView", "fmt", "fmtCell", context)(el, () => el("div", "stats"), (s) => el("span", "skill-label", s.name), () => "damage", String, String);
    const box = list({ skills: [{ name: "Wave Blow", damage: 1000, share: 0.37, hits: 10, outcomes: { crits: 3 } }] }, ["crit", "damage"]);
    const [, head, first] = box.kids;
    assert.deepEqual([head.className, first.className], ["skill head", "skill"]);
    const cells = (row) => row.kids[1].kids;
    assert.deepEqual(cells(head).map((c) => [c.kids[0].tag, c.textContent]), [["small", "crit"], ["small", "damage"]]);
    assert.deepEqual(cells(first).map((c) => [c.className, c.textContent]), [["", "30%"], ["amount", "1000"]]);
    assert.deepEqual(cells(head).map((c) => c.props), cells(first).map((c) => c.props));
  },

  "the page has the widgets' sheet, before the row styles, which win over it, and the name styles last; and a drawing for each sign"() {
    const sheets = [...read("index.html").matchAll(/<link [^>]*href="([\w-]+\.css)"/g)].map((m) => m[1]);
    assert.deepEqual(sheets, ["theme.css", "style.css", "widgets.css", "rowstyles.css", "namestyles.css"]);
    const css = read("widgets.css");
    const asked = new Set([...app.matchAll(/\bsign\(([^)]*)\)/g)].flatMap((m) => [...m[1].matchAll(/"([a-z-]+)"/g)].map((x) => x[1])).filter((n) => !/-mark$/.test(n)));
    for (const [, n] of app.match(/\nconst NOTICE_SIGNS = ([^\n]+)\n/)[1].matchAll(/: "([a-z-]+)"/g)) asked.add(n);
    assert.ok(asked.size >= 6, [...asked].join());
    for (const n of asked) assert.ok(css.includes(`.w-i.i-${n} { --i: url(`), `no drawing for ${n}`);
  },
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  try {
    test();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${e.stack}`);
  }
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exitCode = failed ? 1 : 0;
