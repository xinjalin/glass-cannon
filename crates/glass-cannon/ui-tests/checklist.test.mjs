// The checklist window's Odyle energy refill note (drawRefill in ui/checklist.js):
// node crates/glass-cannon/ui-tests/checklist.test.mjs (exits non-zero on a failure).

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const js = readFileSync(new URL("../ui/checklist.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const src = js.match(/\nfunction drawRefill\(\) \{\n[\s\S]*?\n\}\n/);
assert.ok(src, "checklist.js has no drawRefill");

// Just enough of a page for it: one element it appends a span to.
const energy = { kids: [], querySelector: () => null, append(k) { this.kids.push(k); } };
const el = (tag, className, text) => ({ tag, className, textContent: text });
const drawRefill = new Function("$", "el", "timeOfDay", "tickets", "character", `${src[0]}; return drawRefill;`);

const tickets = { character: "Testchanter", odyle_next_ms: 1_792_771_200_000, odyle_refill: 15 };
drawRefill(() => energy, el, () => "16:00", tickets, "Testchanter")();
const [note] = energy.kids;
// The game adds nothing to a full bar, and nothing here knows where full is: the note
// mustn't promise the refill.
assert.equal(note.textContent, " · next +15 at 16:00 if not full");
assert.match(note.title, /while it isn't full/);
console.log("ok the refill note doesn't promise energy to a full bar");
