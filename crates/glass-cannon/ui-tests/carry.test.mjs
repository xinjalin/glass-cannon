// What goes along when a page moves to a window of its own and back (ui/carry.js):
// node crates/glass-cannon/ui-tests/carry.test.mjs (exits non-zero on a failure).

import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { FRAMED, read, run } from "./shellpage.mjs";

const store = (m) => ({ getItem: (k) => m[k] ?? null, setItem: (k, v) => (m[k] = String(v)), removeItem: (k) => delete m[k] });
const setSession = (value) => Object.defineProperty(globalThis, "sessionStorage", { value, configurable: true, writable: true });
const GCCarry = createRequire(import.meta.url)("../ui/carry.js");

// The keys a script keeps in its window: written out where they're used, or in a const of its
// own, or by inspect.js's chosen() and choose() (`helped`: they're these there).
function keysOf(code, helped) {
  const named = Object.fromEntries([...code.matchAll(/const ([A-Z_]+) = "([^"]+)";/g)].map((m) => [m[1], m[2]]));
  const used = [...code.matchAll(/sessionStorage\.\w+\(([^,)]+)/g), ...(helped ? code.matchAll(/\b(?:chosen|choose)\(("[^"]+")/g) : [])].map((m) => m[1].trim());
  return used.filter((k) => k !== "key").map((k) => {
    const key = k.startsWith('"') ? k.slice(1, -1) : named[k];
    assert.ok(key, `what is ${k}?`);
    return key;
  });
}

await run({
  "every place a page keeps in its window goes along, by that page's list and no other"() {
    assert.deepEqual(Object.keys(GCCarry.KEYS), FRAMED);
    const all = Object.values(GCCarry.KEYS).flat();
    assert.equal(new Set(all).size, all.length, "none twice");
    let found = 0;
    for (const page of FRAMED) {
      // (Its own scripts, and what those of the other pages share: that has none.)
      const files = [...read(`${page}.html`).matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
      const code = files.map(read);
      const helped = code.some((c) => c.includes("\nfunction chosen(key) {"));
      const used = new Set(code.flatMap((c) => keysOf(c, helped)));
      found += used.size;
      assert.deepEqual([...used].sort(), [...GCCarry.KEYS[page]].sort(), page);
    }
    assert.ok(found > 20, `only ${found} found`);
  },

  "they're within what the app takes along: sixteen, and 64 characters each"() {
    for (const keys of Object.values(GCCarry.KEYS)) assert.ok(keys.length <= 16 && keys.every((k) => k.length <= 64));
  },

  "taken: those that are there, an empty one too, and nobody else's"() {
    setSession(store({ "history-tab": "raids", "history-compared": "", "market-kept": "{}", other: "x" }));
    assert.deepEqual(GCCarry.take("history"), { "history-tab": "raids", "history-compared": "" });
    assert.deepEqual([GCCarry.take("settings"), GCCarry.take("home")], [{}, {}]);
  },

  "put: the page's others go, so that it doesn't find an older place of its own"() {
    const m = { "history-tab": "raids", "history-picked": "{}", "market-kept": "{}" };
    setSession(store(m));
    GCCarry.put("history", { "history-tab": "pvp", "market-kept": "not its own", "history-compared": 5 });
    assert.deepEqual(m, { "history-tab": "pvp", "market-kept": "{}" });
    // With nothing given everything stays.
    for (const none of [{}, null, undefined]) GCCarry.put("history", none);
    assert.deepEqual(m, { "history-tab": "pvp", "market-kept": "{}" });
  },

  "with no storage to be had it takes nothing and breaks nothing"() {
    const no = () => { throw new Error("not here"); };
    setSession({ getItem: no, setItem: no, removeItem: no });
    assert.deepEqual(GCCarry.take("history"), {});
    GCCarry.put("history", { "history-tab": "pvp" });
  },
});
