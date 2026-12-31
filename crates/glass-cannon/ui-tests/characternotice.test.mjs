// The character notice (ui/characternotice.html, characternotice.js, characternotice.css): node
// crates/glass-cannon/ui-tests/characternotice.test.mjs (exits non-zero on a failure).
//
// One box that's there while the app says it doesn't know your character, and nothing at all
// otherwise; a sample of it while the overlay's arranged. It asks once a second, and only while
// it can be seen. When it's to show is the app's to say (characternotice.rs, with its own tests);
// that its plate goes with it is the overlay's (glass.test.mjs).

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

const html = read("characternotice.html");
const code = read("characternotice.js").replace(/\/\/.*$/gm, "");
const css = read("characternotice.css").replace(/\/\*[\s\S]*?\*\//g, "");

// The page as it stands with its script; `answer`: what the app says, or an error to throw.
async function open({ answer = { show: false }, hidden = false } = {}) {
  const doc = { on: {}, hidden };
  const root = parse(html, doc);
  Object.assign(doc, { documentElement: root, getElementById: (id) => root.all().find((n) => n.id === id) || null, createElement: (t) => new Node(t, doc) });
  const p = { answer, doc, asked: [], told: [], ticks: [] };
  const messages = [];
  const context = {
    document: doc, console, $: doc.getElementById,
    addEventListener: (type, fn) => type === "message" && messages.push(fn),
    parent: { postMessage: (m) => p.told.push({ ...m }) },
    invoke: async (...args) => {
      p.asked.push(args);
      if (p.answer instanceof Error) throw p.answer;
      return p.answer;
    },
    onTick: (ms, fn) => p.ticks.push([ms, fn]),
    // (No timer of its own: the clock's ticks are what it asks on.)
    setInterval: () => assert.fail("a timer"), setTimeout: () => assert.fail("a timer"),
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read("characternotice.js"), context, { filename: "characternotice.js" });
  await flush();
  p.panel = doc.getElementById("panel");
  // What's on the screen: nothing, the notice, or its sample.
  p.shows = () => (p.panel.hidden ? null : p.panel.classList.contains("sample") ? "sample" : "notice");
  p.empty = () => p.told.at(-1).empty;
  p.tick = async (answer) => {
    if (answer !== undefined) p.answer = answer;
    await p.ticks[0][1]();
    await flush();
  };
  p.arrange = (on) => { for (const fn of messages) fn({ data: { type: "gc-editing", on } }); };
  return p;
}

await run({
  "it's nothing until the app says it doesn't know you, and nothing again once it does": async () => {
    const p = await open();
    assert.deepEqual([p.shows(), p.empty()], [null, true]);
    await p.tick({ show: true });
    assert.deepEqual([p.shows(), p.empty()], ["notice", false]);
    await p.tick({ show: false });
    assert.deepEqual([p.shows(), p.empty()], [null, true]);
    // Hidden as the page is written, before any script: no box for a moment as it loads.
    assert.match(html, /<main id="panel" class="cn" hidden>/);
    assert.equal((await open({ answer: { show: true } })).shows(), "notice", "asked as it loads, not a second on");
  },

  "the overlay is told each time that changes, and only then": async () => {
    const p = await open();
    for (const show of [false, true, true, true, false, false]) await p.tick({ show });
    assert.deepEqual(p.told, [true, false, true].map((empty) => ({ type: "gc-empty", widget: "character-notice", empty })));
  },

  "it asks one thing, once a second, and only while it can be seen": async () => {
    const p = await open();
    assert.deepEqual([p.ticks.length, p.ticks[0][0], p.asked], [1, 1000, [["character_notice"]]]);
    await p.tick();
    assert.equal(p.asked.length, 2);
    p.doc.hidden = true;
    await p.tick();
    await p.tick();
    assert.equal(p.asked.length, 2);
    p.doc.hidden = false;
    await p.tick({ show: true });
    assert.deepEqual([p.asked.length, p.shows()], [3, "notice"]);
    assert.equal((await open({ hidden: true })).asked.length, 0, "loaded unseen");
    // The tick waits for the answer (theme.js, onTick), so it's given its promise.
    assert.equal(typeof p.ticks[0][1]().then, "function");
  },

  "an answer that doesn't come leaves it as it is": async () => {
    const p = await open({ answer: { show: true } });
    await p.tick(new Error("busy"));
    assert.equal(p.shows(), "notice");
    await p.tick({ show: false });
    await p.tick(new Error("busy"));
    assert.equal(p.shows(), null);
  },

  "while the overlay's arranged there's a sample, marked as one; the real one stays itself": async () => {
    const p = await open();
    p.arrange(true);
    assert.deepEqual([p.shows(), p.empty()], ["sample", false]);
    await p.tick();
    assert.equal(p.shows(), "sample");
    // It comes true meanwhile, and goes again.
    await p.tick({ show: true });
    assert.equal(p.shows(), "notice");
    await p.tick({ show: false });
    assert.equal(p.shows(), "sample");
    p.arrange(false);
    assert.deepEqual([p.shows(), p.empty()], [null, true]);
    const real = await open({ answer: { show: true } });
    real.arrange(true);
    assert.equal(real.shows(), "notice");
    real.arrange(false);
    assert.equal(real.shows(), "notice", "arranging done, it's still so");
    // The mark is the death popup's.
    assert.equal(css.match(/#panel\.cn\.sample \{ (.*?) \}/)[1], read("deathpopup.css").match(/\.dp-card\.sample \{ (.*?) \}/)[1]);
  },

  "its words": async () => {
    const p = await open({ answer: { show: true } });
    const said = (c) => p.panel.querySelector(c).textContent;
    assert.equal(said(".cn-head"), "Glass Cannon doesn't know your character yet");
    assert.equal(said(".cn-advice"), "Take a Kibelisk, or go to the character screen and enter the game again.");
    const sign = p.panel.querySelector(".cn-sign");
    assert.ok(sign.classList.contains("i-warning") && sign.getAttribute("aria-hidden") === "true");
    assert.ok(read("widgets.css").includes(".w-i.i-warning {"), "the sign has its picture");
  },

  "the overlay's page of it: named, as tall as its words, dressed by the widgets' sheet": () => {
    assert.match(html, /<html lang="en" class="widget">/);
    assert.match(html, /<body data-panel="character-notice" data-fit>/);
    assert.deepEqual([...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]), ["theme.css", "panel.css", "characternotice.css", "widgets.css"]);
    assert.deepEqual([...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]), ["theme.js", "panel.js", "characternotice.js"]);
    assert.match(read("hud.js"), /"character-notice": \{ page: "characternotice\.html",.*passive: true, grows: true, quiet: true/);
    // Nothing the content policy refuses, and nothing that isn't text.
    assert.doesNotMatch(html.replace(/<!--[\s\S]*?-->/g, ""), /\sstyle=|<style|\son\w+=|<script>/);
    assert.doesNotMatch(code, /innerHTML|insertAdjacentHTML|setAttribute|\.style\b|fetch\(/);
  },

  "its box is never held to the height its frame has now: that's a pixel until it shows": () => {
    // (panel.css keeps a fitted box within its frame, for lists that scroll in it. Held so, this one
    // told the overlay a pixel more at a time, and opened over some ten frames.)
    assert.match(read("panel.css"), /\.widget\.fit #panel \{[^}]*max-height: 100vh;/);
    assert.match(css, /\.widget\.fit \[data-panel="character-notice"\] #panel \{ max-height: none; \}/);
  },

  "nothing in it moves, its sizes follow the overlay's font size, and its colours are the sheet's": () => {
    assert.doesNotMatch(css, /animation|transition|@keyframes/);
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(/i);
    // No size in pixels of its own; words that wrap, however long and however narrow it is.
    assert.doesNotMatch(css, /\d(?:px|rem)\b/);
    assert.match(css, /\.cn-words \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/);
    assert.doesNotMatch(css, /nowrap|ellipsis|overflow: hidden/);
    // The advice is the quieter.
    assert.match(css, /\.cn-head \{ color: var\(--t0\);/);
    assert.match(css, /\.cn-advice \{[^}]*color: var\(--t2\);/);
  },
});
