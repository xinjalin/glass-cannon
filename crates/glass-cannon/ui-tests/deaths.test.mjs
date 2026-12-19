// The [deaths] tab's killing blow (killingBlow in ui/analysis.js), as the page gets a death
// from the app: node crates/glass-cannon/ui-tests/deaths.test.mjs (exits non-zero on a
// failure). Made-up deaths only.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const js = readFileSync(new URL("../ui/analysis.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const src = js.match(/\nfunction killingBlow\(d\) \{\n[\s\S]*?\n\}\n/);
assert.ok(src, "analysis.js has no killingBlow");
const killingBlow = new Function(`${src[0]}; return killingBlow;`)();

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${name}`);
}

const hit = (before_s, amount, skill = 1604410) => ({ before_s, skill, amount });

test("a fight saved by v0.58.0 has its blow worked out from the hits", () => {
  // What the app sends for it: the field it never saved comes back as null, and the
  // flag as false.
  const d = { skill: 1604410, hp_before: 5000, blow: null, blow_hits: 0, blow_checked: false, hits: [hit(1.2, 3000), hit(0, 7000)] };
  assert.deepEqual(killingBlow(d), { amount: 7000, hits: 1 });
  // A move's hits that landed together are one blow.
  const many = { ...d, hits: [hit(1.2, 3000), hit(0, 2000), hit(0, 4000)] };
  assert.deepEqual(killingBlow(many), { amount: 6000, hits: 2 });
});

test("a fight saved now says what the blow was, or that there was none", () => {
  const d = { skill: 1604410, hp_before: 5000, blow: 9000, blow_hits: 2, blow_checked: true, hits: [hit(0, 7000)] };
  assert.deepEqual(killingBlow(d), { amount: 9000, hits: 2 });
  // None (a scripted kill): not worked out again from the hits.
  assert.equal(killingBlow({ ...d, skill: 0, blow: null, blow_hits: 0 }), null);
  assert.equal(killingBlow({ ...d, blow: null, blow_hits: 0 }), null);
});

console.log(`${passed} passed`);
