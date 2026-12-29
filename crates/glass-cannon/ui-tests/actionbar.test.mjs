// An action bar's icon shape (applyStyle in ui/actionbar.js, the choice in barsettings.html,
// the rules in panel.css): node crates/glass-cannon/ui-tests/actionbar.test.mjs (exits
// non-zero on a failure).
//
// What it holds the page to: the settings offer the shapes the app keeps (actionbar.rs's
// SHAPES), in its order; each shape gives the bar its class and no other's, and an unknown
// one (which the app never sends) none, so it draws as the square; the sharp shape takes the
// rounding off the slot and off the icon in it, and what's drawn over the icon (the rims,
// the glow, the ring) follows the slot's corners.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (url) => readFileSync(url, "utf8").replace(/\r\n/g, "\n");
const js = read(new URL("actionbar.js", ui));
const html = read(new URL("barsettings.html", ui));
const css = read(new URL("panel.css", ui));
const rs = read(new URL("../src/actionbar.rs", import.meta.url));

// ---------------------------------------------------------------- the choices

const kept = rs.match(/pub const SHAPES: \[&str; \d+\] = \[([^\]]*)\];/);
assert.ok(kept, "actionbar.rs has no SHAPES");
const shapes = [...kept[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
assert.deepEqual(shapes, ["square", "sharp", "round"]);

const choice = html.match(/<span class="bs-choice gk-seg" data-key="shape"[^>]*>([\s\S]*?)<\/span>/);
assert.ok(choice, "barsettings.html has no shape choice");
const buttons = [...choice[1].matchAll(/<button type="button" role="radio" data-v="([^"]+)"(?: title="([^"]*)")?>([^<[\]]+)<\/button>/g)].map((m) => ({ v: m[1], title: m[2] || "", label: m[3] }));
assert.deepEqual(
  buttons.map((b) => b.v),
  shapes,
  "the settings offer the shapes the app keeps, in its order",
);
assert.deepEqual(
  buttons.map((b) => b.label),
  shapes.map((s) => s[0].toUpperCase() + s.slice(1)),
);
assert.match(buttons.find((b) => b.v === "square").title, /slightly rounded/);
assert.match(buttons.find((b) => b.v === "sharp").title, /sharp corners, none rounded/);
console.log("ok the settings offer square, sharp and round");

// ---------------------------------------------------------------- the bar's classes

const src = js.match(/\nfunction applyStyle\(st\) \{\n[\s\S]*?\n\}\n/);
assert.ok(src, "actionbar.js has no applyStyle");

// Just enough of a page: the panel, its classes, style and dataset.
function panel() {
  const classes = new Set();
  return {
    dataset: {},
    style: { setProperty() {}, opacity: "" },
    classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    classes,
  };
}
const style = (shape) => ({ icon_size: 40, spacing: 3, bar_width: 240, ready: "green", running: "blue", cooling: "red", opacity: 100, look: "icons", vertical: false, background: true, shape });
for (const [shape, want] of [
  ["square", []],
  ["sharp", ["sharp"]],
  ["round", ["round"]],
  ["hexagon", []],
]) {
  const p = panel();
  const applyStyle = new Function("$", "barColour", `${src[0]}; return applyStyle;`)(() => p, (c) => c);
  applyStyle(style(shape));
  const got = ["round", "sharp"].filter((c) => p.classes.has(c));
  assert.deepEqual(got, want, `a ${shape} bar's classes`);
}
// Changed from one to another, the old shape's class goes.
{
  const p = panel();
  const applyStyle = new Function("$", "barColour", `${src[0]}; return applyStyle;`)(() => p, (c) => c);
  applyStyle(style("round"));
  applyStyle(style("sharp"));
  assert.deepEqual(["round", "sharp"].filter((c) => p.classes.has(c)), ["sharp"]);
  applyStyle(style("square"));
  assert.deepEqual(["round", "sharp"].filter((c) => p.classes.has(c)), []);
}
console.log("ok each shape gives the bar its own class");

// ---------------------------------------------------------------- the rules

// Every rule for these selectors, whatever else shares it: its declarations, joined.
function rulesFor(selector) {
  const out = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sels = m[1].split(",").map((s) => s.trim());
    if (sels.includes(selector)) out.push(m[2]);
  }
  return out.join(";");
}
const radius = (selector) => {
  const all = [...rulesFor(selector).matchAll(/border-radius:\s*([^;]+)/g)].map((m) => m[1].trim());
  return all[all.length - 1];
};
assert.equal(radius(".bar.sharp .bar-slot"), "0", "a sharp slot has no rounding");
assert.equal(radius(".bar.sharp .bar-slot .icon"), "0", "nor its icon (.icon has corners of its own)");
assert.equal(radius(".bar.round .bar-slot"), "50%");
// The square keeps its slightly rounded corners.
assert.match(radius(".bar-slot"), /^calc\(var\(--icon\) \* 0\.\d+\)$/);
// What's drawn over the icon takes the slot's corners, or is clipped to them.
assert.match(rulesFor(".bar-slot"), /overflow:\s*hidden/);
for (const over of [".bar-slot::after", ".bar-slot.glow::before", ".bar-slot.full::before"]) {
  assert.equal(radius(over), "inherit", `${over} follows the slot's corners`);
}
console.log("ok a sharp bar's icons have no rounded corners, and the square keeps its own");
