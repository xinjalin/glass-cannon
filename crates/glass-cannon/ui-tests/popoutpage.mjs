// For the tests of pages in windows of their own (popout.test.mjs, shell.test.mjs): ui/popout.html
// with its own scripts, run beside the launcher and with the same stand-in for the app
// (shellpage.mjs), as the window the app has made for one of its pages.
//
//   const p = await launcher({ up: true });
//   …popped out in it…
//   const w = await popout(p, "pop-history");
//
// The scene's file is the real one, for its colours; an engine made of it fails the test.

import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read } from "./shellpage.mjs";

// (`asking(cmd, w)`: before the app has each question.)
export async function popout(p, label, { asking = () => {} } = {}) {
  const doc = {
    on: {}, activeElement: null, focused: true, title: "",
    hasFocus: () => doc.focused,
    getElementById: (id) => root.all().find((n) => n.id === id) || null,
    createElement: (tag) => new Node(tag, doc),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (type, fn) => (doc.on[type] ||= []).push(fn),
  };
  const root = parse(read("popout.html"), doc);
  doc.documentElement = root;
  doc.body = doc.activeElement = new Node("body", doc);
  doc.head = new Node("head", doc);
  const w = { label, doc, root, $: doc.getElementById, calls: [], window: [], session: {}, waits: new Map(), windowOn: {} };
  let ids = 0;
  const asks = p.asks(label, w.calls);
  const ran = (name) => (...args) => (w.window.push([name, ...args]), Promise.resolve());
  const context = {
    console: { ...console, error: (...what) => (w.wrong ||= []).push(what.map(String).join(" ")) },
    document: doc,
    setTimeout: (fn, ms) => (w.waits.set(++ids, { fn, ms }), ids),
    clearTimeout: (id) => w.waits.delete(id),
    setInterval: () => assert.fail("a window of a page's own has no clock"),
    requestAnimationFrame: () => assert.fail("nothing is drawn by itself"),
    localStorage: { getItem: (k) => p.stored[k] ?? null, setItem: (k, v) => (p.stored[k] = String(v)) },
    sessionStorage: { getItem: (k) => w.session[k] ?? null, setItem: (k, v) => (w.session[k] = String(v)), removeItem: (k) => delete w.session[k] },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener: (type, fn) => (w.windowOn[type] ||= []).push(fn),
    __TAURI__: {
      core: { invoke: (cmd, args) => (asking(cmd, w), asks(cmd, args)) },
      window: { getCurrentWindow: () => ({ label, minimize: ran("minimize"), toggleMaximize: ran("toggleMaximize"), startResizeDragging: ran("startResizeDragging"), setTitle: ran("setTitle"),
        // (As the app has it: refused, and asked for where the page is.)
        close: () => (w.window.push(["close"]), p.emit("popout-closing", { show: false }, label)) }) },
      event: { listen: p.listen },
    },
  };
  context.window = context;
  vm.createContext(context);
  for (const [, f] of read("popout.html").matchAll(/<script src="([^"]+)"/g)) {
    vm.runInContext(read(f), context, { filename: f });
    if (f === "scene.js") context.GCScene.create = () => assert.fail("one engine in the whole app, and it's the launcher's");
  }
  for (const fn of doc.on.DOMContentLoaded || []) fn();
  await flush();
  return Object.assign(w, {
    context,
    shell: context.GCShell,
    frame: () => root.querySelector("iframe"),
    text: (id) => doc.getElementById(id).textContent,
    asked: () => w.calls.splice(0).map(([c]) => c),
    async click(id) {
      doc.getElementById(id).fire("click");
      await flush();
    },
    // Its page joins and reports ready, as ui/inshell.js has it: what it's told, and what it
    // hears of these events. `leaving`: what it saves as it's left.
    async load(events = [], leaving = null) {
      const got = { told: [], heard: [], dressed: [] };
      const from = w.frame().contentWindow;
      const gone = [];
      from.addEventListener ||= (type, fn) => gone.push(fn);
      got.leave = () => gone.forEach((fn) => fn());
      Object.assign(got, w.shell.join(from, (on, came) => {
        if (!on && leaving) leaving(w.session);
        got.told.push([on, came]);
      }, (a) => got.dressed.push(a)));
      for (const event of events) await w.shell.listen(from, event, (e) => got.heard.push([event, e.payload]));
      w.shell.ready(from, null);
      await flush();
      return got;
    },
    async later() {
      const due = [...w.waits.values()];
      w.waits.clear();
      for (const { fn } of due) fn();
      await flush();
    },
  });
}
