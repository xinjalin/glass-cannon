// The inspect, collection and checklist pages as pages of the launcher (ui/inshell.js): what
// they do as they're shown and left, and what Esc takes back before it leaves the page. (The
// arcana page's are in arcanapage.test.mjs.) The parts of the scripts that do it, run as they
// are with just enough of a page around them:
// node crates/glass-cannon/ui-tests/characterpages.test.mjs (exits non-zero on a failure).

import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const read = (f) => readFileSync(new URL(`../ui/${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
// From `from` to the end of the first `to` after it, or to the end of the file.
function cut(file, from, to) {
  const text = read(file);
  const a = text.indexOf(from);
  assert.ok(a >= 0, `${file} has ${JSON.stringify(from)}`);
  return to === undefined ? text.slice(a) : text.slice(a, text.indexOf(to, a) + to.length);
}
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};
// The browser's sessionStorage, over a Map.
const session = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) });

class Target {
  on = {};
  value = "";
  addEventListener(type, fn) {
    (this.on[type] ||= []).push(fn);
  }
  removeEventListener(type, fn) {
    this.on[type] = (this.on[type] || []).filter((f) => f !== fn);
  }
  fire(type, e = {}) {
    for (const fn of [...(this.on[type] || [])]) fn(e);
  }
}

// A page around `code`. What it asks is kept in `calls`; `answers` says what comes back.
function around(code, { hidden = false, answers = {}, more = {} } = {}) {
  const doc = Object.assign(new Target(), { hidden });
  const win = new Target();
  const nodes = {};
  const events = {};
  const calls = [];
  const intervals = [];
  const ctx = vm.createContext({
    console, JSON, Promise, Array, String, Number,
    document: doc,
    window: win,
    $: (id) => (nodes[id] ||= Object.assign(new Target(), { id })),
    invoke: async (cmd, args) => {
      calls.push(args === undefined ? cmd : `${cmd} ${JSON.stringify(args)}`);
      const a = answers[cmd];
      return typeof a === "function" ? a(args) : a;
    },
    tauri: { event: { listen: (name, fn) => (events[name] ||= []).push(fn) } },
    setInterval: (fn) => intervals.push(fn),
    sessionStorage: session(new Map()),
    requestAnimationFrame: () => 0,
    ...more,
  });
  vm.runInContext(code, ctx);
  return {
    ctx, doc, win, calls,
    $: ctx.$,
    run: (c) => vm.runInContext(c, ctx),
    async emit(name, payload = true) {
      for (const fn of events[name] || []) fn({ payload });
      await settle();
    },
    async poll() {
      for (const fn of intervals) fn();
      await settle();
    },
    async turn(shown) {
      doc.hidden = !shown;
      doc.fire("visibilitychange");
      await settle();
    },
    // Esc on `target`: whether it was let through to panel.js, which leaves the page.
    esc(target, ...where) {
      let through = true;
      const e = { key: "Escape", target, preventDefault() {}, stopPropagation: () => (through = false) };
      for (const w of where) if (through) w.fire("keydown", e);
      return through;
    },
  };
}

const failed = [];
async function check(name, fn) {
  try {
    await fn();
    console.log(`ok ${name}`);
  } catch (e) {
    failed.push(name);
    console.error(`FAILED: ${name}\n  ${e.message.split("\n").slice(0, 6).join("\n  ")}`);
  }
}

// ---------------------------------------------------------------- the files

await check("the adapter is the first script of each page, and nothing is written in the page", () => {
  for (const page of ["inspect", "arcana", "collection", "checklist"]) {
    const html = read(`${page}.html`);
    const scripts = [...html.matchAll(/<script\b([^>]*)>([^<]*)<\/script>/g)];
    assert.match(scripts[0][1], /src="inshell\.js"/, page);
    assert.ok(scripts.every((s) => /src="/.test(s[1]) && !s[2]), page);
    assert.ok(html.indexOf('src="inshell.js"') < html.indexOf("</head>"), page);
    assert.ok(!/\sstyle="|<style/.test(html), page);
  }
});

await check("what the pages look like in the launcher counts only there", () => {
  for (const file of ["collection.css", "checklist.css"]) {
    const rules = read(file).replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+(?=\{)/g).map((r) => r.trim());
    // (What a rule stands in, how wide its panel is and the like, is no rule of its own.)
    const outside = rules.filter((r) => !r.startsWith("html.in-shell") && !/^@(container|supports) /.test(r));
    assert.deepEqual(outside, []);
  }
});

// ---------------------------------------------------------------- inspect

const setupOf = (more = {}) => ({ enabled: true, search: true, party: [], favourites: [], target: null, ...more });
function inspect(o = {}) {
  const code = [
    "let setup = null, character = null, asked = 0, lastLook = null, findOpen = false, busy = false, tab = 'sheet', other = null; const did = [];",
    "const drawSearch = () => did.push('search'); const finderClose = () => { findOpen = false; }; const finderBack = finderClose;",
    // (Someone new opens on their sheet, unless the tab is to stay: as the page's own.)
    "const look = (name, server, fresh, keep) => { setup.favourites.length; if (!keep) tab = 'sheet'; character = lastLook = { name, server }; did.push(`look ${name}`); };",
    cut("compare.js", "\nconst cmpSame", ";\n"),
    cut("inspect.js", "\nasync function load(first) {", "\n}\n"),
    cut("inspect.js", "\nfunction seen() {", "\n}\n"),
    cut("inspect.js", "\nconst PIECES_AT_ONCE", ";\n"),
    cut("inspect.js", "\nasync function readPieces(", "\n}\n"),
    cut("inspect.js", "\nlet setupCame;", "\n});\n"),
    cut("inspect.js", "\nlet stale = false;", 'tauri.event.listen("search-changed", settingChanged);\n'),
    cut("inspect.js", "\nconst plain = (s)"),
  ].join("\n");
  return around(code, { answers: { inspect_setup: setupOf(), inspect_piece: ({ slot }) => ({ slot }) }, ...o });
}
const did = (p) => p.run("did.splice(0).join()");

await check("inspect: a look's pieces wait while the page is left, and go on when it's shown", async () => {
  const p = inspect();
  await settle();
  p.calls.length = 0;
  p.run("const got = []; readPieces({ key: 'k', server: 1, gear: [1, 2, 3, 4, 5, 6, 7, 8].map((slot) => ({ slot })) }, () => true, (piece) => { got.push(piece.slot); if (got.length === 3) document.hidden = true; })");
  await settle();
  const asked = p.calls.length;
  assert.ok(asked < 8, `${asked} asked`);
  await settle();
  assert.equal(p.calls.length, asked, "nothing while it's away");
  await p.turn(true);
  assert.equal(p.calls.filter((c) => c.startsWith("inspect_piece")).length, 8, "each once");
  assert.equal(p.run("got.length"), 8);
});

await check("inspect: opened on someone while it isn't shown, they're looked up once it is", async () => {
  const p = inspect({ hidden: true, answers: { inspect_setup: setupOf({ target: { name: "Testchanter", server: 1 } }) } });
  await settle();
  assert.ok(!did(p).includes("look"));
  await p.turn(true);
  assert.equal(did(p).match(/look Testchanter/g).length, 1);
});

await check("inspect: told of someone before its setup has come, it looks them up once it has, and nobody else", async () => {
  let come;
  const setup = new Promise((ok) => (come = ok));
  const p = inspect({ answers: { inspect_setup: () => setup } });
  await p.emit("inspect-select", { name: "Testcleric", server: 1, hint: null });
  assert.equal(did(p), "");
  come(setupOf());
  await settle();
  assert.equal(did(p), "search,look Testcleric");
});

await check("inspect: a look tells the app who the page is on; one to compare with doesn't", () => {
  assert.match(read("inspect.js"), /invoke\("inspect_lookup", \{[^}]*shown: true \}/);
  assert.doesNotMatch(read("compare.js").match(/invoke\("inspect_lookup", \{[^}]*\}/)[0], /shown/);
});

await check("inspect: made again on the same character, it's on their tab and has who they were beside; not when it's opened on someone else", async () => {
  const kept = session(new Map());
  const more = { sessionStorage: kept };
  const on = (name, server) => ({ inspect_setup: setupOf({ target: { name, server } }) });
  const p = inspect({ answers: on("Testchanter", 1), more });
  await settle();
  p.run("look('testranger', 2); tab = 'compare'; other = { name: 'Testcleric', server: 1 };");
  await p.turn(false);
  const again = inspect({ answers: on("Testranger", 2), more });
  await settle();
  assert.equal(did(again), "search,look Testranger");
  assert.equal(again.run("JSON.stringify([tab, lastLook.server, otherKept])"), '["compare",2,{"name":"Testcleric","server":1}]');
  // (Left before that tab was looked at, who they were beside is still kept.)
  await again.turn(false);
  assert.ok(kept.getItem("inspect-kept").includes("Testcleric"));
  const elsewhere = inspect({ answers: on("Testchanter", 1), more });
  await settle();
  assert.equal(did(elsewhere), "search,look Testchanter");
  assert.equal(elsewhere.run("tab"), "sheet");
  const linked = inspect({ answers: { inspect_setup: setupOf() }, more });
  await linked.emit("inspect-select", { name: "Testsorcerer", server: 1 });
  assert.equal(did(linked), "search,look Testsorcerer");
});

await check("inspect: shown again it reads your group, and draws it only when it changed", async () => {
  let party = [];
  const p = inspect({ answers: { inspect_setup: () => setupOf({ party }) } });
  await settle();
  did(p);
  await p.turn(false);
  p.calls.length = 0;
  await p.emit("inspect-changed");
  await p.emit("search-changed");
  assert.deepEqual(p.calls, [], "told of a setting while it's away, it asks nothing");
  await p.turn(true);
  assert.deepEqual(p.calls, ["inspect_setup"]);
  assert.equal(did(p), "search", "a setting changed: drawn");
  await p.turn(false);
  await p.turn(true);
  assert.equal(did(p), "");
  party = [{ name: "Testcleric", server: 1 }];
  p.win.fire("focus");
  await settle();
  assert.equal(did(p), "search");
});

await check("inspect: Esc takes back a name, then the list, then leaves", async () => {
  const p = inspect();
  await settle();
  const name = { type: "search", id: "name", value: "Someo" };
  p.run("lastLook = { name: 'Testchanter' }; findOpen = true;");
  assert.equal(p.esc(name, p.doc), false);
  assert.equal(p.run("findOpen"), true, "the name only");
  name.value = "";
  assert.equal(p.esc(name, p.doc), false);
  assert.equal(p.run("findOpen"), false);
  assert.equal(p.esc(name, p.doc), true);
  // The name of who's shown isn't one being typed.
  name.value = "Testchanter";
  assert.equal(p.esc(name, p.doc), true);
});

// ---------------------------------------------------------------- collection, checklist

await check("collection: made again, what was searched for is still there", async () => {
  const more = { sessionStorage: session(new Map()) };
  const make = () => around(`${cut("collection.js", "\n// What's searched for", "\n}\n")}let drawn = 0; const draw = () => drawn++;${cut("collection.js", '\n$("search").addEventListener("input"', "\n});\n")}`, { more });
  const p = make();
  p.$("search").value = "Ward ";
  p.$("search").fire("input");
  const again = make();
  assert.equal(again.$("search").value, "Ward ");
  assert.equal(again.run("query"), "ward");
});

for (const [page, from] of [["collection", "\n// Esc empties the search first"], ["checklist", "\nload();\nsetInterval("]]) {
  await check(`${page}: asks as it's shown and while it is, and nothing while it's left`, async () => {
    const p = around(`let n = 0; const load = () => n++; const POLL_MS = 1;\n${cut(`${page}.js`, from)}`);
    assert.equal(p.run("n"), 1);
    await p.poll();
    assert.equal(p.run("n"), 2);
    await p.turn(false);
    await p.poll();
    assert.equal(p.run("n"), 2);
    await p.turn(true);
    assert.equal(p.run("n"), 3);
  });
}

await check("collection: Esc empties the search first, then leaves", () => {
  const p = around(`const load = () => {}; const POLL_MS = 1;\n${cut("collection.js", "\n// Esc empties the search first")}`);
  const box = p.$("search");
  box.value = "dragon";
  assert.equal(p.esc(box, box, p.doc), false);
  box.value = "";
  assert.equal(p.esc(box, box, p.doc), true);
});

await check("checklist: a ticket's name: Enter keeps it, Esc and a click elsewhere drop it", async () => {
  const make = () => {
    const p = around(`let naming = 7; let drawn = 0; const drawTickets = () => drawn++; const loadTickets = () => {};\n${cut("checklist.js", "\nfunction nameBox(t) {", "\n}\n")}`, { more: { el: () => Object.assign(new Target(), { setAttribute() {} }) } });
    p.ctx.box = p.run("nameBox({ id: 7, known: 'yours', name: 'Old name' })");
    return p;
  };
  const kept = make();
  assert.equal(kept.ctx.box.value, "Old name");
  kept.ctx.box.value = "New name";
  kept.ctx.box.fire("keydown", { key: "Enter" });
  await settle();
  assert.deepEqual(kept.calls, ['rename_ticket {"id":7,"name":"New name"}']);
  assert.equal(kept.run("naming"), null);
  const dropped = make();
  assert.equal(dropped.esc(dropped.ctx.box, dropped.ctx.box), false, "it doesn't leave the page");
  assert.equal(dropped.run("naming"), null);
  const left = make();
  left.ctx.box.fire("blur");
  await settle();
  assert.equal(left.run("naming"), null);
  assert.deepEqual([...dropped.calls, ...left.calls], []);
});

if (failed.length) {
  console.error(`${failed.length} failed`);
  process.exit(1);
}
console.log("character pages: ok");
