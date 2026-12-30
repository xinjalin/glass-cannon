// The Widgets page's list (ui/widgetspage.js) is the overlay's own (ui/hud.js's arrange
// menu): node crates/glass-cannon/ui-tests/widgetspage.test.mjs (exits non-zero on a failure).
// The same widgets in the same groups and order, each opening the same settings page as its
// ⚙ there; every one the app knows (src/widgets.rs); and every page there, with the launcher's
// adapter in it before any other script.

import { existsSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";

const dir = (env, or) => (process.env[env] ? new URL(`file:///${process.env[env].replace(/\\/g, "/")}/`) : new URL(or, import.meta.url));
const ui = dir("UI", "../ui/");
const src = dir("SRC", "../src/");
const read = (at, name) => readFileSync(new URL(name, at), "utf8").replace(/\r\n/g, "\n");
const page = read(ui, "widgetspage.js");
const hud = read(ui, "hud.js");
const list = new Function(`${page.match(/^const WIDGET_LIST = \[[\s\S]*?^\];$/m)[0]}\nreturn WIDGET_LIST;`)();
const { MENU_GROUPS, SHORT_LABELS, LABELS, settingsOf } = new Function(
  `${["SIDE_WIDGETS", "WIDGET_SETTINGS", "SHORT_LABELS"].map((n) => hud.match(new RegExp(`^const ${n} = \\{[\\s\\S]*?^\\};$`, "m"))[0]).join("\n")}
${["LABELS", "MENU_GROUPS"].map((n) => hud.match(new RegExp(`^const ${n} = \\[[\\s\\S]*?^\\];$`, "m"))[0]).join("\n")}
${hud.match(/^const settingsOf = .*$/m)[0]}
return { MENU_GROUPS, SHORT_LABELS, LABELS, settingsOf };`,
)();

let failed = 0;
function check(what, fn) {
  try {
    fn();
    console.log(`ok   ${what}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${what}\n     ${e.message}`);
  }
}
const ids = list.flatMap(([, l]) => l.map((w) => w[0]));

check("the arrange menu's groups, in its order", () => {
  assert.deepEqual(list.map(([name, l]) => [name.toLowerCase(), l.map((w) => w[0])]), MENU_GROUPS.map((g) => [g.name, g.widgets]));
});
check("each by its name there", () => {
  const labels = new Map(LABELS);
  for (const [, l] of list) for (const [id, name] of l) assert.equal(name.toLowerCase().replace(/^frames$/, "frames"), SHORT_LABELS[id] || labels.get(id), id);
});
check("each opens the settings its ⚙ does, or none where there's none", () => {
  for (const [, l] of list) for (const [id, , , to] of l) assert.equal(to, settingsOf(id), id);
});
check("every widget the app knows, once", () => {
  const known = [...read(src, "widgets.rs").match(/WIDGETS: \[&str; \d+\] = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...ids].sort(), [...known].sort());
  assert.equal(new Set(ids).size, ids.length);
});
check("each has a line about it, short enough for the list", () => {
  for (const [, l] of list) for (const [id, , what] of l) assert.ok(what && what.length <= 72, `${id}: ${what.length}`);
});
check("the pages are there, and take the launcher's adapter first", () => {
  const pages = new Set(list.flatMap(([, l]) => l.map((w) => w[3])).filter(Boolean).map((p) => p.split("?")[0]));
  assert.equal(pages.size, 10);
  for (const p of pages) {
    assert.ok(existsSync(new URL(p, ui)), p);
    assert.equal((read(ui, p).match(/<script src="([^"]+)"/) || [])[1], "inshell.js", `${p}: its first script`);
  }
});

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
