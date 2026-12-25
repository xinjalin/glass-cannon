// What a widget's frame listens to stops with its page (ui/hud.js's listenFor): node
// crates/glass-cannon/ui-tests/frames.test.mjs (exits non-zero on a failure).
//
// The frames listen through the overlay's page, which hands their listeners to the app; left
// there, each kept its whole page in memory after the widget was turned off or loaded again.
// Each frame here is a realm of its own (node's vm), as a frame's page is. That a browser
// says pagehide when a frame is taken away or its src set again, and that its page is then
// freed, can't be seen here: it was measured in Chromium.

import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const hud = readFileSync(new URL("../ui/hud.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const src = hud.match(/\nconst listenToApp = [\s\S]*?\ntauri\.event = [^\n]*\n/);
assert.ok(src, "hud.js has no listenFor");

// A frame: a realm of its own, and what's called as its page goes.
function frame() {
  const realm = vm.createContext({});
  const going = [];
  return {
    Function: vm.runInContext("Function", realm),
    addEventListener: (type, fn) => type === "pagehide" && going.push(fn),
    // A listener written in the frame's own page.
    listener: vm.runInContext("(heard) => (e) => { heard.push(e.payload); }", realm),
    leave: () => going.splice(0).forEach((fn) => fn()),
  };
}

// The app: who it calls, by event, and (as Tauri does) a promise of the way to stop.
function overlay(frames, { confirm = Promise.resolve() } = {}) {
  const list = [];
  const app = Object.freeze({
    listen: (name, fn) => {
      const entry = { name, fn };
      list.push(entry);
      return confirm.then(() => async () => {
        const i = list.indexOf(entry);
        assert.ok(i >= 0, "stopped once");
        list.splice(i, 1);
      });
    },
    emit: "the rest of it",
  });
  const tauri = { event: app };
  const window = Object.assign([...frames], { length: frames.length });
  new Function("tauri", "window", src[0])(tauri, window);
  return { tauri, list, emit: (name, payload) => [...list].filter((l) => l.name === name).forEach((l) => l.fn({ payload })) };
}
const settle = () => new Promise((ok) => setImmediate(ok));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}

await test("a frame's listeners go with its page; the others' and the overlay's stay", async () => {
  const [a, b] = [frame(), frame()];
  const o = overlay([a, b]);
  const heard = { a: [], b: [], hud: [] };
  o.tauri.event.listen("appearance", a.listener(heard.a));
  o.tauri.event.listen("combat-text", a.listener(heard.a));
  o.tauri.event.listen("appearance", b.listener(heard.b));
  o.tauri.event.listen("appearance", (e) => heard.hud.push(e.payload));
  await settle();
  o.emit("appearance", 1);
  assert.deepEqual(heard, { a: [1], b: [1], hud: [1] });
  a.leave();
  await settle();
  assert.equal(o.list.length, 2);
  o.emit("appearance", 2);
  o.emit("combat-text", 2);
  assert.deepEqual(heard, { a: [1], b: [1, 2], hud: [1, 2] });
});

await test("one the app hasn't confirmed yet is let go at once, and stopped when it is", async () => {
  let confirmed;
  const a = frame();
  const o = overlay([a], { confirm: new Promise((ok) => (confirmed = ok)) });
  const heard = [];
  o.tauri.event.listen("appearance", a.listener(heard));
  a.leave();
  o.emit("appearance", 1);
  assert.deepEqual(heard, []);
  confirmed();
  await settle();
  assert.equal(o.list.length, 0);
});

await test("a frame can still stop listening itself, once", async () => {
  const a = frame();
  const o = overlay([a]);
  const stop = await o.tauri.event.listen("appearance", a.listener([]));
  await stop();
  assert.equal(o.list.length, 0);
  // (Not stopped again as its page goes.)
  a.leave();
  await settle();
});

await test("a frame that can't be looked into is passed over, and the rest of the app's events stay", async () => {
  const shut = {};
  Object.defineProperty(shut, "Function", {
    get() {
      throw new Error("not yours");
    },
  });
  const a = frame();
  const o = overlay([shut, a]);
  o.tauri.event.listen("appearance", a.listener([]));
  assert.equal(o.tauri.event.emit, "the rest of it");
  a.leave();
  await settle();
  assert.equal(o.list.length, 0);
});

console.log(`${passed} passed`);
