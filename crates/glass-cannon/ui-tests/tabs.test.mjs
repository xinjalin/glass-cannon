// The analysis window's digit keys open its tabs in the tab bar's order:
// node crates/glass-cannon/ui-tests/tabs.test.mjs (exits non-zero on a failure).

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const html = readFileSync(new URL("analysis.html", ui), "utf8");
const js = readFileSync(new URL("analysis.js", ui), "utf8");

const nav = html.match(/<nav id="tabs"[^>]*>([\s\S]*?)<\/nav>/);
assert.ok(nav, "analysis.html has no #tabs bar");
const bar = [...nav[1].matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]);

const list = js.match(/const DIGIT_TABS = (\[[^\]]*\]);/);
assert.ok(list, "analysis.js has no DIGIT_TABS");
const keys = JSON.parse(list[1]);

// Key n opens the bar's n-th tab, for every key there is.
assert.deepEqual(keys, bar.slice(0, keys.length));
assert.ok(keys.includes("crits"), "[crits] has a key");
// The handler takes every key the list has, and no more.
assert.ok(js.includes(`n >= 1 && n <= ${keys.length} && !e.ctrlKey && !e.altKey`), "the keydown range matches DIGIT_TABS");
console.log("ok digit keys follow the tab bar");
