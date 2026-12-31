// The settings as a page of the launcher (ui/settings.js, settings.html): what it does as it's
// shown and left, Esc, and what its appearance tab says it's for. The parts of the script that
// do it are run as the page has them, around stand-ins:
// node crates/glass-cannon/ui-tests/settingspage.test.mjs (exits non-zero on a failure).

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const js = read("settings.js");
const html = read("settings.html");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}

// A piece of settings.js: from `start` up to and with `end`, each there once from there on.
function piece(start, end) {
  const a = js.indexOf(start);
  assert.ok(a >= 0 && js.indexOf(start, a + 1) < 0, `settings.js has once: ${start}`);
  const b = js.indexOf(end, a);
  assert.ok(b > a, `and after it: ${end}`);
  return js.slice(a, b + end.length);
}
// Runs a piece with these names around it.
const run = (code, names) => new Function(...Object.keys(names), code)(...Object.values(names));

function fakeDocument(launcher = true) {
  const d = {
    hidden: false,
    on: {},
    documentElement: { classList: { contains: (c) => launcher && c === "in-shell" } },
    addEventListener: (type, fn) => (d.on[type] ||= []).push(fn),
    turned(shown) {
      d.hidden = !shown;
      for (const f of d.on.visibilitychange || []) f();
    },
  };
  return d;
}

await test("its 2 s question waits while it's left; shown again it's asked at once", () => {
  const document = fakeDocument();
  const did = [];
  const polls = [];
  const element = () => ({ hidden: false, setAttribute() {} });
  const menu = element();
  run(piece("refresh();\nsetInterval(", "if (resetAllArmed) disarmResetAll();\n});"), {
    document,
    $: (id) => (id === "font-menu" ? menu : element()),
    refresh: () => did.push("read"),
    setInterval: (fn, ms) => polls.push([fn, ms]),
    donePicking: () => did.push("colour let go"),
    stopPicking: () => did.push("hotkeys go on"),
    bindingAction: "hide",
    resetArmed: true,
    disarmReset: () => did.push("reset let go"),
    resetAllArmed: false,
    disarmResetAll: () => did.push("reset all let go"),
  });
  assert.deepEqual(polls.map(([, ms]) => ms), [2000]);
  polls[0][0]();
  assert.deepEqual(did.splice(0), ["read", "read"]);
  document.turned(false);
  assert.deepEqual(did.splice(0), ["colour let go", "hotkeys go on", "reset let go"], "what waits is let go");
  assert.equal(menu.hidden, true);
  polls[0][0]();
  assert.deepEqual(did, [], "nothing asked while it's left");
  document.turned(true);
  assert.deepEqual(did, ["read"]);
});

await test("left while a hotkey is picked: the app's hotkeys go on, and nothing else is asked", () => {
  const asked = [];
  for (const hidden of [true, false]) {
    run(`${piece("function stopPicking(error) {", "\n}")}\nstopPicking();`, {
      document: { hidden },
      $: () => ({}),
      modsDown: new Set(),
      bindingAction: "hide",
      invoke: (cmd, args) => (asked.push([cmd, args.on]), Promise.resolve()),
      refresh: () => asked.push("read"),
    });
  }
  assert.deepEqual(asked, [["pause_hotkeys", false], ["pause_hotkeys", false], "read"]);
});

await test("what the app says while it's left is taken in as it's shown again, once", () => {
  const document = fakeDocument();
  const did = [];
  const whenShown = run(`${piece("const missed = new Set();", "for (const f of now) f();\n});")}\nreturn whenShown;`, { document });
  const sounds = () => did.push("sounds");
  whenShown(sounds);
  assert.deepEqual(did.splice(0), ["sounds"], "shown: at once");
  document.turned(false);
  whenShown(sounds);
  whenShown(sounds);
  assert.deepEqual(did, []);
  document.turned(true);
  assert.deepEqual(did.splice(0), ["sounds"]);
  document.turned(false);
  document.turned(true);
  assert.deepEqual(did, []);
  // Every event that has the page ask goes by it.
  for (const [, body] of js.matchAll(/tauri\.event\.listen\("(?:sounds-changed|setup-imported|hud-widgets)", (.*)\n/g)) assert.ok(body.includes("whenShown("), body);
  assert.ok(js.includes('tauri.event.listen("hud-widgets", '), "a widget turned on or off elsewhere is heard of");
});

await test("Esc: an open font menu first, then a search, then back (the app's hide_settings)", () => {
  const document = fakeDocument();
  const did = [];
  const at = { menu: false, search: true };
  run(piece('document.addEventListener("keydown", (e) => {\n  if (e.key !== "Escape") return;', 'invoke("hide_settings");\n});'), {
    document,
    $: () => ({ hidden: !at.menu }),
    closeFontMenu: () => ((at.menu = false), did.push("font menu")),
    searching: () => at.search,
    clearSearch: () => ((at.search = false), did.push("search")),
    invoke: (cmd) => did.push(cmd),
  });
  at.menu = true;
  for (let i = 0; i < 3; i++) for (const f of document.on.keydown) f({ key: "Escape", preventDefault() {} });
  assert.deepEqual(did, ["font menu", "search", "hide_settings"]);
});

await test("the appearance tab says it's the overlay's, and has the way to the launcher's Themes page", () => {
  assert.match(html.match(/<script src="([^"]+)"/)[1], /^inshell\.js$/);
  const theme = html.slice(html.indexOf("<legend>theme</legend>"), html.indexOf('id="themes"'));
  assert.ok(theme.includes("the overlay's own"));
  assert.match(theme, /<span id="to-themes" hidden>/, "not in a widget's panel, or outside the launcher");
  assert.ok(theme.includes('id="open-themes"'));
  assert.ok(js.includes('$("to-themes").hidden = !document.documentElement.classList.contains("in-shell");'));
  assert.ok(js.includes('invoke("visit_page", { page: "themes" })'));
  assert.ok(!html.includes("the windows take its colour"));
});

await test("what closing the launcher does: three answers in general, shown as saved and changed there", () => {
  const general = html.slice(html.indexOf('id="tab-general"'));
  assert.deepEqual([...general.matchAll(/data-launcher-close="(\w+)"/g)].map((m) => m[1]), ["ask", "minimise", "end"]);
  // (An .opt has its name and state one over the other.)
  for (const [button] of general.matchAll(/<button[^>]*data-launcher-close[^>]*>/g)) assert.doesNotMatch(button, /class="[^"]*\bopt\b/);
  assert.ok(js.includes('invoke("set_launcher_close", { close: b.dataset.launcherClose })'));
  assert.ok(js.includes("b.dataset.launcherClose === state.launcher_close"));
});

