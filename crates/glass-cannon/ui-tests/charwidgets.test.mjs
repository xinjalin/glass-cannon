// The widgets about you and your target in the overlay's look: the target frame's lines, made of
// labels, names, figures and a drawn sign (ui/target.html, target.js), and what the pages of all
// of them (stagger, player, vitals, cast bar, cooldowns, action bars, attack direction, combat
// text, the character notice) have in common. node charwidgets.test.mjs (exits non-zero on a failure). Made-up names only.

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

const PAGES = ["target", "stagger", "player", "vitals", "castbar", "cooldowns", "actionbar", "attackdirection", "combattext", "characternotice"];

// The page's own helpers, out of the files that have them.
const helper = (file, name) => {
  const src = read(file).match(new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{\\n[\\s\\S]*?\\n\\}\\n`));
  assert.ok(src, `${file} has no ${name}`);
  return src[0];
};

// target.html as it stands, with its scripts; `answer`: what the app says the target is.
function open(answer) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const root = parse(read("target.html"), doc);
  // (The page's own body: the parser starts inside it.)
  Object.assign(doc, {
    documentElement: root, body: root.querySelector("body") || root, createElement: (t) => new Node(t, doc),
    getElementById: (id) => root.all().find((n) => n.id === id) || null, querySelectorAll: (s) => root.querySelectorAll(s),
  });
  const p = { answer, doc, heard: {}, made: 0, tick: null };
  // Every time a line is put together, counted.
  for (const id of ["tf-cast-name", "tf-attacking", "tf-best", "tf-stagger-text"]) {
    const n = doc.getElementById(id);
    const put = n.replaceChildren.bind(n);
    n.replaceChildren = (...kids) => ((p.made += 1), put(...kids));
  }
  const context = vm.createContext({
    document: doc, console, $: doc.getElementById,
    invoke: async (cmd) => (cmd === "target" ? JSON.parse(JSON.stringify(p.answer)) : null),
    tauri: { event: { listen: (name, fn) => (p.heard[name] = fn) } },
    onTick: (_, fn) => (p.tick = fn),
    sign: (name) => Object.assign(new Node("span", doc), { className: `w-i i-${name}` }),
  });
  vm.runInContext(`const lastSeen = new Map();${helper("theme.js", "unchanged")}${helper("panel.js", "el")}${helper("panel.js", "fmt")}${helper("panel.js", "clock")}`, context);
  vm.runInContext(read("enrage.js"), context, { filename: "enrage.js" });
  vm.runInContext(read("target.js"), context, { filename: "target.js" });
  p.$ = doc.getElementById;
  p.say = async (change) => {
    p.answer = change === null ? null : { ...p.answer, ...change };
    await p.tick();
    await flush();
  };
  // A line as what it's made of: each part's class and text.
  p.line = (id) => p.$(id).children.map((n) => [n.className, n.textContent]);
  return p;
}
const BOSS = {
  name: "Vakron", boss: true, selected: true, mob_type: 1, hp: 27_400_000, max_hp: 68_000_000, time_to_kill_s: 214, player: null, enrage: null,
  cast: { skill_name: "Thorn Eruption", cast_ms: 3000, remaining_ms: 1400 }, attacking: "Kaelvar", attacking_you: false,
  stagger: { left: 3100, size: 10_000, state: 0, locked: false }, best: { dps: 21_900, kill_s: 396, kills: 4 }, my_dps: 100,
};

await run({
  async "the target's lines are labels, names and figures, and the arrow's drawn"() {
    const p = open(BOSS);
    await flush();
    assert.deepEqual(p.line("tf-cast-name"), [["w-label", "casting"], ["tf-cut", "Thorn Eruption"]]);
    assert.deepEqual(p.line("tf-attacking"), [["w-i i-to", ""], ["tf-cut", "Kaelvar"]]);
    assert.deepEqual(p.line("tf-best"), [["w-label", "best"], ["w-n", "21.9K"], ["w-label", "fastest"], ["w-n", "6:36"]]);
    assert.deepEqual(p.line("tf-stagger-text"), [["w-label", "stagger"], ["w-n", "3,100 / 10.0K"]]);
    assert.equal(p.$("tf-best").className, "");

    // A cast with no name says how long it is; one at you says so; broken, there's no figure.
    await p.say({ cast: { skill_name: null, cast_ms: 3000, remaining_ms: 1000 }, attacking: "Nerevane", attacking_you: true, stagger: { ...BOSS.stagger, state: 3 }, my_dps: 30_000 });
    assert.deepEqual(p.line("tf-cast-name"), [["w-label", "casting"], ["tf-cut", "3.0 s"]]);
    assert.deepEqual(p.line("tf-attacking"), [["w-i i-to", ""], ["tf-cut", "you"]]);
    assert.ok(p.$("tf-attacking").classList.contains("you"));
    assert.deepEqual(p.line("tf-stagger-text"), [["w-label", "staggered"]]);
    assert.equal(p.$("tf-stagger-fill").className, "broken");
    assert.equal(p.$("tf-best").className, "beating");

    await p.say({ stagger: { ...BOSS.stagger, locked: true }, attacking: null });
    assert.deepEqual(p.line("tf-stagger-text")[0], ["w-label", "stagger, locked"]);
    assert.deepEqual(p.line("tf-attacking"), [], "no arrow to nobody");
  },

  async "a line is put together again only when it says something else"() {
    const p = open(BOSS);
    await flush();
    const first = p.made;
    assert.ok(first >= 4 && first <= 8, `${first} lines made to begin with`);
    // Its cast going on and its HP going down: four looks a second, and no line of these changes.
    for (let ms = 1300; ms > 0; ms -= 250) await p.say({ hp: BOSS.hp - ms, cast: { ...BOSS.cast, remaining_ms: ms } });
    assert.equal(p.made, first);
    await p.say({ stagger: { ...BOSS.stagger, left: 2000 } });
    assert.equal(p.made, first + 1, "the one that changed, alone");
    // Gone, and there again.
    await p.say(null);
    assert.equal(p.$("frame").hidden, true);
  },

  "the stagger's words stand over its bar, as the cast's do"() {
    const html = read("target.html");
    assert.ok(html.indexOf('id="tf-stagger-text"') < html.indexOf('id="tf-stagger-fill"'));
    assert.ok(html.indexOf('id="tf-cast-name"') < html.indexOf('id="tf-cast-fill"'));
  },

  "every page has the overlay's sheet, last, and nothing the content policy refuses"() {
    for (const page of PAGES) {
      const html = read(`${page}.html`);
      const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
      assert.equal(sheets.at(-1), "widgets.css", page);
      assert.equal(sheets.filter((s) => s === "widgets.css").length, 1, page);
      assert.doesNotMatch(html.replace(/<!--[\s\S]*?-->/g, ""), /\sstyle=|<style|\son\w+=|<script>/, page);
      assert.doesNotMatch(read(`${page}.js`).replace(/\/\/.*$/gm, ""), /innerHTML|setAttribute\("style"|fetch\(/, page);
    }
  },

  "the signs the target draws are in the sheet"() {
    const css = read("widgets.css");
    for (const [, name] of read("target.js").matchAll(/\["sign", "([\w-]+)"\]/g)) assert.ok(css.includes(`.w-i.i-${name} {`), name);
  },

  "the timeline reckons with the size its icons are drawn at"() {
    // (Which of them overlap goes by it: cooldowns.js, drawSpread.)
    const drawn = read("widgets.css").match(/\n\.timeline \{ --icon: ([\d.]+)em; \}/);
    const reckoned = read("cooldowns.js").match(/const icon = fs \* ([\d.]+);/);
    assert.ok(drawn && reckoned);
    assert.equal(Number(reckoned[1]), Number(drawn[1]));
  },

  "combat text: the sheet gives the seven number styles no face of its own"() {
    // Only the plain one's numbers are in the overlay's font: the others have theirs from combatstyles.css.
    const css = read("widgets.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, s, b]) => [s.trim(), b]).filter(([s]) => /\.ct\b|\.ct-/.test(s));
    assert.ok(rules.length >= 2);
    for (const [s, b] of rules) {
      if (/\.ct-(num|x)\b/.test(s)) assert.match(s, /\[data-style="plain"\]/, s);
      assert.doesNotMatch(b, /animation|transition|transform|will-change/, `${s}: how it moves is combattext.js's`);
    }
  },
});
