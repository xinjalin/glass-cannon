// A boss's next casts on the overlay (ui/hud.js: the boss timers in their three looks, the warning
// card) and on the meter's cast line (ui/app.js), from the app's view to what's drawn:
// node crates/glass-cannon/ui-tests/bosstimers.test.mjs (exits non-zero when something's wrong).
// Every name, skill and time here is made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../ui/${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const [app, hud, theme] = ["app.js", "hud.js", "theme.js"].map(read);
const cutOut = (source, pattern) => {
  const m = source.match(pattern);
  assert.ok(m, `no ${pattern}`);
  return m[0];
};
const fn = (source, name) => cutOut(source, new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n\\}\\n`));

// As much of an element as these need. Each write of its text, its class, its bar or whether
// it's hidden is counted, and no style is set but how full a bar is (the meter's by its width, the
// timers' by a scale), how far down the ladder's line, where a tick is, and the card's name's size.
let writes = 0;
class El {
  constructor(tag) {
    Object.assign(this, { tag, children: [], dataset: {}, title: "", text: "", shown: true, cls: "", parentElement: null, clientWidth: 400, offsetWidth: 400, scrollWidth: 100 });
    this.style = new Proxy({}, {
      set: (s, k, v) => {
        assert.ok(/^(width|fontSize|transform|left)$/.test(k), `its ${String(k)} is set`);
        if (k !== "fontSize") writes += 1;
        s[k] = v;
        return true;
      },
    });
    this.classList = { toggle: (c, on) => this.classList.contains(c) !== on && (this.className = [...this.cls.split(" ").filter((x) => x && x !== c), ...(on ? [c] : [])].join(" ")), contains: (c) => this.cls.split(" ").includes(c) };
  }
  get className() { return this.cls; }
  set className(v) { writes += 1; this.cls = v; }
  get hidden() { return !this.shown; }
  set hidden(v) { writes += 1; this.shown = !v; }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { writes += 1; this.children = []; this.text = String(v); }
  get lastChild() { return this.children.at(-1); }
  append(...kids) { for (const k of kids) this.children.push(Object.assign(typeof k === "string" ? Object.assign(new El("#text"), { text: k }) : k, { parentElement: this })); }
  replaceChildren(...kids) { writes += 1; this.text = ""; this.children = []; this.append(...kids); }
  remove() { this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); }
  closest() { return { hidden: false }; }
}

const part = (li, c) => li.children.find((x) => `.${x.className}` === c);
const scale = (el) => Number(el.style.transform.match(/^scaleX\((.+)\)$/)[1]);

// Both pages on one clock: the meter's sends what the app gave it up to the overlay's.
function pages() {
  let now = 1000;
  const made = new Map();
  const $ = (id) => made.get(id) || made.set(id, new El(id)).get(id);
  const box = new El("section");
  box.append($("warning"));
  $("warning").append($("warning-what"), $("warning-name"), $("warning-time"));
  $("warning").hidden = true;
  let hear = null;
  const sounded = [];
  const around = {
    $,
    window: { addEventListener: (type, f) => type === "message" && (hear = f) },
    document: { createElement: (t) => new El(t), querySelectorAll: () => [] },
    performance: { now: () => now },
    getComputedStyle: () => ({ paddingLeft: "0", fontSize: "20" }),
    takeAppearance: () => {},
    chime: (notes) => sounded.push(notes),
    CHIMES: { boss: "boss", on_you: "on you", timer: [] },
    volumeOf: () => 100,
    setText: new Function(`${fn(theme, "setText")}return setText;`)(),
  };
  const overlay = hud.slice(hud.indexOf("\nlet boss = null;\n"), hud.indexOf("// ---------------------------------------------------------------- hidden cubes"));
  assert.ok(overlay.length > 1000, "hud.js has no boss warnings and timers");
  const drawn = new Function(...Object.keys(around), `let soundVolume = 1;${overlay}return () => { const since = performance.now() - bossAt; drawWarnings(since); drawTimers(since); };`)(...Object.values(around));

  let ticks = 0, drew = 0;
  const timers = { setTimeout: () => ++ticks, clearTimeout: () => {} };
  const meter = { ...around, ...timers, toHud: (data) => hear({ data }), clock: (s) => `0:${String(Math.floor(s)).padStart(2, "0")}`, sign: (name) => Object.assign(new El("span"), { cls: `w-i i-${name}` }) };
  const line = new Function(...Object.keys(meter), `let lastView, lastViewAt;${cutOut(app, /\nlet castLine = null;\nconst CAST_TITLES = \{[\s\S]*?\n\};\n/)}${fn(app, "drawBossCast")}${cutOut(app, /\nlet castSaid = "";\n/)}${fn(app, "sayCast")}${cutOut(app, /\nlet castLineTimer = 0;\n/)}${fn(app, "tickCastLine")}${fn(app, "sendBoss")}
    return { view: (v) => { lastView = v; lastViewAt = performance.now(); sendBoss(v); drawBossCast(v.meter.encounter, v.target); }, tick: tickCastLine };`)(...Object.values(meter));

  return {
    $,
    sounded,
    // A view of the app's, drawn; `ms` go by, with no new one.
    // (`boss_down`: the app sends it to the meter's line and as the timers' first row.)
    view({ cast = null, rows = [], hp = null, passed = 100, look = "bars", timers = { look, learnt: true }, next = null, mechanics = [], danger = !!cast, target = null, setting = true, casts = {}, boss_ahead, ...enc } = {}) {
      const d = enc.boss_down;
      if (d) rows = [row("down", null, { id: "down", skill: 0, cast_ms: 0, in_s: d.left_ms / 1000, of_s: d.total_ms / 1000 }), ...rows];
      line.view({
        meter: { encounter: { active: true, target_boss: true, target: "Made-up Warden", boss_cast: cast, ...enc } },
        boss_casts: setting, boss_next: next, boss_ahead: boss_ahead === undefined ? { cast, cast_danger: danger, hp_pct: hp, passed_pct: passed, rows } : boss_ahead, boss_mechanics: mechanics, alert_sound: true, target, ...(timers && { boss_timers: timers }),
        sounds: { on: true, volume: 100, alerts: {}, casts, muted: [], files: [] },
      });
      const was = writes;
      drawn();
      drew = writes - was;
    },
    // How much the last view had the overlay write (the meter's line is another page's).
    drew: () => drew,
    wait(ms) {
      now += ms;
      line.tick();
      drawn();
    },
    look: () => $("timers").dataset.look,
    held: () => $("timers").classList.contains("held"),
    // Each row: its class, its tag, its name, what's at its right, and how full its bar is. The ladder's line:
    // what it says, and how far down it is.
    rows: () => $("timers").children.map((li) => (li.className === "line" ? ["line", li.children[1].textContent, li.children[1].style.transform] : [li.className, ...[".tag", ".name", ".left"].map((c) => part(li, c).textContent), scale(part(li, ".fill"))])),
    // The boss's health under each row: how far it's filled and where its tick is, null where there's none.
    tracks: () => $("timers").children.filter((li) => li.className !== "line").map((li) => part(li, ".track")).map((t) => (t.hidden ? null : [t.children[0].style.transform, t.children[1].style.left])),
    rail: () => $("timers").children.find((li) => li.className === "line").children[0].children[0].style.transform,
    // What the card says, null when it isn't there.
    card: () => ($("warning").hidden ? null : [$("warning").className, $("warning-name").textContent, $("warning-time").textContent]),
    line: () => [$("boss-cast").className, $("bc-name").textContent, $("bc-time").textContent, $("bc-fill").style.width],
  };
}

const down = (left_ms, total_ms = 5100) => ({ since_us: 7_000_000, total_ms, left_ms });
const casting = (skill, left, more = {}) => ({ skill, skill_name: `Test Slam ${skill}`, started_us: skill * 1_000_000, cast_ms: 4000, cast_left_ms: left, lands_ms: 0, lands_left_ms: 0, ...more });
const coming = (skill, in_s, more = {}) => ({ skill, skill_name: `Test Slam ${skill}`, cast_ms: 3000, lands_ms: 0, danger: true, timer: true, in_s, ...more });
// A row as the app sends it (bosstimers.rs, `rows`), one of each kind, and a quiet mechanic's card.
const row = (kind, name, more = {}) => ({ id: `1:${kind}`, kind, skill: 1, name, cast_ms: 4000, mark: null, in_s: null, of_s: null, learnt: false, bar: true, card: false, ...more });
const KINDS = [
  row("count", "Supernova Test", { mark: 50, in_s: 3.2, of_s: 5 }), row("count", "Test Blast", { in_s: 9.5, of_s: 10 }), row("next", "Test Gaze", { mark: 81 }), row("any", "Test Stars"), row("soon", "Test Sweep"),
  row("cool", "Test Rain", { in_s: 12, of_s: 30 }), row("about", "Test Well", { in_s: 14, of_s: 30 }), row("hp", "Test Collapse", { mark: 50 }), row("hp", "Test Comet", { mark: 15, learnt: true }),
];
const quiet = (id, skill, step) => ({ key: `${id}:1000${step == null ? "" : `:${step}`}`, what: "made-up hits", say: "four hits", left_ms: 2000, skill, quiet: true });
const SAYS = "staggered · casts again";

const tests = {
  "each kind in bars: what it says, its class, and how full its bar is"() {
    const p = pages();
    p.view({ hp: 62.4, passed: 81, rows: KINDS });
    assert.equal(p.look(), "bars");
    assert.deepEqual(p.rows(), [
      ["count danger near", "", "Supernova Test", "3.2 s", 0.64],
      ["count danger", "", "Test Blast", "9.5 s", 0.95],
      ["next", "", "Test Gaze", "next", 0],
      ["any", "", "Test Stars", "any moment", 0],
      ["soon", "", "Test Sweep", "soon", 0],
      ["cool", "", "Test Rain", "ready in 12 s", 0.4],
      ["about", "", "Test Well", "about 0:14", 0.465],
      ["hp", "", "Test Collapse", "at 50%", 0],
      ["hp learnt far", "", "Test Comet", "at 15%learnt", 0],
    ]);
  },

  "each kind in tags: the mark, its own cooldown, not sure, learnt; the boss's health on the nearest that waits"() {
    const p = pages();
    p.view({ look: "tags", hp: 62.4, passed: 81, rows: KINDS });
    assert.equal(p.look(), "tags");
    assert.deepEqual(p.rows(), [
      ["count danger near", "50%", "Supernova Test", "3.2 s", 0.64],
      ["count danger", "in", "Test Blast", "9.5 s", 0.95],
      ["next", "81%", "Test Gaze", "next", 0],
      ["any", "cd", "Test Stars", "any moment", 0],
      ["soon", "~", "Test Sweep", "soon", 0],
      ["cool", "cd", "Test Rain", "12 s", 0.4],
      ["about", "~", "Test Well", "0:14", 0.465],
      ["hp", "50%", "Test Collapse", "HP 63%", 0],
      ["hp learnt far", "15%?", "Test Comet", "", 0],
    ]);
    // One that's due goes by its mark, a learnt one's with its question mark; next on its own cooldown; health not known.
    p.view({ look: "tags", rows: [row("next", "Test Spear"), row("soon", "Test Tether", { mark: 66 }), row("soon", "Test Comet", { mark: 15, learnt: true }), row("hp", "Test Collapse", { mark: 30 })] });
    assert.deepEqual(p.rows().map((r) => [r[1], r[3]]), [["cd", "next"], ["66%", "soon"], ["15%?", "soon"], ["30%", ""]]);
  },

  "each kind on the ladder: the same words above the boss's health, its marks as rungs under it"() {
    const p = pages();
    p.view({ look: "ladder", hp: 62.4, passed: 81, rows: KINDS });
    assert.equal(p.look(), "ladder");
    assert.deepEqual(p.rows(), [
      ["count danger near", "", "Supernova Test", "3.2 s", 0.64],
      ["count danger", "", "Test Blast", "9.5 s", 0.95],
      ["next", "", "Test Gaze", "next", 0],
      ["any", "", "Test Stars", "any moment", 0],
      ["soon", "", "Test Sweep", "soon", 0],
      // (No bar there but a countdown's and the stagger's.)
      ["cool", "", "Test Rain", "ready in 12 s", 0],
      ["about", "", "Test Well", "about 0:14", 0],
      ["line", "HP 63%", "translateY(58%)"],
      ["hp", "50%", "Test Collapse", "", 0],
      ["hp learnt far", "15%", "Test Comet", "learnt", 0],
    ]);
  },

  "only a real countdown has the red's class, in any look, and a look there isn't draws bars"() {
    for (const look of ["bars", "ladder", "tags", "pie", undefined, null, 5]) {
      const p = pages();
      p.view({ look, hp: 40, passed: 50, boss_down: down(3400), rows: KINDS });
      assert.equal(p.look(), ["ladder", "tags"].includes(look) ? look : "bars");
      const rows = p.rows().filter((r) => r[0] !== "line");
      assert.equal(rows.length, 1 + KINDS.length);
      for (const [cls] of rows) assert.equal(/\bdanger\b/.test(cls), cls.startsWith("count"), cls);
    }
    // No look sent at all: as from an app that has none.
    const p = pages();
    p.view({ timers: null, rows: [row("next", "Test Gaze")] });
    assert.deepEqual([p.look(), p.rows().length], ["bars", 1]);
  },

  "an app that sends no rows, or a row of a kind this page doesn't know, draws none"() {
    const p = pages();
    for (const boss_ahead of [null, { cast: null, cast_danger: false }, { upcoming: [{ skill: 1, in_s: 3, danger: true, timer: true }] }]) {
      p.view({ boss_ahead });
      assert.deepEqual([p.rows(), p.card()], [[], null]);
    }
    p.view({ rows: [row("sideways", "Test Gaze"), row("next", "Test Slam")] });
    assert.deepEqual(p.rows().map((r) => r[2]), ["Test Slam"]);
  },

  "the times run on between messages, each to its own end"() {
    const p = pages();
    const rows = [row("count", "Test Blast", { in_s: 6, of_s: 8 }), row("cool", "Test Rain", { in_s: 2, of_s: 20 }), row("about", "Test Well", { in_s: 3, of_s: 30 })];
    const says = () => p.rows().map((r) => [r[0], r[3], r[4]]);
    p.view({ rows });
    assert.deepEqual(says(), [["count danger", "6.0 s", 0.75], ["cool", "ready in 2.0 s", 0.1], ["about", "about 0:03", 0.1]]);
    p.wait(1000);
    assert.deepEqual(says(), [["count danger near", "5.0 s", 0.625], ["cool", "ready in 1.0 s", 0.05], ["about", "about 0:02", 0.065]], "amber from five seconds on");
    p.wait(1000);
    // A cooldown that ran out is ready: any moment. It doesn't go, and doesn't say nought.
    assert.deepEqual(says()[1], ["any", "any moment", 0]);
    p.wait(1000);
    // A time of an earlier fight that has gone by is gone.
    assert.deepEqual(says(), [["count danger near", "3.0 s", 0.375], ["any", "any moment", 0]]);
    p.wait(3000);
    assert.deepEqual(says()[0], ["count danger near", "now", 0]);
  },

  "a time is said in tenths under ten seconds, then whole, then in minutes; an earlier fight's in minutes always"() {
    const p = pages();
    const says = (kind, in_s) => (p.view({ look: "tags", rows: [row(kind, "Test", { in_s, of_s: 100 })] }), p.rows()[0][3]);
    assert.deepEqual([0.04, 3.2, 9.94, 9.96, 14.4, 59.4, 59.6, 64, 125].map((s) => says("count", s)), ["0.0 s", "3.2 s", "9.9 s", "10 s", "14 s", "59 s", "1:00", "1:04", "2:05"]);
    assert.deepEqual([0.2, 7.4, 14, 75].map((s) => says("about", s)), ["0:01", "0:07", "0:14", "1:15"]);
  },

  "a cast with no name says whose it is, after the health it comes at, else how long it takes"() {
    const p = pages();
    p.view({ hp: 90, rows: [row("count", null, { mark: 80, in_s: 2, of_s: 4 }), row("any", null), row("soon", null, { cast_ms: 0 }), row("hp", null, { mark: 33 })] });
    assert.deepEqual(p.rows().map((r) => r[2]), ["80% cast · Made-up Warden", "4.0 s cast · Made-up Warden", "a cast · Made-up Warden", "33% cast · Made-up Warden"]);
    // The card counts it down: the boss's name is enough.
    p.view({ rows: [row("count", null, { mark: 80, in_s: 2, of_s: 4, card: true })] });
    assert.deepEqual(p.card(), ["soon", "Made-up Warden", "in 2 s"]);
  },

  "the boss's health under a bar that waits: filled to it by the whole percent, rounded up, a tick at the mark"() {
    const p = pages();
    const rows = [row("any", "Test Stars"), row("hp", "Supernova Test", { mark: 50 }), row("hp", "Test Collapse", { mark: 30 })];
    p.view({ hp: 50.4, rows });
    assert.deepEqual(p.tracks(), [null, ["scaleX(0.51)", "50%"], ["scaleX(0.51)", "30%"]]);
    p.view({ hp: 50.1, rows });
    assert.equal(p.drew(), 0, "within the same percent nothing is written");
    p.view({ hp: 49.9, rows: [row("next", "Supernova Test", { mark: 50 }), rows[2]] });
    assert.deepEqual(p.tracks(), [null, ["scaleX(0.5)", "30%"]]);
    // Not known: what it says, and no line. Nor in the other looks.
    p.view({ hp: null, rows });
    assert.deepEqual([p.tracks(), p.rows()[1][3]], [[null, null, null], "at 50%"]);
    for (const look of ["ladder", "tags"]) {
      p.view({ look, hp: 60, rows });
      assert.deepEqual(p.tracks().filter(Boolean), [], look);
    }
    // (A mark that isn't whole comes back from the page's style in the same words: not written again.)
    p.view({ hp: 60, rows: [row("hp", "Test", { mark: 33.29999923706055 })] });
    assert.equal(p.tracks()[0][1], "33.3%");
  },

  "a cast goes from its mark to a countdown to gone, its place used again"() {
    for (const look of ["bars", "ladder", "tags"]) {
      const p = pages();
      const later = row("hp", "Test Collapse", { mark: 30 });
      const kinds = () => p.rows().filter((r) => r[0] !== "line").map((r) => [r[0], r[2]]);
      p.view({ look, hp: 51, passed: 81, rows: [row("any", "Test Stars"), row("hp", "Supernova Test", { mark: 50 }), later] });
      assert.deepEqual(kinds(), [["any", "Test Stars"], ["hp", "Supernova Test"], ["hp far", "Test Collapse"]]);
      p.view({ look, hp: 49.5, passed: 50, rows: [row("count", "Supernova Test", { mark: 50, in_s: 3, of_s: 5 }), row("any", "Test Stars"), later] });
      assert.deepEqual(kinds(), [["count danger near", "Supernova Test"], ["any", "Test Stars"], ["hp", "Test Collapse"]]);
      p.view({ look, hp: 49, passed: 50, rows: [row("any", "Test Stars"), later] });
      assert.deepEqual(kinds(), [["any", "Test Stars"], ["hp", "Test Collapse"]]);
      p.view({ look, rows: [] });
      assert.deepEqual(p.rows(), []);
    }
  },

  "the ladder's line goes down from the last mark passed to the next, and back up as one is passed"() {
    const p = pages();
    const line = (hp, passed, ...marks) => {
      p.view({ look: "ladder", hp, passed, rows: [row("any", "Test Stars"), ...marks.map((mark) => row("hp", `Test ${mark}`, { mark }))] });
      const at = p.rows().findIndex((r) => r[0] === "line");
      return at < 0 ? null : [at, ...p.rows()[at].slice(1)];
    };
    assert.deepEqual(line(100, 100, 80, 50), [1, "HP 100%", "translateY(0%)"]);
    assert.deepEqual(line(89.5, 100, 80, 50), [1, "HP 90%", "translateY(50%)"]);
    assert.deepEqual(line(80.1, 100, 80, 50), [1, "HP 81%", "translateY(95%)"]);
    assert.deepEqual(line(80, 80, 50), [1, "HP 80%", "translateY(0%)"]);
    assert.deepEqual(line(50.1, 80, 50), [1, "HP 51%", "translateY(97%)"]);
    // Never past either end, whatever it's told; nothing said of what was passed: from 100.
    assert.deepEqual([line(95, 81, 50)[2], line(40, 81, 50)[2], line(60, 50, 50)[2], line(75, null, 50)[2]], ["translateY(0%)", "translateY(100%)", "translateY(100%)", "translateY(50%)"]);
    // No marks: a plain list. Its health not known: the rungs without the line.
    assert.equal(line(60, 81), null);
    assert.equal(line(null, 100, 50), null);
    assert.deepEqual(p.rows().map((r) => [r[0], r[1]]), [["any", ""], ["hp", "50%"]]);
    // The rail goes down with it.
    assert.deepEqual(line(75, 100, 50), [1, "HP 75%", "translateY(50%)"]);
    assert.equal(p.rail(), "translateY(50%)");
  },

  "the rows under a stagger are held, and go on counting"() {
    for (const look of ["bars", "ladder", "tags"]) {
      const p = pages();
      const rows = [row("next", "Supernova Test", { mark: 50 }), row("cool", "Test Stars", { in_s: 5, of_s: 30 })];
      p.view({ look, hp: 46, passed: 50, rows });
      assert.ok(!p.held());
      p.view({ look, hp: 46, passed: 50, boss_down: down(3400), rows });
      assert.ok(p.held());
      assert.equal(p.rows()[0][0], "down", "in the first place at once");
      p.wait(1000);
      assert.match(p.rows()[2][3], /^(ready in )?4\.0 s$/);
      p.view({ look, rows });
      assert.ok(!p.held());
    }
  },

  "the first row says it's staggered and when it casts again, its bar running out"() {
    const p = pages();
    p.view({ rows: [row("count", "Test Slam", { in_s: 12, of_s: 30 })] });
    assert.deepEqual(p.rows(), [["count danger", "", "Test Slam", "12 s", 0.4]]);
    p.view({ boss_down: down(5100) });
    assert.deepEqual(p.rows(), [["down", "", "Staggered", "casts again in 5.1 s", 1]], "no colour of a cast's");
    p.wait(2550);
    assert.deepEqual(p.rows(), [["down", "", "Staggered", "casts again in 2.5 s", 0.5]]);
    p.wait(2550);
    assert.deepEqual(p.rows(), [["down", "", "Staggered", "casts again now", 0]]);
    p.view({ look: "tags", boss_down: down(3400) });
    assert.deepEqual(p.rows(), [["down", "", "Staggered, casts again in", "3.4 s", 0.665]]);
    p.view({ look: "tags", boss_down: down(0) });
    assert.deepEqual(p.rows(), [["down", "", "Staggered, casts again", "now", 0]]);
    // Up again.
    p.view();
    assert.deepEqual(p.rows(), []);
  },

  "a cast whose timer is off has no row, and takes no part in the ladder"() {
    const p = pages();
    p.view({ look: "ladder", hp: 60, passed: 100, rows: [row("any", "Test Stars"), row("hp", "Test Collapse", { mark: 30 }), row("hp", "Test Hidden", { mark: 50, bar: false }), row("count", "Test Blast", { in_s: 3, of_s: 5, bar: false, card: true })] });
    assert.deepEqual(p.rows().map((r) => r[2]), ["Test Stars", "translateY(57%)", "Test Collapse"]);
    // Its warning may still be on.
    assert.deepEqual(p.card(), ["soon", "Test Blast", "in 3 s"]);
  },

  "nothing is written again that says the same, in any look"() {
    for (const look of ["bars", "ladder", "tags"]) {
      const p = pages();
      const all = { look, hp: 62.4, passed: 81, rows: KINDS };
      p.view(all);
      p.view(all);
      assert.equal(p.drew(), 0, `${look}: the same view again`);
      p.view({ ...all, boss_down: down(4000) });
      let was = writes;
      p.wait(0);
      assert.equal(writes, was, look);
      // Rows that only wait: nothing moves, however long.
      p.view({ look, hp: 40, passed: 50, boss_down: down(0), rows: KINDS.filter((r) => r.in_s == null) });
      was = writes;
      p.wait(5000);
      assert.equal(writes, was, look);
    }
  },

  "a second going by writes a row's own figure and bar, and no other row's"() {
    const p = pages();
    const rows = [row("cool", "Test Rain", { in_s: 42.3, of_s: 100 }), row("any", "Test Stars"), row("hp", "Supernova Test", { mark: 50 })];
    p.view({ look: "ladder", hp: 62, passed: 81, rows });
    const was = writes;
    p.wait(1000);
    assert.equal(writes, was + 1, "its figure; a cooldown has no bar there");
  },

  "no row of any kind makes a sound, nor the card that says one is coming"() {
    for (const look of ["bars", "ladder", "tags"]) for (const r of [...KINDS, row("count", "Test Blast", { in_s: 3, of_s: 5, card: true }), row("about", "Test Blast", { in_s: 4, of_s: 30, card: true })]) {
      const p = pages();
      p.view({ look, hp: 60, rows: [r], casts: { 1: "chime" } });
      for (let i = 0; i < 140; i++) p.wait(50);
      assert.deepEqual(p.sounded, [], `${look}, ${r.kind}`);
    }
  },

  "“coming” is the first row with a card in its last five seconds"() {
    const p = pages();
    const at = (...rows) => (p.view({ rows }), p.card());
    assert.equal(at(row("count", "Test A", { in_s: 5.2, of_s: 9, card: true })), null);
    p.wait(300);
    assert.deepEqual(p.card(), ["soon", "Test A", "in 5 s"]);
    assert.deepEqual(at(row("count", "Test Quiet", { in_s: 1, of_s: 9 }), row("about", "Test B", { in_s: 4.5, of_s: 30, card: true }), row("count", "Test C", { in_s: 2, of_s: 9, card: true })), ["soon", "Test B", "in 5 s"]);
    // None of those that say no second, or may not.
    assert.equal(at(...KINDS), null);
    // It goes as its time is up: a countdown over is no cast.
    at(row("count", "Test A", { in_s: 0.5, of_s: 9, card: true }));
    p.wait(600);
    assert.equal(p.card(), null);
  },

  "the card's order: what to do, the cast, on you, coming, and a quiet mechanic last"() {
    const p = pages();
    const all = {
      mechanics: [quiet("q", 7), { key: "m:1", what: "made-up check", say: "stand still", left_ms: 4000 }],
      cast: casting(1, 3000), boss_on_you_us: 5, rows: [row("count", "Test Blast", { in_s: 3, of_s: 5, card: true })],
    };
    const title = (left) => (p.view(left), p.card() && p.card()[1]);
    assert.equal(title(all), "stand still");
    const mine = { ...all, mechanics: [all.mechanics[0]] };
    assert.equal(title(mine), "Test Slam 1");
    assert.equal(title({ ...mine, cast: null }), "on you");
    assert.equal(title({ ...mine, cast: null, boss_on_you_us: 0 }), "Test Blast");
    assert.equal(title({ ...mine, cast: null, boss_on_you_us: 0, rows: [] }), "four hits");
  },

  "a quiet card sounds only where you gave its cast a sound, and then once, as it starts"() {
    const p = pages();
    const see = (m, casts = {}) => (p.view({ mechanics: [m], casts }), p.sounded.length);
    assert.equal(see(quiet("q", 7)), 0);
    assert.equal(see(quiet("r", 7), { 8: "chime" }), 0, "another cast's");
    assert.equal(see(quiet("s", 7), { 7: "chime" }), 1);
    assert.equal(see(quiet("s", 7), { 7: "chime" }), 1);
    assert.equal(see(quiet("t", 7), { 7: "none" }), 1, "none picked");
    // Its steps are one cast's: the first alone, though each has a key of its own.
    assert.equal(see(quiet("u", 7, 0), { 7: "chime" }), 2);
    for (const step of [1, 2, 3]) assert.equal(see(quiet("u", 7, step), { 7: "chime" }), 2);
    // First seen part of the way through: too late for it.
    assert.equal(see(quiet("v", 7, 2), { 7: "chime" }), 2);
    // A card with a sound that comes up between two looks at it is as ever, and the quiet one stays quiet after it.
    p.view({ mechanics: [quiet("w", 7, 0)], casts: {}, cast: casting(3, 2000) });
    assert.equal(p.sounded.length, 3);
    assert.equal(see(quiet("w", 7, 1)), 3);
    p.view({ mechanics: [quiet("w", 7, 1)], cast: casting(3, 1000) });
    assert.equal(p.sounded.length, 3, "and the cast's own card doesn't chime twice");
  },

  "the meter's line says it's staggered, and what's left of it"() {
    const p = pages();
    p.view({ boss_down: down(4200, 5000) });
    assert.deepEqual(p.line(), ["staggered", SAYS, "in 4.2s", "84%"]);
    assert.equal(p.$("boss-cast").title, "Staggered: about when it casts again");
    // Near its end it isn't red, as a cast about to land is.
    p.wait(3700);
    assert.deepEqual(p.line(), ["staggered", SAYS, "in 0.5s", "10%"]);
    p.wait(500);
    assert.deepEqual(p.line(), ["staggered", SAYS, "any moment", "0%"]);
    p.view();
    assert.deepEqual(p.line(), ["idle", "", "", "0"]);
  },

  "casting comes first on the line, then landing, staggered and next"() {
    const p = pages();
    const next = coming(9, 12);
    const all = { boss_down: down(4000), next };
    p.view({ ...all, cast: casting(1, 2000, { lands_ms: 1000, lands_left_ms: 3000 }) });
    assert.deepEqual(p.line(), ["casting", "Test Slam 1", "2.0s", "50%"]);
    p.view({ ...all, cast: casting(1, 0, { lands_ms: 1000, lands_left_ms: 900 }) });
    assert.deepEqual(p.line(), ["landing soon", "Test Slam 1", "lands 0.9s", "90%"]);
    p.view(all);
    assert.equal(p.line()[1], SAYS);
    p.view({ next });
    assert.deepEqual(p.line().slice(0, 3), ["next", "next: Test Slam 9", "in 0:12"]);
    p.view({ next: coming(9, 5) });
    assert.equal(p.line()[0], "next soon");
  },

  "a cast that waits for the boss's health: the line says at which, with no seconds and never red"() {
    const p = pages();
    p.view({ next: coming(9, 0, { at_pct: 50 }) });
    assert.deepEqual(p.line().slice(0, 3), ["next", "next: Test Slam 9", "at 50%"]);
    assert.match(p.$("boss-cast").title, /health/);
    const was = writes;
    p.wait(9000);
    assert.deepEqual([p.line()[0], writes], ["next", was]);
    p.view({ next: coming(9, 3) });
    assert.deepEqual([p.line()[0], p.line()[2]], ["next soon", "in 0:03"]);
    assert.doesNotMatch(p.$("boss-cast").title, /health/);
  },

  "the line leaves it out with the boss's casts off, and for a target that's no boss"() {
    const p = pages();
    p.view({ boss_down: down(4000), setting: false });
    assert.equal(p.line()[0], "idle");
    p.view({ boss_down: down(4000), target_boss: false, target: { cast: { skill_name: "Small Bite", cast_ms: 2000, remaining_ms: 1000 } } });
    assert.deepEqual(p.line(), ["casting", "Small Bite", "1.0s", "50%"]);
    assert.deepEqual(p.rows(), []);
  },

  "a cut cast's card goes at once"() {
    const p = pages();
    p.view({ cast: casting(1, 3000) });
    assert.deepEqual(p.card(), ["now", "Test Slam 1", "3.0 s"]);
    p.wait(400);
    p.view({ boss_cut_us: 50, boss_down: down(5000) });
    assert.equal(p.card(), null);
    p.wait(100);
    assert.equal(p.card(), null, "and doesn't come back");
    // So does one cut as it was to land, and one whose time ran out just before word of it came.
    p.view({ cast: casting(2, 0, { lands_ms: 2000, lands_left_ms: 1500 }), boss_cut_us: 50 });
    assert.deepEqual(p.card(), ["now lands", "Test Slam 2", "1.5 s"]);
    p.view({ boss_cut_us: 60 });
    assert.equal(p.card(), null);
    p.view({ cast: casting(3, 100), boss_cut_us: 60 });
    p.wait(200);
    assert.deepEqual(p.card(), ["now over", "Test Slam 3", "now"]);
    p.view({ boss_cut_us: 70 });
    assert.equal(p.card(), null);
    // A mechanic's whose cast was cut, too.
    p.view({ mechanics: [{ key: "m", what: "made-up check", say: "stand still", left_ms: 4000 }], boss_cut_us: 70 });
    assert.equal(p.card()[1], "stand still");
    p.view({ boss_cut_us: 80 });
    assert.equal(p.card(), null);
  },

  "a card that landed or ended by itself stays its moment, dimmed"() {
    const p = pages();
    // (A cut earlier in the fight is no cut of this one.)
    p.view({ cast: casting(1, 0, { lands_ms: 2000, lands_left_ms: 500 }), boss_cut_us: 50 });
    p.wait(450);
    p.wait(50);
    assert.deepEqual(p.card(), ["now lands over", "Test Slam 1", "landed"]);
    p.view({ boss_cut_us: 50 });
    assert.deepEqual(p.card(), ["now lands over", "Test Slam 1", "landed"]);
    p.wait(1400);
    assert.notEqual(p.card(), null);
    p.wait(200);
    assert.equal(p.card(), null);
    // Staggered with nothing cut (Ludra's are): as ever.
    p.view({ cast: casting(2, 200) });
    p.view({ boss_down: down(10_000, 10_100) });
    assert.deepEqual(p.card(), ["now over", "Test Slam 2", "now"]);
  },

  "a cast that lasts through the stagger keeps its card, and its moment after"() {
    const p = pages();
    p.view({ cast: casting(1, 0, { lands_ms: 4000, lands_left_ms: 3000 }) });
    // (Another was cut, and this one goes on.)
    p.view({ cast: casting(1, 0, { lands_ms: 4000, lands_left_ms: 2900 }), boss_cut_us: 50, boss_down: down(5000) });
    assert.deepEqual(p.card(), ["now lands", "Test Slam 1", "2.9 s"]);
    p.view({ boss_cut_us: 50, boss_down: down(4900) });
    assert.deepEqual(p.card(), ["now lands over", "Test Slam 1", "landed"]);
  },

  "the stagger itself has no card and makes no sound"() {
    const p = pages();
    p.view({ boss_down: down(5000), boss_cut_us: 50 });
    p.wait(1000);
    assert.deepEqual([p.card(), p.sounded], [null, []]);
    p.view({ cast: casting(1, 3000), boss_cut_us: 50 });
    assert.deepEqual(p.sounded, ["boss"]);
  },
};

let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  try {
    run();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed += 1;
    console.error(`FAIL ${name}\n${e.stack}`);
  }
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
