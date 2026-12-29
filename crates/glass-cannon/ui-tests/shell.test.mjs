// The launcher (ui/shell.html with skin.js, shell.js and widgetspage.js), and a page
// inside it (ui/inshell.js), run around a stand-in for the app and one for the scene
// (shellpage.mjs): node crates/glass-cannon/ui-tests/shell.test.mjs (exits non-zero on a
// failure).
//
// What it holds the page to: nothing is asked or drawn while the window is hidden or
// minimised; the app is asked for every page and the page only draws what it's told; which
// frames there are, who's told of being shown and left, and when; the menu and its folding;
// the colours handed to the pages; home in words; the window's controls; the question about
// closing; the Widgets page; and that a page in a frame can't hide the launcher, while in a
// window of its own nothing is changed.

import { existsSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { APPEARANCE, LAUNCHER, Node, flush, launcher, read, run } from "./shellpage.mjs";

const FRAMED = ["analysis", "history", "attempts", "bosscasts", "inspect", "arcana", "collection", "checklist", "petmap", "legions", "battles", "market", "blackmarket", "settings"];
const file = (name) => new URL(`../ui/${name}`, import.meta.url);

await run({
  async "as the app starts, hidden, it asks only how its window stands"() {
    const p = await launcher();
    assert.deepEqual(p.asked(), ["shell_state", "page_ready", "page_ready", "page_ready"]);
    assert.equal(p.engine, null, "no scene is made for a hidden window");
    assert.equal(p.timers.size, 0);
    await p.wait(60_000);
    assert.deepEqual(p.asked(), []);
  },

  async "told how its window stands before its own question is answered, it goes by that"() {
    const p = await launcher({ meanwhile: { showing: true } });
    assert.equal(p.shell.up.showing, true);
    assert.equal(p.engine.resting, false);
  },

  async "the look, and whether there's a newer release, are asked for once, as the window first shows"() {
    const p = await launcher();
    p.asked();
    await p.tell({ up: true });
    const first = p.asked();
    assert.deepEqual(first.filter((c) => c !== "launcher_state").sort(), ["appearance", "launcher_look", "update_release"]);
    await p.tell({ up: false });
    await p.tell({ up: true });
    assert.deepEqual(p.asked(), ["launcher_state"]);
    // With none saved it's Flare from the first thing drawn: no other scene is made or set on the way.
    assert.deepEqual([p.engine.options, p.engine.sets], [{ scene: "flare", style: "dither", scale: "fine", motion: "full" }, 0]);
    assert.equal(p.root.props["--acc"], "#ff9a45");
    assert.ok(p.$("win").classList.contains("bright"));
    // Saved with Eclipse, the first before, it's that.
    const q = await launcher({ up: true, look: { scene: "eclipse", presets: {}, styles: { artwork: "clean", colour: "dither", pond: "clean" }, scale: "fine", motion: "full", colours: {} } });
    assert.deepEqual([q.engine.options, q.engine.sets, q.root.props["--acc"]], [{ scene: "eclipse", style: "clean", scale: "fine", motion: "full" }, 0, "#b8a8ff"]);
    assert.deepEqual(q.sent("set_launcher_look"), [], "nothing is written over it");
  },

  async "until the saved look is read no scene is drawn, whatever else is told meanwhile"() {
    const p = await launcher();
    await p.emit("appearance", { ...APPEARANCE(), theme: "teal" });
    let answer;
    p.look = new Promise((r) => (answer = r));
    await p.tell({ up: true });
    await p.emit("appearance", { ...APPEARANCE(), theme: "rose" });
    await p.tell({ focused: false });
    assert.equal(p.engine, null, "not the first look's scene, which isn't the one saved");
    answer({ scene: "bloom" });
    await flush();
    assert.deepEqual([p.engine.options.scene, p.engine.sets, p.engine.resting], ["bloom", 0, false]);
  },

  async "shown it asks once a second; hidden or minimised, nothing"() {
    const p = await launcher({ up: true });
    p.asked();
    assert.equal(p.engine.resting, false);
    await p.wait(3000);
    assert.deepEqual(p.asked(), Array(3).fill("launcher_state"));
    await p.tell({ up: false });
    assert.equal(p.engine.resting, true);
    assert.equal(p.timers.size, 0, "no clock is left running");
    // What changes meanwhile is drawn once it shows again, not before.
    const sets = p.engine.sets;
    await p.emit("launcher-look", { scene: "horizon", presets: { horizon: "solar" } });
    await p.emit("appearance", { ...APPEARANCE(), theme: "teal" });
    p.windowOn.resize.forEach((f) => f());
    await p.wait(60_000);
    assert.deepEqual([p.asked(), p.engine.sets, p.engine.resized], [[], sets, 0]);
    await p.tell({ up: true });
    assert.equal(p.engine.resting, false);
    assert.deepEqual(p.asked(), ["launcher_state"]);
    assert.deepEqual([p.engine.options.scene, p.engine.options.preset, p.engine.resized], ["horizon", "solar", 1]);
  },

  async "the scene goes on without the focus"() {
    const p = await launcher({ up: true });
    await p.tell({ focused: false });
    assert.equal(p.engine.resting, false);
    await p.tell({ focused: true });
    assert.equal(p.engine.resting, false);
  },

  async "the scene follows the window's size and the screen's scale"() {
    const p = await launcher({ up: true });
    p.windowOn.resize.forEach((f) => f());
    assert.equal(p.engine.resized, 1);
    p.context.devicePixelRatio = 1.5;
    await p.wait(3000);
    assert.equal(p.engine.resized, 2, "once for the new scale");
  },

  async "reduced motion is a still scene, whatever's chosen"() {
    const p = await launcher({ reduced: true, up: true });
    assert.equal(p.engine.options.motion, "still");
    p.reducedQuery.matches = false;
    p.reducedQuery.changed();
    assert.equal(p.engine.options.motion, "full");
  },

  async "the page works without a scene"() {
    const p = await launcher({ scene: false, up: true });
    assert.equal(p.$("overlay-state").textContent, "Overlay running");
    await p.go("themes");
    await p.go("history");
    assert.deepEqual(p.framed(), ["history"]);
  },

  // ---- the menu and the pages

  async "seventeen entries in the design's order, all working, and nothing else in the menu"() {
    const p = await launcher({ up: true });
    const entries = p.$("menu").querySelectorAll("[data-page]");
    assert.deepEqual(entries.map((b) => b.textContent), ["Home", "Analysis", "History", "Attempts", "Boss casts", "Inspect", "Arcana", "Collection", "Checklist", "Map & pets", "Legions", "Battles", "Market", "Black market", "Widgets", "Themes", "Settings"]);
    assert.deepEqual(p.$("menu").children.filter((n) => n.className === "group").map((g) => g.textContent), ["Fights", "Character", "World", "Trade", "App"]);
    assert.deepEqual(p.$("menu").children.filter((n) => n.className !== "group"), entries);
    assert.equal(p.$("menu").children.at(-1), p.menu("settings"), "no heading with nothing under it");
    for (const b of entries) {
      // The tip says what it's for; its name is the label, which is gone while the menu is folded.
      assert.deepEqual([b.disabled, b.title.startsWith(`${b.textContent}: `), b.getAttribute("aria-label")], [false, true, b.textContent]);
      const name = b.dataset.page;
      await p.click(b);
      assert.equal(p.app.page, name);
      assert.equal(p.$("crumb").textContent, b.textContent);
      assert.deepEqual(entries.filter((x) => x.getAttribute("aria-current")).map((x) => x.dataset.page), [name]);
      assert.deepEqual(p.$("pages").children.filter((s) => s.classList.contains("page") && !s.classList.contains("away")).map((s) => s.id), [`page-${name}`]);
      if (FRAMED.includes(name)) assert.ok(existsSync(file(p.frame(name).src)), name);
      assert.equal(p.$("pages").classList.contains("on-frame"), FRAMED.includes(name), "the sheet behind the pages in frames");
    }
  },

  "resting on an entry of the menu asks nothing of anyone"() {
    const html = read("shell.html");
    assert.ok(!html.includes("data-look") && !html.includes("eager.js"));
  },

  async "a way back is shown while there's somewhere to go back to, and takes one step"() {
    const p = await launcher({ up: true });
    assert.ok(p.$("back").hidden);
    await p.go("history");
    await p.go("widgets");
    assert.ok(!p.$("back").hidden);
    await p.click("back");
    assert.deepEqual([p.app.page, p.doc.activeElement], ["history", p.frame("history")]);
    await p.click("back");
    // Gone with the last step, it doesn't take the keys along.
    assert.deepEqual([p.app.page, p.$("back").hidden, p.doc.activeElement], ["home", true, p.menu("home")]);
    assert.equal(p.sent("page_back").length, 2);
  },

  async "it never turns a page by itself: the app is asked, and its word is drawn"() {
    const p = await launcher({ up: true, refuse: { visit_page: "no" } });
    p.asked();
    await p.go("history");
    assert.deepEqual(p.calls.map((c) => c[0]), ["visit_page"]);
    assert.deepEqual([p.$("crumb").textContent, p.framed().length], ["Home", 0]);
    // On the page already, nothing is asked.
    p.asked();
    await p.go("home");
    assert.deepEqual(p.asked(), []);
  },

  async "a frame is made on the first visit, and the page shown and the last two keep theirs"() {
    const p = await launcher({ up: true });
    assert.deepEqual(p.framed(), []);
    await p.go("history");
    const history = p.frame("history");
    assert.ok(history.classList.contains("loading"));
    await p.load(history);
    assert.ok(!history.classList.contains("loading"));
    await p.go("checklist");
    await p.go("attempts");
    assert.deepEqual(p.framed(), ["history", "checklist", "attempts"]);
    assert.equal(p.frame("history"), history);
    await p.go("collection");
    assert.deepEqual(p.framed(), ["checklist", "attempts", "collection"]);
    assert.ok(!history.isConnected);
    await p.go("home");
    assert.deepEqual(p.framed(), ["attempts", "collection"]);
    // Gone to again, it's another frame, and the app is told which one is ready.
    await p.go("history");
    assert.notEqual(p.frame("history"), history);
    p.calls.length = 0;
    await p.load(p.frame("history"));
    assert.deepEqual(p.sent("page_ready"), [{ page: "history", load: 5, problem: null }]);
    p.shell.ready(history.contentWindow, null);
    assert.equal(p.sent("page_ready").length, 1, "an old frame's word isn't passed on");
  },

  async "a page is told when it's shown and left, and whether it was turned to"() {
    const p = await launcher({ up: true });
    assert.equal(p.shell.join({}, () => {}, () => {}).shown, false, "nobody joins without a frame");
    await p.go("history");
    const page = await p.load(p.frame("history"));
    assert.equal(page.shown, true);
    await p.go("home");
    await p.go("history");
    await p.tell({ up: false });
    await p.tell({ up: true });
    // The focus going and coming isn't the page's business.
    await p.tell({ focused: false });
    assert.deepEqual(page.told, [[false, false], [true, true], [false, false], [true, false]]);
    // Loaded while the window is hidden, a page isn't shown yet.
    await p.go("checklist");
    await p.tell({ up: false });
    assert.equal((await p.load(p.frame("checklist"))).shown, false);
  },

  async "a page that fails as it's told doesn't keep the launcher from turning to the next"() {
    const p = await launcher({ up: true });
    const silent = p.context.console;
    p.context.console = { ...silent, error() {} };
    await p.go("history");
    p.shell.join(p.frame("history").contentWindow, () => { throw new Error("made up"); }, () => { throw new Error("made up"); });
    p.skin.change({ scene: "horizon" });
    await p.go("home");
    await p.go("checklist");
    assert.deepEqual([p.$("crumb").textContent, p.framed()], ["Checklist", ["history", "checklist"]]);
    // A widget's settings let go are told nothing: their page is no more.
    await p.go("widgets");
    await p.click(p.$("wd-list").querySelector(".wd-pick"));
    const frame = p.$("wd-settings").children[0];
    let told = 0;
    p.shell.join(frame.contentWindow, () => (told += 1), () => {});
    frame.remove();
    await p.go("home");
    assert.deepEqual([told, p.$("crumb").textContent], [0, "Home"]);
  },

  async "a link's words reach a page once it has reported ready"() {
    const p = await launcher({ up: true });
    const got = [];
    p.shell.listen({ addEventListener() {} }, "inspect-select", (e) => got.push(e.payload));
    await p.open("inspect", ["inspect-select", { name: "Testname", server: 1301 }]);
    assert.deepEqual([p.framed(), got], [["inspect"], []]);
    await p.load(p.frame("inspect"));
    assert.deepEqual(got, [{ name: "Testname", server: 1301 }]);
  },

  async "what a page listens to stops as it goes"() {
    const p = await launcher({ up: true });
    const from = { addEventListener: (type, fn) => type === "pagehide" && (from.gone = fn) };
    const got = [];
    await p.shell.listen(from, "appearance", (e) => got.push(e.payload.theme));
    await p.emit("appearance", { ...APPEARANCE(), theme: "rose" });
    const listening = p.heard.appearance.length;
    from.gone();
    await flush();
    await p.emit("appearance", { ...APPEARANCE(), theme: "mint" });
    assert.deepEqual([got, p.heard.appearance.length], [["rose"], listening - 1]);
  },

  async "Esc goes back, and the keys go with the page"() {
    const p = await launcher({ up: true });
    await p.go("history");
    await p.load(p.frame("history"));
    assert.equal(p.doc.activeElement, p.frame("history"), "a page in a frame has them");
    p.shell.back();
    await flush();
    assert.equal(p.app.page, "home");
    assert.equal(p.doc.activeElement, p.menu("home"), "never left with a frame that can't be seen");
    await p.click("tile-widgets");
    assert.deepEqual([p.app.page, p.doc.activeElement], ["widgets", p.menu("widgets")], "nor nowhere");
    await p.key(null, "Escape", { repeat: true });
    assert.equal(p.app.page, "widgets", "held down, it's one step");
    await p.key(null, "Escape");
    assert.equal(p.app.page, "home");
    // Not without the window's focus: a page turned to from elsewhere takes nothing.
    p.doc.focused = false;
    const given = p.doc.activeElement;
    await p.tell({ focused: false });
    await p.open("checklist");
    assert.equal(p.doc.activeElement, given);
    p.doc.activeElement = p.doc.body;
    p.windowOn.focus.forEach((f) => ((p.doc.focused = true), f()));
    assert.equal(p.doc.activeElement, p.frame("checklist"), "it has them once the window does");
  },

  async "a button of the menu or the strip keeps the keys it was used with"() {
    const p = await launcher({ up: true });
    await p.go("history");
    await p.load(p.frame("history"));
    for (const id of ["collapse", "pin", "max"]) {
      await p.click(id);
      await p.tell({ maximized: !p.app.maximized });
      assert.equal(p.doc.activeElement, p.$(id), id);
    }
    // With nothing having them, or as the launcher comes up, they're the page's.
    p.doc.activeElement = p.doc.body;
    await p.tell({ focused: false });
    assert.equal(p.doc.activeElement, p.frame("history"));
    p.$("pin").focus();
    await p.tell({ up: false });
    await p.tell({ up: true });
    assert.equal(p.doc.activeElement, p.frame("history"));
  },

  async "a page's panels come in each time it's turned to, and not when it's there already"() {
    const p = await launcher({ up: true });
    const came = (id) => p.$(id).given.filter((c) => c === "enter").length;
    assert.equal(came("page-home"), 1);
    await p.go("home");
    await p.tell({ up: false });
    await p.tell({ up: true });
    assert.equal(came("page-home"), 1);
    await p.go("themes");
    await p.go("home");
    assert.deepEqual([came("page-themes"), came("page-home")], [1, 2]);
  },

  async "the menu folds to its icons and back, and the app keeps it"() {
    const p = await launcher({ up: true });
    await p.go("history");
    const frame = p.frame("history");
    await p.click("collapse");
    assert.ok(p.$("win").classList.contains("shut"));
    assert.deepEqual([p.$("collapse").title, p.$("collapse").getAttribute("aria-expanded")], ["Expand menu", "false"]);
    // The page takes the width it's to have at once (1026 + 156), then goes by its box again.
    assert.equal(frame.style.width, "1182px");
    await p.wait(500);
    assert.equal(frame.style.width, "");
    await p.click("collapse");
    assert.ok(!p.$("win").classList.contains("shut"));
    assert.deepEqual(p.sent("set_launcher_menu"), [{ shut: true }, { shut: false }]);
    assert.equal(p.$("rail").children.at(-1).id, "collapse", "it's at the very bottom");
    await p.tell({ menu_shut: true });
    assert.ok(p.$("win").classList.contains("shut"), "as it was left");
  },

  // ---- the colours

  async "a page gets the scene's colours, and again when they change, by what it has for a new appearance"() {
    const p = await launcher({ up: true });
    p.skin.change({ scene: "horizon" });
    await p.go("history");
    const history = await p.load(p.frame("history"));
    const a = p.shell.dress(APPEARANCE());
    assert.deepEqual([a.fill_color, a.accent_color, a.background_color, a.text_color, a.font_size], ["#ee679a", "#dca4ba", "#070507", "#ffffff", 14]);
    assert.deepEqual(history.dressed, []);
    p.skin.change({ preset: "solar" });
    assert.equal(history.dressed.length, 1);
    assert.equal(history.dressed[0].theme, "night", "with the saved one: it's dressed on the way in");
    p.skin.change({ motion: "subtle" });
    assert.equal(history.dressed.length, 1, "not for what isn't a colour");
    // Not while it can't be seen, and before it's painted when it can be again.
    await p.go("themes");
    p.skin.change({ preset: "aurora" });
    p.skin.change({ preset: "violet" });
    assert.equal(history.dressed.length, 1);
    await p.go("history");
    assert.equal(history.dressed.length, 2);
    await p.go("home");
    await p.go("history");
    assert.equal(history.dressed.length, 2);
  },

  async "before the look is known a page is dark all the same"() {
    const p = await launcher();
    const a = p.shell.dress({ ...APPEARANCE(), theme: "seafoam-light", backdrop: "clear" });
    assert.deepEqual([a.theme, a.background_color, a.text_color], ["night", "#07080f", "#ffffff"]);
  },

  // ---- home

  async "home says how things stand"() {
    const p = await launcher({ up: true });
    const say = async (change) => {
      p.state = { ...LAUNCHER(), ...change };
      await p.wait(1000);
      return p.$("overlay-state").textContent;
    };
    assert.equal(await say({}), "Overlay running");
    assert.deepEqual(["capture-text", "ping", "game-text", "toggle", "fight-label", "fight-name", "fight-line", "fight-more", "widgets-count", "version", "card-state", "card-widgets"].map((id) => p.$(id).textContent),
      ["Status: capturing", "38 ms", "Game connected", "Stop overlay", "Last fight", "Test Golem", "3:42 · 58.3K your DPS · kill", "312.4K party · 19% yours · 4 players", "4 on", "0.0.0", "Overlay running", "4 widgets on screen"]);
    assert.ok(p.$("twice").hidden && p.$("problem").hidden);
    assert.equal(p.menu("history").title, "History: past fights, dungeon runs and raids · 12 fights");
    const fight = LAUNCHER().fight;
    for (const [change, line, more, cls] of [
      [{}, "3:42 · 58.3K your DPS · kill", "312.4K party · 19% yours · 4 players", "is-ok"],
      [{ end: "wipe", players: 1 }, "3:42 · 58.3K your DPS · wipe", "1 player", "is-bad"],
      [{ my_dps: null, end: "zone" }, "3:42 · 312.4K DPS · left the map", "4 players", ""],
      [{ live: true, end: null, total_dps: 0, my_dps: 0 }, "3:42 · 0 your DPS · in combat", "4 players", ""],
    ]) {
      await say({ fight: { ...fight, ...change } });
      assert.deepEqual([p.$("fight-line").textContent, p.$("fight-more").textContent, p.$("fight-end").className], [line, more, cls]);
    }
    const levels = () => ["is-ok", "is-warn", "is-bad"].filter((c) => p.$("overlay-state").parentElement.classList.contains(c)).join();
    const away = { overlay_showing: false };
    for (const [change, words, cls, button, arrange] of [
      [{ arranging: true }, "Overlay being arranged", "is-ok", "Stop overlay", true],
      [{ ...away, overlay_on: false }, "Overlay stopped", "", "Launch overlay", false],
      [{ ...away, hidden: true }, "Overlay hidden · Alt+E shows it", "is-warn", "Show overlay", false],
      [{ ...away, step_aside: "menu" }, "Overlay hidden for a game menu", "is-ok", "Stop overlay", false],
      [{ ...away, step_aside: "arena" }, "Overlay hidden for an arena screen", "is-ok", "Stop overlay", false],
      [{ ...away, step_aside: "loading" }, "Overlay hidden for a loading screen", "is-ok", "Stop overlay", false],
      [away, "Overlay on, not over the game now", "is-warn", "Stop overlay", false],
      [{ ...away, game: false }, "Overlay on, waiting for the game", "is-warn", "Stop overlay", false],
    ]) {
      assert.equal(await say(change), words);
      assert.deepEqual([levels(), p.$("toggle").textContent, !p.$("arrange").disabled, !p.$("wd-arrange").disabled], [cls, button, arrange, arrange], words);
      assert.equal(p.$("card-toggle").getAttribute("aria-label"), button);
    }
    await say({ status: { phase: "error", message: "Npcap isn't installed", dropped: 0, overlapping: 7 }, ping_ms: null, fight: null });
    assert.deepEqual([p.$("problem").hidden, p.$("problem").textContent, p.$("ping").textContent, p.$("fight-name").textContent, p.$("fight-line").textContent, p.$("fight-more").textContent], [false, "Npcap isn't installed", "", "None yet", "", ""]);
    assert.equal(p.$("twice-text").textContent, "Two connections at once: 7 messages");
    // A name off the network is only ever text.
    await say({ fight: { ...LAUNCHER().fight, target: "<img src=x>" } });
    assert.equal(p.$("fight-name").textContent, "<img src=x>");
    assert.equal(p.$("fight-name").children.length, 0);
  },

  async "its buttons and tiles do what they say"() {
    const p = await launcher({ up: true });
    p.calls.length = 0;
    await p.click("toggle");
    await p.click("arrange");
    p.state = { ...p.state, hidden: true };
    await p.wait(1000);
    await p.click("card-toggle");
    await p.click("tile-fight");
    assert.deepEqual(p.calls.filter(([c]) => c !== "launcher_state"), [["set_overlay", { on: false }], ["hud_edit", { on: true }], ["set_overlay", { on: true }], ["open_analysis", { fight: null, run: null, player: null }]]);
    p.state = { ...p.state, fight: null };
    await p.wait(1000);
    await p.click("tile-fight");
    assert.equal(p.app.page, "history", "with no fight there's the history");
    await p.go("home");
    // To the settings on one of their tabs: the app is asked, and tells the page.
    p.calls.length = 0;
    await p.click("tile-capture");
    assert.deepEqual([p.app.page, p.calls.filter(([c]) => c === "open_settings")], ["settings", [["open_settings", { tab: "general" }]]]);
    const tabs = [];
    p.shell.listen({ addEventListener() {} }, "settings-tab", (e) => tabs.push(e.payload));
    await p.load(p.frame("settings"));
    await p.go("themes");
    await p.click("th-to-settings");
    p.shell.settings("alerts");
    await flush();
    assert.deepEqual([p.app.page, tabs], ["settings", ["general", "appearance", "alerts"]]);
    assert.equal(p.stored["settings-tab"], undefined, "which tab it was on is the page's own to keep");
  },

  // ---- pages in windows of their own (popout.test.mjs has the window's side)

  async "everything the launcher hears, it hears as itself and not as any window"() {
    const p = await launcher({ up: true });
    p.shell.listen({ addEventListener() {} }, "inspect-select", () => {}, { once: false });
    assert.ok(p.listeners.length > 8, `only ${p.listeners.length}`);
    assert.deepEqual(p.listeners.filter((l) => l.target !== "launcher").map((l) => l.name), []);
    // Its scripts ask Tauri for nothing past that.
    for (const f of ["shell.js", "skin.js", "themes.js", "widgetspage.js"]) assert.equal([...read(f).matchAll(/tauri\.event\.listen\(/g)].length, f === "shell.js" ? 1 : 0, f);
    // What's said to an Inspect in a window of its own isn't heard here.
    const got = [];
    p.shell.listen({ addEventListener() {} }, "inspect-select", (e) => got.push(e.payload.name));
    await p.emit("inspect-select", { name: "Testother" }, "pop-inspect-1");
    await p.emit("inspect-select", { name: "Testname" }, "launcher");
    assert.deepEqual(got, ["Testname"]);
  },

  async "the button for a window of its own is there on the fourteen pages and on none of the launcher's own"() {
    const p = await launcher({ up: true });
    for (const name of ["home", ...FRAMED, "widgets", "themes"]) {
      await p.go(name);
      const [there, what] = [!p.$("pop").hidden, name === "inspect" ? "Open in a new window" : "Open in its own window"];
      assert.equal(there, FRAMED.includes(name), name);
      if (there) assert.deepEqual([p.$("pop").title, p.$("pop").getAttribute("aria-label")], [what, what]);
    }
  },

  async "popped out, a page is left, what it saves then goes along, and the launcher turns to the one before"() {
    const p = await launcher({ up: true });
    await p.go("market");
    await p.go("history");
    const got = { told: [] };
    const w = p.frame("history").contentWindow;
    p.shell.join(w, (on) => {
      got.told.push(on);
      if (!on) p.session["history-tab"] = "raids";
    }, () => {});
    p.shell.ready(w, null);
    await flush();
    p.session["market-kept"] = "not history's";
    await p.click("pop");
    assert.deepEqual(got.told, [false], "left once");
    assert.deepEqual(p.sent("pop_out"), [{ page: "history", carried: { "history-tab": "raids" } }]);
    assert.deepEqual([p.app.page, p.$("crumb").textContent, p.framed()], ["market", "Market", ["market"]]);
    // With none before it, Home. One that isn't showing goes from its entry's menu, and nothing turns.
    await p.click("pop");
    assert.equal(p.app.page, "home");
    assert.equal(p.$("pop").hidden, true);
    p.menu("legions").fire("contextmenu", {});
    await p.click(p.$("entry-menu").children[0]);
    assert.deepEqual([p.app.page, [...p.outs.keys()]], ["home", ["pop-history", "pop-market", "pop-legions"]]);
  },

  async "a double click on the button takes one page out, not the one before it as well"() {
    const p = await launcher({ up: true });
    await p.go("market");
    await p.go("history");
    for (const detail of [1, 2]) {
      p.$("pop").fire("click", { detail });
      await flush();
    }
    assert.deepEqual([[...p.outs.keys()], p.app.page], [["pop-history"], "market"]);
  },

  async "a page that's out has its entry marked, and choosing it or a link to it brings its window forward"() {
    const p = await launcher({ up: true });
    await p.go("history");
    await p.click("pop");
    const entry = p.menu("history");
    assert.deepEqual([entry.classList.contains("out"), entry.getAttribute("aria-label"), entry.textContent.trim()], [true, "History, in its own window", "History"]);
    assert.equal(p.root.querySelectorAll("#menu .out").length, 1);
    await p.go("history");
    await p.open("history");
    assert.deepEqual([p.outs.get("pop-history").forwarded, p.app.page, p.framed()], [2, "home", []], "the launcher stays where it is");
    // Its words go with the window, not to the launcher.
    const got = [];
    p.shell.listen({ addEventListener() {} }, "legions-open", (e) => got.push(e.payload));
    await p.go("legions");
    await p.click("pop");
    await p.open("legions", ["legions-open", { server: 1301, legion: "Made-up" }]);
    assert.deepEqual([got, p.outs.get("pop-legions").words], [[], [["legions-open", { server: 1301, legion: "Made-up" }]]]);
  },

  async "Inspect isn't left: its window is a copy, and the entry says how many there are"() {
    const p = await launcher({ up: true });
    await p.go("inspect");
    const told = [];
    let kept = 0;
    const w = p.frame("inspect").contentWindow;
    p.shell.join(w, (on) => told.push(on), () => {}, () => {
      kept += 1;
      p.session["inspect-kept"] = "{\"name\":\"Testname\"}";
    });
    p.shell.ready(w, null);
    await flush();
    await p.click("pop");
    assert.deepEqual([told, kept, p.app.page, p.framed()], [[], 1, "inspect", ["inspect"]]);
    assert.deepEqual(p.sent("pop_out"), [{ page: "inspect", carried: { "inspect-kept": "{\"name\":\"Testname\"}" } }]);
    const entry = p.menu("inspect");
    assert.deepEqual([entry.classList.contains("out"), entry.dataset.windows, entry.getAttribute("aria-label")], [false, "1", "Inspect, 1 window open"]);
    await p.click("pop");
    assert.deepEqual([entry.dataset.windows, entry.getAttribute("aria-label")], ["2", "Inspect, 2 windows open"]);
    for (let n = 0; n < 4; n++) await p.click("pop");
    // A seventh is refused, in words; they go again by themselves.
    assert.equal(p.$("strip-said").textContent, "");
    await p.click("pop");
    assert.deepEqual([p.outs.size, p.$("strip-said").textContent, p.$("strip-said").title], [6, ...Array(2).fill("six Inspect windows are open: close one first")]);
    await p.wait(5900);
    assert.notEqual(p.$("strip-said").textContent, "");
    await p.wait(200);
    assert.equal(p.$("strip-said").textContent, "");
  },

  async "refused, a page is told it's shown again and stays, and the strip says why"() {
    const p = await launcher({ up: true, refuse: { pop_out: "made up" } });
    await p.go("history");
    const got = await p.load(p.frame("history"));
    await p.click("pop");
    assert.deepEqual([got.told.map(([on]) => on), p.app.page, p.$("strip-said").textContent], [[false, true], "history", "made up"]);
    // What the app has to say later comes the same way.
    await p.emit("strip-said", { text: "Couldn't open the window" }, "launcher");
    assert.equal(p.$("strip-said").textContent, "Couldn't open the window");
  },

  async "given back, a page finds where it was in its window, and an Inspect here doesn't write over it"() {
    const p = await launcher({ up: true });
    p.session["history-compared"] = "older";
    await p.emit("page-carried", { page: "history", keys: { "history-tab": "pvp" } }, "launcher");
    assert.deepEqual(p.session, { "history-tab": "pvp" });
    // Inspect is here as well, and saves whom it's on as it's left: before, not after.
    await p.go("inspect");
    const w = p.frame("inspect").contentWindow;
    let left = 0;
    p.shell.join(w, (on) => {
      if (on) return;
      left += 1;
      p.session["inspect-kept"] = "this one's";
    }, () => {});
    p.shell.ready(w, null);
    await flush();
    await p.click("pop");
    const load = p.app.frames[0].load;
    await p.asks("pop-inspect-1", [])("put_back", { carried: { "inspect-kept": "the window's" }, show: true });
    await flush();
    assert.deepEqual([left, p.session["inspect-kept"]], [1, "the window's"]);
    // The page is made anew, on the same page, and it's the one that's seen.
    assert.notEqual(p.app.frames[0].load, load);
    assert.deepEqual([p.framed(), p.$("page-inspect").classList.contains("away")], [["inspect"], false]);
    assert.equal(p.frame("inspect").contentWindow === w, false);
    assert.equal((await p.load(p.frame("inspect"))).shown, true);
  },

  async "an entry's own menu, by the right button or a key: what there is to do, the arrows, and Esc that goes no further"() {
    const p = await launcher({ up: true });
    const menu = p.$("entry-menu");
    const open = (name) => p.menu(name).fire("contextmenu", {});
    const said = () => menu.children.map((b) => b.textContent);
    assert.equal(menu.hidden, true);
    assert.equal(open("home").defaultPrevented, false, "the launcher's own have none");
    assert.equal(menu.hidden, true);
    assert.equal(open("history").defaultPrevented, true);
    assert.deepEqual([menu.hidden, said(), p.doc.activeElement === menu.children[0], menu.getAttribute("aria-label")], [false, ["Open in its own window"], true, "History"]);
    assert.ok(menu.children.every((b) => b.getAttribute("role") === "menuitem"));
    p.calls.length = 0;
    const e = await p.key(null, "Escape");
    assert.deepEqual([e.defaultPrevented, menu.hidden, p.doc.activeElement === p.menu("history"), p.sent("page_back")], [true, true, true, []]);
    open("history");
    await p.click(menu.children[0]);
    assert.equal(menu.hidden, true);
    open("history");
    assert.deepEqual(said(), ["Bring its window forward", "Put it back in the launcher"]);
    for (const [key, at] of [["ArrowDown", 1], ["ArrowDown", 0], ["ArrowUp", 1], ["Home", 0], ["End", 1]]) {
      await p.key(null, key);
      assert.equal(menu.children.indexOf(p.doc.activeElement), at, key);
    }
    let asked = 0;
    await p.listen("popout-closing", (x) => (asked += x.payload.show ? 1 : 0), { target: "pop-history" });
    await p.click(menu.children[1]);
    assert.deepEqual([p.sent("put_page_back"), asked], [[{ page: "history" }], 1]);
    open("inspect");
    assert.deepEqual(said(), ["Open a new Inspect window"]);
    // A click elsewhere, the keys going elsewhere and the launcher put away all close it.
    for (const close of [() => p.doc.on.pointerdown.forEach((fn) => fn({ target: p.$("strip") })), () => p.windowOn.blur.forEach((fn) => fn()), () => p.tell({ up: false })]) {
      open("inspect");
      p.doc.on.pointerdown.forEach((fn) => fn({ target: menu.children[0] }));
      assert.equal(menu.hidden, false);
      await close();
      assert.equal(menu.hidden, true);
    }
  },

  async "opened on another page than home, that page alone is there"() {
    const p = await launcher({ up: true, page: "history" });
    const there = p.root.querySelectorAll(".page").filter((n) => !n.classList.contains("away")).map((n) => n.id);
    assert.deepEqual(there, ["page-history"]);
  },

  async "a double click on the strip or by the logo fills the screen, one on a button doesn't"() {
    const p = await launcher({ up: true });
    const places = p.root.querySelectorAll("[data-tauri-drag-region]");
    assert.equal(places.length, 2);
    // Kept from Tauri's own, which would take it back at once; a single press goes on to that,
    // which drags the window by it.
    let kept = 0;
    const press = (at, more) => at.fire("mousedown", { button: 0, target: at, stopPropagation: () => (kept += 1), ...more });
    for (const at of places) {
      press(at, { detail: 1 });
      assert.equal(kept, 0);
      press(at, { detail: 2 });
      assert.equal(kept, 1);
      kept = 0;
    }
    press(p.$("strip"), { detail: 2, target: p.$("min") });
    press(p.$("strip"), { button: 2, detail: 2 });
    assert.equal(kept, 0);
    assert.deepEqual(p.window, [["toggleMaximize"], ["toggleMaximize"]]);
  },

  async "the window is resized by its four edges and four corners, not while it's maximised"() {
    const p = await launcher({ up: true });
    const edges = p.$("edges").children;
    // (By Tauri's names for them; the corners after the edges, whose ends they lie over.)
    const names = ["North", "South", "East", "West", "NorthWest", "NorthEast", "SouthWest", "SouthEast"];
    assert.deepEqual(edges.map((n) => n.dataset.edge), names);
    for (const n of edges) {
      assert.ok(n.fire("mousedown", { button: 0, detail: 1 }).defaultPrevented, "the keys stay where they are");
      n.fire("mousedown", { button: 2, detail: 1 });
    }
    assert.deepEqual(p.window, names.map((n) => ["startResizeDragging", n]));
    await p.tell({ maximized: true });
    for (const n of edges) n.fire("mousedown", { button: 0, detail: 1 });
    assert.equal(p.window.length, names.length);
    const css = read("shell.css");
    assert.match(css, /^\.maximized #edges \{ display: none; \}$/m);
    // Narrower than the space round the buttons: the strip's, and the menu's and the pages'.
    const px = (pattern) => css.match(pattern).slice(1).map(Number);
    const [edge] = px(/\[data-edge="North"\], \[data-edge="South"\] \{[^}]*height: (\d+)px/);
    const [side] = px(/\[data-edge="East"\], \[data-edge="West"\] \{[^}]*width: (\d+)px/);
    const [corner] = px(/\[data-edge="SouthEast"\] \{ width: (\d+)px/);
    const [top, right, bottom] = px(/^#main \{[^}]*?padding: (\d+)px (\d+)px (\d+)px;/m);
    const [, railSide, railBottom] = px(/^#rail \{[^}]*?padding: (\d+)px (\d+)px (\d+)px;/m);
    assert.ok(edge < Math.min(top, bottom, railBottom) && side < Math.min(right, railSide), `${edge} ${side}`);
    assert.ok(corner <= Math.min(right, railSide), `${corner}: beside the buttons in the corners, whatever is over or under`);
    // The app lets the page do it.
    assert.ok(JSON.parse(read("../capabilities/default.json")).permissions.includes("core:window:allow-start-resize-dragging"));
  },

  async "the window's four controls"() {
    const p = await launcher({ up: true });
    const order = p.$("strip").lastElementChild.children.map((b) => b.id);
    assert.deepEqual(order, ["pin", "min", "max", "exit"]);
    for (const id of order) await p.click(id);
    assert.deepEqual(p.window, [["minimize"], ["toggleMaximize"], ["close"]]);
    // Kept on top by the app, which saves it.
    assert.deepEqual(p.sent("set_launcher_on_top"), [{ on: true }]);
    assert.equal(p.$("pin").getAttribute("aria-pressed"), "true");
    await p.click("pin");
    assert.deepEqual(p.sent("set_launcher_on_top")[1], { on: false });
    await p.tell({ maximized: true });
    assert.equal(p.$("max").title, "Restore");
    assert.ok(p.$("win").classList.contains("maximized"));
  },

  async "the koi's food is on Home, there only over a pond that moves"() {
    const p = await launcher({ up: true });
    const there = () => !p.$("feed").hidden;
    const change = (c) => p.skin.change(c);
    assert.equal(p.$("feed").closest(".page").id, "page-home");
    assert.deepEqual([p.$("feed").title, p.$("feed").getAttribute("aria-label"), p.$("feed").textContent.trim()], ["Feed the koi", "Feed the koi", ""]);
    assert.equal(there(), false, "Flare has no fish");
    change({ scene: "pond" });
    assert.equal(there(), true);
    change({ motion: "subtle" });
    assert.equal(there(), true);
    // Gone with the keys on it, it doesn't leave them nowhere.
    p.$("feed").focus();
    change({ motion: "still" });
    assert.equal(there(), false);
    assert.equal(p.doc.activeElement, p.menu("home"));
    change({ motion: "full" });
    // Windows asks for no animations: the pond stands still, and its fish with it.
    p.reducedQuery.matches = true;
    p.reducedQuery.changed();
    assert.equal(there(), false);
    p.reducedQuery.matches = false;
    p.reducedQuery.changed();
    assert.equal(there(), true);
    // The graphics card has dropped the scene since: a press finds that out.
    p.stats = { ...p.stats, webgl: false };
    await p.click("feed");
    assert.equal(there(), false);
    p.stats = { ...p.stats, webgl: true };
    change({ scene: "overlay" });
    assert.equal(there(), false);
  },

  async "a pinch falls where Home leaves the water free, and is neither saved nor told to the app"() {
    const p = await launcher({ up: true });
    p.skin.change({ scene: "pond" });
    await flush();
    const put = (n, left, top, right, bottom) => { n.getBoundingClientRect = () => ({ left, top, right, bottom, width: right - left, height: bottom - top }); };
    put(p.$("scene"), 0, 0, 1000, 800);
    put(p.$("page-home"), 200, 50, 1000, 780);
    put(p.$("feed"), 900, 54, 940, 100);
    const words = p.$("hero").children[0];
    put(words, 200, 500, 500, 640);
    put(p.$("tile-fight"), 200, 660, 460, 780);
    p.calls.length = 0;
    await p.click("feed");
    // Over what's written, or beside it where that's more.
    assert.deepEqual(p.engine.fed, [{ x0: 0.2, y0: 0.125, x1: 1, y1: 0.625 }]);
    put(words, 200, 200, 500, 640);
    await p.click("feed");
    assert.deepEqual(p.engine.fed[1], { x0: 0.5, y0: 0.125, x1: 1, y1: 0.825 });
    assert.deepEqual(p.calls, []);
  },

  // ---- closing

  async "closing asks, and the answer goes back with whether to keep it"() {
    const p = await launcher({ up: true });
    const ask = async (id, kept) => {
      await p.emit("close-asked");
      assert.ok(p.$("closing").open);
      assert.equal(p.$("closing-kept").checked, false, "never ticked by itself");
      p.$("closing-kept").checked = kept;
      if (id) await p.click(id);
      else assert.ok(p.$("closing").fire("cancel").defaultPrevented);
      await flush();
      assert.ok(!p.$("closing").open);
      return p.sent("close_answer").at(-1);
    };
    assert.deepEqual(await ask("closing-minimise", false), { answer: "minimise", remember: false });
    assert.deepEqual(await ask("closing-end", true), { answer: "end", remember: true });
    assert.deepEqual(await ask("closing-stay", true), { answer: "stay", remember: false }, "staying is never kept");
    assert.deepEqual(await ask(null, true), { answer: "stay", remember: false }, "Esc stays");
    assert.equal(p.app.page, "home", "and goes nowhere");
  },

  async "asked twice it's one question, and minimising takes it away"() {
    const p = await launcher({ up: true });
    await p.emit("close-asked");
    p.$("closing-kept").checked = true;
    await p.emit("close-asked");
    assert.equal(p.$("closing-kept").checked, true, "what was ticked stays");
    await p.key(p.$("closing-kept"), "Escape");
    assert.equal(p.sent("page_back").length, 0);
    await p.tell({ up: false });
    assert.ok(!p.$("closing").open);
    assert.equal(p.sent("close_answer").length, 0);
  },

  // ---- the Widgets page

  async "the Widgets page asks as it's shown, and draws what the app says each change came to"() {
    const p = await launcher({ up: true });
    assert.ok(!p.calls.some(([c]) => c === "widgets_shown"));
    p.calls.length = 0;
    await p.go("widgets");
    assert.deepEqual(p.calls.map(([c]) => c).filter((c) => c !== "launcher_state"), ["visit_page", "widgets_shown", "widgets_fading", "settings_status"]);
    const row = (name) => p.$("wd-list").querySelectorAll(".wd-row").find((r) => r.querySelector(".wd-name").textContent === name);
    const on = (name) => row(name).querySelector(".switch").getAttribute("aria-checked");
    assert.deepEqual([on("Meter"), on("Stagger bar"), row("Meter").querySelector(".wd-fade").textContent, row("Target frame").querySelector(".wd-fade").textContent], ["true", "false", "Fades", "Stays"]);
    // Bars 2 to 6 are listed once they've been added.
    assert.equal(p.$("wd-list").querySelectorAll(".wd-row").filter((r) => !r.hidden).length, 24);
    await p.click(row("Stagger bar").querySelector(".switch"));
    await p.click(row("Meter").querySelector(".wd-fade"));
    assert.deepEqual([p.sent("toggle_widget"), p.sent("toggle_widget_fade"), on("Stagger bar"), row("Meter").querySelector(".wd-fade").textContent], [[{ name: "stagger" }], [{ name: "meter" }], "true", "Stays"]);
    assert.equal(p.$("wd-after").querySelector('[data-value="10"]').getAttribute("aria-checked"), "true");
    assert.equal(p.$("wd-meter-after").querySelector('[data-value="same"]').getAttribute("aria-checked"), "true");
    await p.click(p.$("wd-meter-after").querySelector('[data-value="120"]'));
    assert.deepEqual(p.sent("set_meter_hide_after"), [{ seconds: 120 }]);
    // Each row of choices is one stop of the Tab key, and the arrows choose along it.
    const stops = (id) => p.$(id).querySelectorAll("[role=radio]").filter((b) => b.tabIndex === 0).map((b) => b.dataset.value);
    assert.deepEqual([stops("wd-after"), stops("wd-meter-after")], [["10"], ["same"]]);
    p.$("wd-after").querySelector('[data-value="10"]').focus();
    await p.key(null, "ArrowRight");
    assert.deepEqual([p.sent("set_hide_after"), p.doc.activeElement.dataset.value], [[{ seconds: 30 }], "30"]);
  },

  async "a widget's settings are shown beside the list, told of being seen, and let go"() {
    const p = await launcher({ up: true });
    await p.go("widgets");
    const pick = (name) => p.click(p.$("wd-list").querySelectorAll(".wd-pick").find((b) => b.querySelector(".wd-name").textContent === name));
    const frames = () => p.$("wd-settings").children.filter((f) => !f.classList.contains("gone"));
    await pick("Meter");
    assert.deepEqual(frames().map((f) => f.src), ["settings.html?frame=meter"]);
    p.calls.length = 0;
    const page = await p.load(frames()[0]);
    assert.deepEqual([page.shown, page.part], [true, true]);
    assert.equal(p.sent("page_ready").length, 0, "it's no page of the app's");
    // The settings page itself can be there too: each is told of its own.
    await p.go("settings");
    const settings = await p.load(p.frame("settings"));
    assert.deepEqual([page.told, settings.shown, settings.part], [[[false, false]], true, false]);
    await p.go("widgets");
    assert.deepEqual([page.told.at(-1)[0], settings.told.at(-1)[0]], [true, false]);
    // Left, its frame stays only as long as a last change takes to be saved.
    await p.go("home");
    await p.wait(2500);
    assert.equal(frames().length, 0);
    await p.go("widgets");
    assert.equal(frames().length, 1, "and is there again with the page");
    await pick("Stagger bar");
    assert.deepEqual([frames().length, p.$("wd-none").hidden], [0, false]);
  },

  // ---- what it's written with

  "the styles the page can't do without"() {
    const css = read("shell.css").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.match(css, /\.page\.away \{ visibility: hidden; \}/);
    assert.match(css, /\.glass-panels \.g \{ backdrop-filter: blur\(18px\) saturate\(140%\); \}/);
    assert.match(read("shell.html"), /<div id="win" class="glass-panels">/);
    assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.enter \.g, \.enter \.rise \{ animation: none; \}/);
    for (const f of ["shell.css", "shellpages.css", "inshell.css"]) {
      // Held by "both" or "forwards", an animation that has ended keeps the page's fixed
      // pop-ups to the block that rose.
      for (const [, a] of read(f).matchAll(/animation: ((?:rise|page-rise)[^;]*);/g)) assert.match(a, /backwards$/, f);
    }
    // Folded, the button that stops the overlay has its sign: a dot alone looks like a light.
    // (.label is what goes.)
    const button = read("shell.html").match(/<button id="card-toggle"[\s\S]*?<\/button>/)[0];
    assert.match(button, /<svg class="play"[\s\S]*<svg class="stop"/);
    // The menu's two widths, as the page is given its own ahead of them.
    assert.match(css, /#rail \{[^}]*width: 224px/);
    assert.match(css, /\.shut #rail \{ width: 68px; \}/);
    assert.match(read("shell.js"), /RAIL_WIDTHS = \[224, 68\]/);
  },

  "nothing in the markup that the content policy refuses"() {
    for (const f of ["shell.html", ...FRAMED.map((n) => `${n}.html`)]) {
      const html = read(f).replace(/<!--[\s\S]*?-->/g, "");
      assert.ok(!/\sstyle=|<style|\son\w+=/.test(html), f);
      assert.ok([...html.matchAll(/<script([^>]*)>([^<]*)/g)].every((m) => m[1].includes("src=") && !m[2].trim()), f);
    }
    for (const f of ["shell.js", "inshell.js"]) assert.ok(!/innerHTML|insertAdjacentHTML|\bfetch\(|setAttribute\("style"/.test(read(f).replace(/\/\/.*/g, "")), f);
  },

  "every page in a frame loads the adapter before any other script"() {
    for (const f of FRAMED) assert.equal(read(`${f}.html`).match(/<script src="([^"]+)"/)[1], "inshell.js", f);
  },

  // ---- inshell.js

  "in a window of its own the adapter does nothing at all"() {
    for (const parent of ["itself", "another page", "a stranger's page"]) {
      const app = { made: "up" };
      const touched = [];
      const untouched = new Proxy({}, { get: (_, k) => touched.push(k), defineProperty: (_, k) => touched.push(k), set: (_, k) => touched.push(k) });
      const context = { document: untouched, location: untouched, __TAURI__: app, addEventListener: () => touched.push("listener") };
      context.window = context;
      context.parent = parent === "itself" ? context : parent === "another page" ? { __TAURI__: {} } : { get GCShell() { throw new Error("refused"); } };
      const before = Object.keys(context).sort();
      vm.runInNewContext(read("inshell.js"), context);
      assert.deepEqual(touched, [], parent);
      assert.equal(context.__TAURI__, app);
      assert.deepEqual(Object.keys(context).sort(), before);
    }
  },

  async "in the launcher a page's Esc and close go back, and it's told of being shown and left"() {
    const f = await framed("history.html", ["window.js", "panel.js"]);
    f.close.fire("click");
    f.pin.fire("click");
    f.key("Escape");
    await flush();
    assert.deepEqual([f.real, f.backs()], [[], 2]);
    assert.ok(f.root.classList.contains("in-shell"));
    assert.equal(f.head.children[0].href, "inshell.css");
    assert.deepEqual(f.ready, []);
    await f.load();
    assert.deepEqual(f.ready, [null]);
    assert.ok(f.root.classList.contains("enter"), "its blocks rise as it comes in");
    const own = f.context.__TAURI__.window.getCurrentWindow();
    assert.deepEqual([f.document.hidden, f.document.visibilityState, await own.isVisible(), f.seen], [false, "visible", true, []]);
    // Left: what's typed in is left first, then the page is told, as when a window goes.
    f.runTimers();
    assert.ok(!f.root.classList.contains("enter"));
    f.document.activeElement = { blur: () => f.seen.push("field left") };
    f.tell(false);
    f.tell(false);
    assert.deepEqual([f.document.hidden, f.document.visibilityState, await own.isVisible(), f.seen.splice(0)], [true, "hidden", false, ["field left", "visibilitychange", "blur"]]);
    // Not from a page that isn't shown.
    await own.hide();
    assert.equal(f.backs(), 2);
    f.document.activeElement = null;
    f.tell(true, false);
    assert.ok(!f.root.classList.contains("enter"), "brought back with the window, it's just there");
    f.runTimers();
    assert.deepEqual(f.seen.splice(0), ["visibilitychange", "focus"]);
    f.tell(false);
    f.tell(true, true);
    assert.ok(f.root.classList.contains("enter"), "turned to, it comes in");
  },

  async "what goes wrong in a page is said once: with its being ready, or on its own if it comes later"() {
    const broken = { type: "unhandledrejection", reason: new Error("made up") };
    const thrown = { type: "error", message: "also made up", filename: "tauri://x/history.js", lineno: 7 };
    // While it loads.
    let f = await framed("history.html", []);
    f.context.dispatchEvent({ type: "error", message: "ResizeObserver loop completed with undelivered notifications." });
    f.context.dispatchEvent(thrown);
    f.context.dispatchEvent(broken);
    assert.deepEqual(f.late, []);
    await f.load();
    assert.deepEqual([f.ready, f.late], [["also made up (history.js:7)"], []]);
    f.context.dispatchEvent(broken);
    assert.deepEqual(f.late, []);
    // After it: what it reads once it has loaded.
    f = await framed("history.html", []);
    await f.load();
    f.context.dispatchEvent({ type: "error", message: "ResizeObserver loop completed with undelivered notifications." });
    assert.deepEqual([f.ready, f.late], [[null], []]);
    f.context.dispatchEvent(broken);
    f.context.dispatchEvent(thrown);
    assert.deepEqual([f.ready, f.late], [[null], ["unanswered: made up"]]);
    // The launcher passes it on by the frame's number, and says its own; the keys stay put.
    const p = await launcher({ up: true });
    await p.go("history");
    const frame = p.frame("history");
    await p.load(frame);
    const given = frame.contentWindow.given;
    p.calls.length = 0;
    p.shell.wrong(frame.contentWindow, "it came to nothing");
    p.shell.wrong({}, "from a frame that's gone");
    for (const fn of p.windowOn.unhandledrejection) fn({ type: "unhandledrejection", reason: "no" });
    assert.deepEqual(p.sent("page_ready"), [{ page: "history", load: 1, problem: "it came to nothing" }, { page: "home", load: 0, problem: "unanswered: no" }]);
    assert.equal(frame.contentWindow.given, given);
  },

  async "Esc held down is one step back"() {
    const f = await framed("history.html", ["window.js", "panel.js"]);
    f.key("Escape");
    for (let i = 0; i < 20; i += 1) f.key("Escape", true);
    f.key("a", true);
    await flush();
    assert.equal(f.backs(), 1);
  },

  async "what a page does every so often stands still while it's left"() {
    const f = await framed("history.html", []);
    const { setInterval, clearInterval } = f.context;
    const did = [];
    const poll = setInterval((what) => did.push(what), 2000, "poll");
    const other = setInterval(() => did.push("other"), 500);
    const tick = () => { for (const { fn } of f.every.values()) fn(); return did.splice(0); };
    assert.deepEqual([[...f.every.values()].map((t) => t.ms), tick()], [[2000, 500], ["poll", "other"]]);
    f.tell(false);
    assert.equal(f.every.size, 0);
    // One stopped, and one begun, while it's away.
    clearInterval(other);
    setInterval(() => did.push("late"), 700);
    assert.equal(f.every.size, 0);
    f.tell(true, true);
    assert.deepEqual(tick(), ["poll", "late"]);
    clearInterval(poll);
    assert.deepEqual(tick(), ["late"]);
  },

  async "a lookup refused as its page was left is asked again once the page shows, and nothing else is"() {
    const f = await framed("inspect.html", []);
    const { invoke } = f.context.__TAURI__.core;
    assert.deepEqual(await invoke("appearance"), APPEARANCE(), "the app's commands are the launcher's own");
    f.refusing = "this page isn't showing";
    f.tell(false);
    let got = null;
    const asked = f.asked.length;
    invoke("inspect_piece", { slot: 3 }).then((v) => (got = [v]));
    await flush();
    f.runTimers();
    await flush();
    assert.deepEqual([got, f.asked.length - asked], [null, 1], "not while it's away");
    f.refusing = null;
    f.tell(true, true);
    await flush();
    assert.deepEqual([got, f.asked.slice(asked)], [[null], [["inspect_piece", { slot: 3 }], ["inspect_piece", { slot: 3 }]]]);
    // One the page has let go of meanwhile isn't asked again; it hears of the refusal.
    f.refusing = "this page isn't showing";
    f.tell(false);
    for (const wanted of [false, true]) {
      const from = f.asked.length;
      let said = "nothing yet";
      invoke("inspect_piece", { slot: 5 }, { wanted: () => wanted }).then(() => (said = "answered"), (e) => (said = e));
      await flush();
      f.refusing = null;
      f.tell(true, true);
      await flush();
      assert.deepEqual([said, f.asked.length - from], wanted ? ["answered", 2] : ["this page isn't showing", 1]);
      f.refusing = "this page isn't showing";
      f.tell(false);
    }
    f.tell(true, true);
    f.runTimers();
    f.asked.splice(asked + 2);
    // Refused though it was shown again by then: a moment later, and not for ever.
    f.refusing = "this page isn't showing";
    let wrong = null;
    invoke("inspect_piece", { slot: 4 }).catch((e) => (wrong = e));
    for (let i = 0; i < 9; i += 1) { await flush(); f.runTimers(); }
    await flush();
    assert.deepEqual([wrong, f.asked.length - asked - 2], ["this page isn't showing", 5]);
    // Any other answer is the page's to say.
    f.refusing = "no such character";
    const at = f.asked.length;
    await assert.rejects(() => invoke("inspect_lookup", { name: "Nobody" }).catch((e) => { throw new Error(e); }), /no such character/);
    assert.equal(f.asked.length, at + 1);
  },

  async "a page knows which of its two homes it's in, and says there what it's on"() {
    const done = [];
    const offers = { popped: true, say: (text) => done.push(["say", text]), title: (w, text) => done.push(["title", w === f.context.window, text]) };
    const f = await framed("inspect.html", [], { offers });
    const { GCInShell } = f.context;
    assert.deepEqual([GCInShell.popped, f.root.classList.contains("in-shell"), f.root.classList.contains("popped")], [true, true, true]);
    GCInShell.say("made up");
    GCInShell.title("Testname");
    f.keep();
    GCInShell.keep(() => done.push(["kept"]));
    f.keep();
    // (Left, it has nothing to say in a strip that's another page's.)
    f.tell(false);
    GCInShell.say("too late");
    assert.deepEqual(done, [["say", "made up"], ["title", true, "Testname"], ["kept"]]);
    // In the launcher it isn't; and one without these ways takes it all in silence.
    const g = await framed("inspect.html", []);
    assert.deepEqual([g.context.GCInShell.popped, g.root.classList.contains("in-shell"), g.root.classList.contains("popped")], [false, true, false]);
    g.context.GCInShell.say("made up");
    g.context.GCInShell.title("Testname");
    g.context.GCInShell.keep(() => {});
    assert.equal(g.context.GCInShell.settings, null);
    const p = await launcher({ up: true });
    assert.equal(p.shell.popped, false);
    p.shell.say("made up");
    p.shell.title({}, "Testname");
    assert.equal(p.$("strip-said").textContent, "made up");
  },

  async "a page takes the launcher's colours, and its own listeners are run again for new ones"() {
    const f = await framed("history.html", ["theme.js", "window.js", "panel.js"]);
    await f.load();
    assert.equal(f.root.props["--accent-fill"], "#ee679a", "what the app answers is dressed as it's put on");
    f.fill = "#d68310";
    f.redress({ ...APPEARANCE() });
    assert.equal(f.root.props["--accent-fill"], "#d68310");
    assert.deepEqual(f.dressed.map((a) => a.fill_color), ["theme", "theme"], "always from the saved one");
  },

  async "a widget's settings go back with Esc, unless it closes something in them"() {
    const f = await framed("barsettings.html", [], { part: true });
    f.expanded = true;
    f.key("Escape");
    assert.equal(f.backs(), 0);
    f.expanded = false;
    f.key("Escape");
    f.key("a");
    await flush();
    assert.equal(f.backs(), 1);
  },

  async "the first error as a page loads is said when it's ready"() {
    const f = await framed("history.html", []);
    for (const message of ["x is not defined", "another"]) for (const fn of f.windowOn.error) fn({ message, filename: "http://tauri.localhost/history.js", lineno: 7 });
    await f.load();
    assert.deepEqual(f.ready, ["x is not defined (history.js:7)"]);
  },
});

// A page in a frame, as far as inshell.js and the scripts shared by the pages see one.
var shellOwn;
// `offers`: what its parent has besides, as a newer launcher or a window of the page's own.
async function framed(name, scripts, { part = false, offers = {} } = {}) {
  const f = { real: [], asked: [], refusing: null, every: new Map(), made: 0, ready: [], late: [], seen: [], dressed: [], fill: "#ee679a", expanded: false, windowOn: {}, first: [] };
  let backs = 0;
  f.backs = () => backs;
  const launcherWindow = new Proxy({}, { get: (_, k) => (...a) => (f.real.push([k, ...a]), Promise.resolve()) });
  f.app = Object.freeze({ core: Object.freeze({ invoke: (cmd, args) => (f.asked.push([cmd, args]), f.refusing ? Promise.reject(f.refusing) : Promise.resolve(cmd === "appearance" ? APPEARANCE() : null)) }), event: Object.freeze({ listen: () => Promise.resolve(() => {}) }), window: Object.freeze({ getCurrentWindow: () => launcherWindow }) });
  const doc = { on: {} };
  f.root = new Node("html", doc);
  f.head = new Node("head", doc);
  f.close = new Node("button", doc);
  f.pin = new Node("button", doc);
  f.root.style.removeProperty = (k) => delete f.root.props[k];
  const keys = [];
  const timers = [];
  let turning = [];
  f.document = {
    documentElement: f.root, head: f.head, body: new Node("body", doc), activeElement: null,
    createElement: (t) => new Node(t, doc),
    getElementById: (id) => ({ close: f.close, pin: f.pin })[id] || null,
    querySelector: () => (f.expanded ? {} : null),
    addEventListener: (type, fn) => (type === "keydown" ? keys.push(fn) : type === "visibilitychange" && turning.push(fn)),
    removeEventListener: (type, gone) => (turning = turning.filter((fn) => fn !== gone)),
    dispatchEvent: (e) => { f.seen.push(e.type); for (const fn of turning) fn(e); },
  };
  f.context = {
    document: f.document, location: { pathname: `/${name}`, search: "" }, Event: class { constructor(type) { this.type = type; } },
    Promise, console,
    setTimeout: (fn) => timers.push(fn),
    clearTimeout: (n) => delete timers[n - 1],
    setInterval: (fn, ms) => (f.every.set(f.every.size + 100 + f.made++, { fn, ms }), [...f.every.keys()].at(-1)),
    clearInterval: (n) => f.every.delete(n),
    addEventListener: (type, fn, capture) => (type === "keydown" && capture ? f.first : (f.windowOn[type] = f.windowOn[type] || [])).push(fn),
    dispatchEvent: (e) => { f.seen.push(e.type); for (const fn of f.windowOn[e.type] || []) fn(e); },
    applyAppearance() {},
    parent: {
      GCShell: {
        app: f.app,
        ...offers,
        join(w, tell, redress, keep) {
          assert.ok(w === f.context.window, "joined by its window");
          Object.assign(f, { tell, redress, keep });
          return { shown: true, part };
        },
        ready: (w, wrong) => f.ready.push(wrong),
        wrong: (w, what) => f.late.push(what),
        // (As the launcher itself tells one, below.)
        ...(({ counts, errorOf }) => ({ counts, errorOf }))((shellOwn ||= (await launcher()).shell)),
        back: () => ((backs += 1), Promise.resolve()),
        dress: (a) => (f.dressed.push(a), { ...a, fill_color: f.fill }),
        listen: (w, event, fn) => f.app.event.listen(event, fn),
      },
    },
  };
  vm.createContext(f.context);
  f.context.window = vm.runInContext("globalThis", f.context);
  // The page's own scripts, as they are, after it.
  for (const s of ["inshell.js", ...scripts]) vm.runInContext(read(s), f.context, { filename: s });
  f.key = (key, repeat = false) => {
    let stopped = false;
    const e = { key, repeat, defaultPrevented: false, preventDefault: () => (e.defaultPrevented = true), stopImmediatePropagation: () => (stopped = true) };
    for (const fn of [...f.first, ...keys, ...(f.windowOn.keydown || [])]) if (!stopped) fn(e);
  };
  f.load = async () => {
    for (const fn of f.windowOn.load || []) fn();
    await flush();
  };
  f.runTimers = () => { for (const fn of timers.splice(0)) if (fn) fn(); };
  return f;
}
