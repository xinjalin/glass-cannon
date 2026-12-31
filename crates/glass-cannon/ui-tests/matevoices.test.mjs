// The companion's voices (ui/matevoices.js) and their files (ui/sounds/shugo/):
// node crates/glass-cannon/ui-tests/matevoices.test.mjs (exits non-zero on a failure).

import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { read, run } from "./shellpage.mjs";

const context = vm.createContext({});
vm.runInContext(`${read("matevoices.js")}\nglobalThis.voices = MATE_VOICES;`, context);
const named = Object.values(context.voices).flatMap((who) => Object.values(who).flat()).map((v) => v.file);
const there = readdirSync(new URL("../ui/sounds/shugo/", import.meta.url)).map((f) => `sounds/shugo/${f}`);

await run({
  "every file the table names is there"() {
    assert.ok(named.length > 0);
    for (const f of named) assert.ok(there.includes(f), f);
  },

  "each is an Ogg file"() {
    for (const f of named) assert.equal(readFileSync(new URL(`../ui/${f}`, import.meta.url)).toString("latin1", 0, 4), "OggS", f);
  },

  "no file is there that the table doesn't name (they're built into the program)"() {
    assert.deepEqual(there.filter((f) => !named.includes(f)), []);
  },
});
