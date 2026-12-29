// The notice of a newer release on the launcher's strip (ui/shell.html, shell.js) and its switch
// in the settings, run around the stand-in for the app
// (shellpage.mjs): node crates/glass-cannon/ui-tests/updatenotice.test.mjs (exits non-zero on
// a failure).
//
// What it holds the page to: hidden with nothing known; the app is asked once, as the window
// first shows, and says the rest of itself; the page never goes online for it; a click has the
// app open the release's page and does nothing else.

import assert from "node:assert/strict";
import { launcher, read, run } from "./shellpage.mjs";

const NEWER = { version: "0.69.0", url: "https://github.com/xinjalin/glass-cannon/releases/tag/v0.69.0" };
const shown = (p) => (p.$("update").hidden ? null : p.$("update").textContent);
const settings = read("settings.js");
const html = read("settings.html");
const row = html.match(/<button id="update-lookups"[\s\S]*?<\/button>/)[0];

await run({
  async "with nothing newer known it's hidden, and stays so"() {
    const p = await launcher({ up: true });
    assert.equal(shown(p), null);
    await p.wait(60_000);
    await p.go("history");
    await p.emit("update-release", null);
    assert.equal(shown(p), null);
    // Hidden in the markup too, before any script has run. (Hidden, the Tab key passes it by.)
    assert.match(read("shell.html"), /<button id="update"[^>]* hidden>/);
    assert.match(read("shell.css"), /\[hidden\] \{ display: none !important; \}/);
  },

  async "the app is asked once, as the window first shows, and nothing as the page loads"() {
    const p = await launcher({ release: NEWER });
    await p.wait(60_000);
    assert.deepEqual(p.calls.map(([c]) => c).filter((c) => c !== "page_ready"), ["shell_state"]);
    assert.equal(shown(p), null);
    await p.tell({ up: true });
    assert.equal(shown(p), "v0.69.0 available");
    await p.tell({ up: false });
    await p.tell({ up: true });
    await p.wait(60_000);
    assert.deepEqual(p.sent("update_release"), [undefined]);
    assert.ok(!/\bfetch\(|XMLHttpRequest|api\.github/.test(read("shell.js")));
  },

  async "what the app says of itself is drawn each time, and null takes it away"() {
    const p = await launcher({ up: true });
    await p.emit("update-release", NEWER);
    assert.equal(shown(p), "v0.69.0 available");
    await p.emit("update-release", { ...NEWER, version: "0.70.0" });
    assert.equal(shown(p), "v0.70.0 available");
    // Gone while it has the keys, it doesn't take them along.
    p.$("update").focus();
    await p.emit("update-release", null);
    // (By its name: a whole element that isn't the one takes minutes to print.)
    const { tag, id, dataset } = p.doc.activeElement;
    assert.deepEqual([shown(p), tag, id || dataset.page], [null, "button", "home"]);
    // Said while the window is put away, it's there as it shows, and the app's first answer
    // doesn't undo it.
    const q = await launcher();
    await q.emit("update-release", NEWER);
    await q.tell({ up: true });
    assert.equal(shown(q), "v0.69.0 available");
  },

  async "an app that can't say leaves it hidden, and nothing goes wrong"() {
    const p = await launcher({ up: true, refuse: { update_release: "no" } });
    assert.equal(shown(p), null);
    assert.ok(p.sent("page_ready").every((a) => a.problem === null));
  },

  async "a click has the app open the page, and does nothing else"() {
    const p = await launcher({ up: true, release: NEWER });
    p.calls.length = 0;
    await p.click("update");
    assert.deepEqual([p.calls, p.window, p.app.page, shown(p)], [[["open_update_page"]], [], "home", "v0.69.0 available"]);
    // Clicked twice quickly, the window isn't filled as by a double click on the strip.
    p.$("strip").fire("mousedown", { button: 0, detail: 2, target: p.$("update").children[0] });
    assert.deepEqual(p.window, []);
    // Refused (taken back meanwhile), nothing goes wrong.
    const q = await launcher({ up: true, release: NEWER, refuse: { open_update_page: "no newer release is known of" } });
    await q.click("update");
    assert.equal(shown(q), "v0.69.0 available");
  },

  async "it's a button of its own, left of the pin, and no part of what the window is dragged by"() {
    const p = await launcher({ up: true, release: NEWER });
    const b = p.$("update");
    const strip = p.$("strip").children;
    assert.deepEqual([b.tag, b.getAttribute("type"), b.title], ["button", "button", "A newer release is on GitHub: opens its page in your browser"]);
    assert.deepEqual([strip.indexOf(b) + 1, strip.at(-1).children[0].id], [strip.length - 1, "pin"]);
    // (Tauri drags by a button only if it says so itself.)
    assert.equal(b.getAttribute("data-tauri-drag-region"), null);
  },

  async "one the app says of itself is only drawn: nobody is asked, and a click opens it too"() {
    const p = await launcher({ up: true });
    p.calls.length = 0;
    await p.emit("update-release", NEWER);
    assert.deepEqual([shown(p), p.calls], ["v0.69.0 available", []]);
    await p.click("update");
    assert.deepEqual(p.calls, [["open_update_page"]]);
    assert.equal(shown(p), "v0.69.0 available", "a click doesn't take it away");
    // Taken back and said again: the newest word stands each time.
    await p.emit("update-release", null);
    assert.equal(shown(p), null);
    await p.emit("update-release", { ...NEWER, version: "0.70.0" });
    assert.equal(shown(p), "v0.70.0 available");
    assert.deepEqual(p.calls, [["open_update_page"]]);
  },

  async "its switch in general saves, and is drawn as the app has it"() {
    const at = settings.indexOf('$("update-lookups").addEventListener(');
    const click = settings.slice(at, settings.indexOf("\n});", at) + 4);
    const toggle = settings.match(/function setToggle\([\s\S]*?\n\}/)[0];
    const draw = settings.match(/setToggle\("update-lookups".*/)[0];
    const did = [];
    const word = {};
    const button = { attrs: {}, setAttribute: (k, v) => (button.attrs[k] = v), querySelector: () => word, addEventListener: (_, fn) => (button.click = fn) };
    const app = { update_lookups: true };
    const page = new Function("$", "invoke", "app", "did", `let state = app; ${toggle}\nfunction refresh() { ${draw} did.push("read"); }\n${click}\nrefresh();`);
    page((id) => (assert.equal(id, "update-lookups"), button), async (cmd, args) => (did.push([cmd, args]), (app.update_lookups = args.on)), app, did);
    assert.deepEqual([button.attrs["aria-pressed"], word.textContent, did.splice(0)], ["true", "on", ["read"]]);
    await button.click();
    assert.deepEqual([button.attrs["aria-pressed"], word.textContent, did.splice(0)], ["false", "off", [["set_update_lookups", { on: false }], "read"]]);
    await button.click();
    assert.deepEqual([word.textContent, did], ["on", [["set_update_lookups", { on: true }], "read"]]);
  },

  "the switch says what it does and what is sent, with no square brackets"() {
    const general = html.slice(html.indexOf('id="tab-general"'));
    assert.ok(general.includes(row), "on the app's own tab");
    // (Nothing is said of it till the app has answered: no aria-pressed yet.)
    assert.match(row, /class="opt gk-row" [^>]*title="[^"]+">\s*<span class="name"><span class="key">Check GitHub for a newer release<\/span><\/span>\s*<span class="state gk-switch"><\/span>/);
    const hint = html.slice(html.indexOf(row) + row.length).match(/^\s*<p class="hint gk-note" id="update-hint">([^<]*)<\/p>/)[1];
    assert.equal(hint, "Asks GitHub's public release list when the launcher opens; sends nothing about you; never downloads anything");
    assert.ok(!/[[\]]/.test(row + hint + read("shell.html").match(/<button id="update"[\s\S]*?<\/button>/)[0]));
    // The others that count what goes online count it in.
    assert.ok(!html.includes("one of the five things"));
  },
});
