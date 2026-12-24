// Who the meter marks as fallen (ui/app.js's fallenIn: the skulls and the end tag's count):
// node crates/glass-cannon/ui-tests/fallen.test.mjs (exits non-zero on a failure).
//
// The live fight comes without its deaths (they'd grow the answer through a long one): who
// died is beside it, in the view's own field. A saved fight has its deaths.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = read("../ui/app.js");
const src = app.match(/\nconst fallenIn = [^\n]+\n/);
assert.ok(src, "app.js has no fallenIn");
const fallenIn = (mode, lastView, enc) => new Function("mode", "lastView", `${src[0]}return fallenIn;`)(mode, lastView)(enc);

const saved = { deaths: [{ entity: 7 }, { entity: 9 }, { entity: 7 }] };
// Live: from the view, one for each death, whatever the fight itself says.
assert.deepEqual(fallenIn("live", { fallen: [3, 3, 4] }, { deaths: [] }), [3, 3, 4]);
assert.deepEqual(fallenIn("live", { fallen: [] }, saved), []);
// A saved fight's own, whatever the live one's are.
assert.deepEqual(fallenIn("fight", { fallen: [3] }, saved), [7, 9, 7]);
// A view without the field, or none yet: the fight's deaths, if it has any.
assert.deepEqual(fallenIn("live", {}, saved), [7, 9, 7]);
assert.deepEqual(fallenIn("live", null, {}), []);
console.log("ok who fell: from the view in a live fight, from its deaths in a saved one");

// Both places go by it, and by nothing else; and the app sends it under that name.
assert.ok(!/enc\.deaths/.test(app.replace(src[0], "\n")), "app.js reads a fight's deaths past fallenIn");
const view = read("../src/main.rs").match(/\nstruct View[^{]*\{\n([\s\S]*?)\n\}\n/);
assert.ok(view, "main.rs has no View");
assert.ok(/^ {4}fallen: Vec<u64>,$/m.test(view[1]), "main.rs's View has no fallen");
console.log("ok the app sends it");