await test("its rules for the launcher leave a widget's settings alone", () => {
  const css = read("settings.css");
  const block = css.slice(css.indexOf("as a page of the launcher")).replace(/^.*\*\/\n/, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const heads = [...block.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((h) => !h.startsWith("@"));
  assert.ok(heads.length > 8);
  for (const h of heads) assert.ok(h.startsWith("html.in-shell:not(.framed) "), h);
  // The version stands in general, by how things are: no rule hides it.
  for (const [, h, body] of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/display:\s*none/.test(body)) assert.doesNotMatch(h, /#version\s*(,|$)/);
  assert.match(html.slice(html.indexOf('id="tab-general"')), /<span id="version"/);
  // Its groups in two columns where each has a group's own width, in three in a wide window.
  assert.match(block, /\.st-columns \{[^}]*columns: 2 calc\(360 \* var\(--u\)\);/);
  assert.match(block, /@container set \(min-width: 110rem\)[^@]*\.st-columns \{ columns: 3; \}/);
});

await test("a widget's look changed on the overlay while its settings are out of sight is there when they're back, and a click changes that one thing", async () => {
  const document = fakeDocument();
  const heard = {};
  const sent = [];
  const buttons = {};
  const button = (dataset) => ({ dataset, on: {}, setAttribute() {}, addEventListener(type, fn) { this.on[type] = fn; } });
  const el = (id) => (buttons[id] ||= button({}));
  const looks = ["list", "timeline"].map((cdLook) => button({ cdLook }));
  document.querySelectorAll = (q) => (q === "[data-cd-look]" ? looks : []);
  const drew = [];
  run(
    [
      piece("const missed = new Set();", "for (const f of now) f();\n});"),
      piece("let cdLook = null;", 'invoke("cooldowns_look")\n  .then((l) => {\n    cdLook = l;\n    drawCdLook();\n  })\n  .catch(() => {});'),
      "let targetSetup, vitals, castBar; const drawTargetSetup = () => drew.push(targetSetup), drawVitals = () => drew.push(vitals), drawCastBar = () => drew.push(castBar);",
      piece("function follow(event, take) {", 'follow("cast-bar-setup", (c) => {\n  castBar = c;\n  drawCastBar();\n});'),
    ].join("\n"),
    {
      document, drew,
      $: el,
      setToggle() {},
      tauri: { event: { listen: (event, fn) => (heard[event] = fn) } },
      invoke: async (cmd, args) => (cmd === "cooldowns_look" ? { look: "list", ready_right: true, size: 100, scale: "percent", bar: null } : (sent.push(args), null)),
    },
  );
  await new Promise((r) => setImmediate(r));
  document.turned(false);
  for (const size of [130, 150]) heard["cooldowns-look"]({ payload: { look: "timeline", ready_right: false, size, scale: "time", bar: null } });
  heard["target-setup"]({ payload: "target" });
  heard["vitals-setup"]({ payload: "vitals" });
  heard["cast-bar-setup"]({ payload: "cast" });
  assert.deepEqual(drew, []);
  document.turned(true);
  assert.deepEqual(drew, ["target", "vitals", "cast"]);
  el("cd-bar-look").on.click();
  assert.deepEqual(sent, [{ look: "timeline", readyRight: false, size: 150, scale: "time", barLook: true }]);
});

console.log(`${passed} passed`);
