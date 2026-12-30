// The way back inside a page (ui/inshell.js: step, stepBack, noSteps, oneStep), through the
// launcher and a window of the page's own as they are; Inspect's steps by it (someone clicked in
// the ranking, and back to it as it was); and when Inspect opens on your own character, and its
// button for them. Made-up characters only.
// node crates/glass-cannon/ui-tests/inspectsteps.test.mjs (exits non-zero on a failure).

import vm from "node:vm";
import assert from "node:assert/strict";
import { flush, launcher, read, run } from "./shellpage.mjs";
import { popout } from "./popoutpage.mjs";
import { ALT, ME, inspect, world } from "./inspectpage.mjs";

// The launcher on Inspect, with its page.
async function open(more = {}, from = "home") {
  const w = world(more);
  const p = await launcher({ up: true });
  if (from !== "home") await turn(p, from);
  await p.go("inspect");
  return { w, p, i: await inspect(p, w) };
}
// To another page, which loads.
async function turn(p, to) {
  await p.go(to);
  if (p.framed().includes(to) && !p.app.ready.has(to)) await p.load(p.frame(to));
}
const arrow = (p) => !p.$("back").hidden;

// A bare page in a frame, with ui/inshell.js: what it has of its home, and what it took back.
async function bare(host, frame) {
  const did = [];
  const win = frame.contentWindow;
  const on = {};
  const root = { classList: { contains: () => false, add() {}, remove() {}, toggle() {} }, style: {}, offsetWidth: 1 };
  Object.assign(win, {
    console, parent: host.context, location: { pathname: "/history.html" }, Event: class { constructor(type) { this.type = type; } },
    document: { documentElement: root, head: { append() {} }, body: null, activeElement: null, createElement: () => ({}), addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
    setInterval: () => 1, clearInterval() {}, setTimeout: (fn, ms = 0) => (ms ? 0 : setImmediate(fn)), clearTimeout() {}, dispatchEvent() {},
    addEventListener: (type, fn) => (on[type] ||= []).push(fn),
  });
  vm.createContext(win);
  win.window = frame.contentWindow = vm.runInContext("globalThis", win);
  const load = async () => {
    vm.runInContext(read("inshell.js"), win, { filename: "inshell.js" });
    for (const fn of on.load.splice(0)) fn();
    await flush();
    return win.GCInShell;
  };
  return { did, load, home: await load(), undo: (what) => () => did.push(what) };
}

await run({
  // ---- a page and its home

  async "steps taken in a page are taken back in order, the last first, and only then is the page left"() {
    const p = await launcher({ up: true });
    await p.go("history");
    const b = await bare(p, p.frame("history"));
    for (const what of ["one", "two", "three"]) b.home.step(b.undo(what));
    await p.click("back");
    await p.key(null, "Escape");
    p.shell.back();
    assert.deepEqual([b.did, p.sent("page_back"), p.app.page], [["three", "two", "one"], [], "history"]);
    assert.ok(arrow(p), "the page before is left to go to");
    await p.click("back");
    assert.deepEqual([b.did.length, p.app.page, arrow(p)], [3, "home", false]);
  },

  async "the arrow is there for a page's own step where there's no page before, and goes with it"() {
    const p = await launcher({ up: true, page: "history" });
    const b = await bare(p, p.frame("history"));
    assert.ok(!arrow(p));
    b.home.step(b.undo("one"));
    assert.ok(arrow(p));
    p.$("back").focus();
    const given = p.frame("history").contentWindow.given;
    await p.click("back");
    assert.deepEqual([b.did, arrow(p)], [["one"], false]);
    assert.ok(p.frame("history").contentWindow.given > given, "the keys go on in the page, not on a button that's gone");
    await p.key(null, "Escape");
    assert.deepEqual([b.did, p.app.page], [["one"], "history"], "with none left it's the app's to say: nowhere to go");
  },

  async "a page's steps are its own: another page has none of them, and they're there as you come back"() {
    const p = await launcher({ up: true });
    await p.go("history");
    const b = await bare(p, p.frame("history"));
    b.home.step(b.undo("one"));
    await turn(p, "market");
    await p.click("back");
    assert.deepEqual([p.app.page, b.did], ["history", []]);
    await p.click("back");
    assert.deepEqual([p.app.page, b.did], ["history", ["one"]]);
  },

  async "loaded again a page has no steps, nor has it when its frame was let go"() {
    const p = await launcher({ up: true, page: "history" });
    const b = await bare(p, p.frame("history"));
    b.home.step(b.undo("one"));
    assert.ok(arrow(p));
    await b.load();
    assert.ok(!arrow(p), "loaded again");
    (await b.load()).step(b.undo("two"));
    assert.ok(arrow(p));
    for (const to of ["market", "legions", "battles", "collection"]) await turn(p, to);
    assert.ok(!p.framed().includes("history"));
    await p.go("history");
    await p.load(p.frame("history"));
    await p.click("back");
    assert.deepEqual([p.app.page, b.did], ["collection", []]);
  },

  async "none left by the page itself, one at most by another's way of it, and not without end"() {
    const p = await launcher({ up: true, page: "history" });
    const b = await bare(p, p.frame("history"));
    assert.equal(b.home.stepBack(), false);
    b.home.step(b.undo("one"));
    assert.equal(b.home.stepBack(), true);
    assert.deepEqual([b.did.splice(0), arrow(p)], [["one"], false]);
    b.home.step(b.undo("two"));
    b.home.noSteps();
    assert.ok(!arrow(p));
    // (A list and what's opened from it: said at every drawing.)
    for (const what of ["a", "b", "c"]) b.home.oneStep(b.undo(what));
    await p.click("back");
    assert.deepEqual([b.did.splice(0), arrow(p)], [["c"], false]);
    b.home.oneStep(b.undo("d"));
    b.home.oneStep(null);
    assert.ok(!arrow(p));
    for (let n = 0; n < 25; n++) b.home.step(b.undo(n));
    while (b.home.stepBack());
    assert.deepEqual([b.did.length, b.did.at(-1)], [20, 5]);
  },

  async "in a window of its own the same: an arrow while there's a step, and never the window"() {
    const p = await launcher({ up: true });
    await p.go("history");
    await p.click("pop");
    const w = await popout(p, "pop-history");
    const b = await bare(w, w.frame());
    assert.ok(w.$("back").hidden);
    b.home.step(b.undo("one"));
    b.home.step(b.undo("two"));
    assert.ok(!w.$("back").hidden && !arrow(p), "and not in the launcher");
    await w.click("back");
    w.shell.back();
    assert.deepEqual([b.did, w.$("back").hidden], [["two", "one"], true]);
    w.shell.back();
    assert.deepEqual([b.did.length, w.window], [2, []]);
  },

  // ---- Inspect

  async "from the ranking to someone, and back: the list as it was, and then out of the page"() {
    for (const by of ["the arrow", "Esc"]) {
      const { w, p, i } = await open({}, "history");
      const back = async () => { if (by === "Esc") await i.esc(i.doc.body); else await p.click("back"); };
      await i.click("#find");
      await i.click('[data-key="class-Chanter"]');
      await i.click('[data-key="next"]');
      await i.click('[data-key="by-gear"]');
      i.$("fd-list").scrollTop = 340;
      const list = i.text("fd-list");
      const asked = w.lists.length;
      await i.click('[data-look="RankedC2"]');
      assert.deepEqual([i.at(), p.app.page], ["RankedC2", "inspect"], by);
      i.$("fd-list").scrollTop = 0;
      await back();
      assert.deepEqual([p.app.page, i.at(), i.text("fd-list") === list, i.$("fd-list").scrollTop, i.$("server").value, i.$("find").getAttribute("aria-pressed")], ["inspect", "list Testholm, Chanters200 ranked, the top 6 shown", true, 340, "2503", "true"], by);
      assert.equal(w.lists.length, asked, "and nothing asked for it");
      assert.deepEqual([w.on.launcher, i.$("name").value], [undefined, ""], "nobody's under it, as before");
      await back();
      assert.equal(i.at(), "Nobody looked up yet", by);
      assert.equal(p.app.page, "inspect");
      await back();
      assert.equal(p.app.page, "history", by);
    }
  },

  async "another list since doesn't take the first one's place"() {
    const { p, i } = await open();
    await i.click("#find");
    await i.click('[data-look="RankedA1"]');
    await i.click("#find");
    i.$("server").value = "2504";
    i.$("server").fire("change");
    await i.click('[data-key="class-Gladiator"]');
    await i.click('[data-look="RankedB1"]');
    const seen = [];
    for (let n = 0; n < 4; n++) {
      await p.click("back");
      seen.push(i.at());
    }
    assert.deepEqual(seen, ["list Testmere, Gladiators200 ranked, the top 3 shown", "RankedA1", "list Testholm, all classes200 ranked, the top 3 shown", "Nobody looked up yet"]);
    assert.equal(i.$("server").value, "2503");
  },

  async "each way to someone else in the page is a step: a search, your group, a favourite, yourself"() {
    const { w, p, i } = await open();
    await i.search("Testchanter");
    await i.click('#party [data-look="Seliane"]');
    await i.click('#favs [data-look="Brannoc"]');
    await i.click("#mine");
    // (The same one again is none, whatever the letters; nor is asking again.)
    await i.search(ME.name.toLowerCase());
    await i.click("#again");
    assert.equal(i.at().toLowerCase(), "myrrine");
    const seen = [];
    while (arrow(p) && p.app.page === "inspect" && seen.length < 9) {
      await p.click("back");
      if (p.app.page === "inspect") seen.push([i.at(), w.on.launcher && w.on.launcher.who.name]);
    }
    assert.deepEqual(seen, [["Brannoc", "Brannoc"], ["Seliane", "Seliane"], ["Testchanter", "Testchanter"], ["Nobody looked up yet", undefined]]);
    assert.equal(p.app.page, "home");
  },

  async "the ranking shut by its own button is that step taken back"() {
    const { p, i } = await open();
    await i.search("Testchanter");
    const looks = () => i.calls.filter(([c]) => c === "inspect_lookup").length;
    await i.click('[data-tab="upgrades"]');
    await i.click("#find");
    const asked = looks();
    await i.click("#find");
    assert.deepEqual([i.at(), i.has("tab"), looks()], ["Testchanter", "upgrades", asked], "they were there all along");
    await p.click("back");
    assert.equal(i.at(), "Nobody looked up yet");
    await p.click("back");
    assert.equal(p.app.page, "home");
  },

  async "back to the list and it's shut: who it was opened over is there again, read anew"() {
    const { w, p, i } = await open();
    await i.search("Testchanter");
    await i.click("#find");
    await i.click('[data-look="RankedB1"]');
    await p.click("back");
    assert.equal(w.on.launcher.who.name, "Testchanter", "the app has it as the list has: over them");
    assert.match(i.find('[data-key="vs-RankedB1"]').title, /^Compare Testchanter with/);
    await i.click("#find");
    assert.equal(i.at(), "Testchanter");
  },

  async "a comparison from the list, and a swap: back undoes each"() {
    const { p, i } = await open();
    await i.search("Testchanter");
    await i.click("#find");
    await i.click('[data-key="vs-RankedB1"]');
    assert.deepEqual([i.has("tab"), i.has("other.name"), i.has("character.name")], ["compare", "RankedB1", "Testchanter"]);
    await i.has("compareSwap()");
    await flush();
    assert.deepEqual([i.has("character.name"), i.has("other.name")], ["RankedB1", "Testchanter"]);
    await p.click("back");
    assert.deepEqual([i.has("character.name"), i.has("other.name"), i.has("tab")], ["Testchanter", "RankedB1", "compare"]);
    await p.click("back");
    assert.match(i.at(), /^list /);
    // From a list stepped back to from someone else: the one it's over is read first.
    await i.click('[data-look="RankedC1"]');
    await p.click("back");
    await i.click('[data-key="vs-RankedA1"]');
    assert.deepEqual([i.has("drawn.name"), i.has("other.name"), i.has("tab")], ["Testchanter", "RankedA1", "compare"]);
    await p.click("back");
    await p.click("back");
    assert.deepEqual([i.at(), i.has("tab")], ["Testchanter", "sheet"]);
  },

  async "back before the one picked has come, or when they couldn't be read: whoever was under the list is"() {
    // What's really up, and not only whom the page thinks it's on.
    const up = (i) => [i.at(), i.$("name").value, i.$("view").classList.contains("in-loading"), i.$("again").hidden, i.has("busy")];
    const them = ["Testchanter", "Testchanter", false, false, false];
    const late = { down: (w) => (w.down = true), slow: (w) => (w.slow = true) };
    for (const [how, make] of Object.entries(late)) {
      for (const pick of ['[data-look="RankedB1"]', "#again"]) {
        const { w, p, i } = await open();
        const list = async () => {
          await i.search("Testchanter");
          await i.click("#find");
          make(w);
          await i.click(pick);
          w.down = w.slow = false;
          await p.click("back");
          assert.match(i.at(), /^list /);
        };
        const said = `${how}, ${pick}`;
        await list();
        await p.click("back");
        // (Asked for again, they're up meanwhile, and it's them that are waited for.)
        assert.deepEqual(up(i), how === "slow" && pick === "#again" ? ["Testchanter", "Testchanter", false, true, true] : them, said);
        await w.late();
        assert.deepEqual([up(i), w.on.launcher.who.name], [them, "Testchanter"], `${said}: and once it's answered`);
        await list();
        await i.click('[data-key="vs-RankedA1"]');
        await w.late();
        assert.deepEqual([up(i), i.has("tab"), i.has("other.name")], [them, "compare", "RankedA1"], `${said}: and set beside one of the list`);
      }
    }
    // Asked for again, and that failing under the list: read once more for a comparison.
    const { w: fails, p: q, i: under } = await open();
    await under.search("Testchanter");
    await under.click("#find");
    fails.slow = fails.down = true;
    fails.answers.inspect_lookup = ((was) => async (...a) => {
      const slow = fails.slow;
      if (slow) await new Promise((ok) => fails.held.push(ok));
      return was(...a);
    })(fails.answers.inspect_lookup);
    await under.click("#again");
    await q.click("back");
    await fails.late();
    fails.down = false;
    assert.match(under.at(), /^list /);
    await under.click('[data-key="vs-RankedA1"]');
    assert.deepEqual([up(under), under.has("tab"), under.has("other.name")], [them, "compare", "RankedA1"]);
    // Yourself, opened on, the same.
    const { w, p, i } = await open({ own: true });
    await i.click("#find");
    w.slow = true;
    await i.click('[data-look="RankedB1"]');
    w.slow = false;
    await p.click("back");
    await p.click("back");
    await w.late();
    assert.deepEqual(up(i), ["Myrrine", "Myrrine", false, false, false]);
  },

  async "back from a comparison that's still asked for, or failed: the one before it, and it stays"() {
    const beside = (i) => [i.at(), i.has("tab"), i.has("other && other.name"), i.has("otherBusy"), i.has("otherError")];
    for (const how of ["slow", "down"]) {
      const { w, p, i } = await open();
      await i.search("Testchanter");
      await i.click('[data-tab="compare"]');
      await i.has('compareWith("Seliane", 2503)');
      await flush();
      await i.click("#find");
      w[how] = true;
      await i.click('[data-key="vs-RankedB1"]');
      w.slow = w.down = false;
      await p.click("back");
      await p.click("back");
      assert.deepEqual(beside(i), ["Testchanter", "compare", "Seliane", "", ""], how);
      await w.late();
      assert.deepEqual(beside(i), ["Testchanter", "compare", "Seliane", "", ""], `${how}: and once it's answered`);
    }
    // One asked for before the list was opened isn't the list's to drop.
    const { w, p, i } = await open();
    await i.search("Testchanter");
    await i.click('[data-tab="compare"]');
    w.slow = true;
    i.has('compareWith("Seliane", 2503)');
    await i.click("#find");
    await p.click("back");
    assert.equal(i.has("otherBusy"), "Seliane");
    await w.late();
    assert.deepEqual(beside(i), ["Testchanter", "compare", "Seliane", "", ""]);
  },

  async "back to the list, the keys go on from the row that was picked"() {
    const { p, i } = await open();
    const picked = async (more = () => {}) => {
      await i.click('[data-look="RankedB1"]');
      // (A browser takes them off what's hidden.)
      i.doc.activeElement = i.doc.body;
      more();
    };
    const on = () => i.doc.activeElement.dataset.key || i.doc.activeElement.id || i.doc.activeElement.tag;
    await i.click("#find");
    await picked();
    await i.esc(i.doc.body);
    assert.equal(on(), "name-RankedB1");
    // On something of the character's, hidden with them; on something that's still there; and
    // on the launcher's own arrow, which is to keep them.
    await picked(() => i.$("view").focus());
    await i.esc(i.doc.body);
    assert.equal(on(), "name-RankedB1");
    await picked(() => i.$("mine").focus());
    await i.esc(i.doc.body);
    assert.equal(on(), "mine");
    await picked(() => (i.doc.hasFocus = () => false));
    await p.click("back");
    assert.deepEqual([i.at().slice(0, 5), on()], ["list ", "body"]);
  },

  async "come to from another page on someone: back is there, whatever was done here before"() {
    const { w, p, i } = await open();
    await i.click("#find");
    await i.click('[data-look="RankedB1"]');
    await turn(p, "legions");
    w.on.launcher = { who: { name: "Seliane", server: 2503 }, yours: false };
    await p.asks("launcher", [])("open_inspect", { name: "Seliane", server: 2503, hint: null });
    await flush();
    assert.deepEqual([p.app.page, i.at()], ["inspect", "Seliane"]);
    await p.click("back");
    assert.equal(p.app.page, "legions");
  },

  async "lookups turned off, there's nobody to go back to"() {
    const { w, p, i } = await open();
    await i.search("Testchanter");
    await i.search("Seliane");
    w.enabled = false;
    await p.emit("inspect-changed", false);
    assert.equal(i.at(), "Character lookups are off");
    await p.click("back");
    assert.equal(p.app.page, "home");
  },

  async "the character search turned off shuts the list, and leaves no dead step"() {
    const { w, p, i } = await open();
    await i.search("Testchanter");
    await i.click("#find");
    w.search = false;
    await p.emit("search-changed", false);
    assert.equal(i.at(), "Testchanter");
    await p.click("back");
    assert.equal(i.at(), "Nobody looked up yet");
  },

  async "nor is a list gone back to that's off since: on to what it was opened over"() {
    const { w, p, i } = await open();
    await i.search("Testchanter");
    await i.click("#find");
    await i.click('[data-look="RankedB1"]');
    w.search = false;
    await p.emit("search-changed", false);
    assert.equal(i.at(), "RankedB1");
    await p.click("back");
    assert.deepEqual([i.at(), i.$("finder").hidden, w.on.launcher.who.name], ["Testchanter", true, "Testchanter"]);
    await p.click("back");
    assert.equal(i.at(), "Nobody looked up yet");
    await p.click("back");
    assert.equal(p.app.page, "home");
    // (The step it was opened by gone with the oldest: who was under it, without it.)
    const q = await open();
    await q.i.search("Testchanter");
    await q.i.click("#find");
    await q.i.click('[data-look="RankedA1"]');
    for (let n = 0; n < 19; n++) await q.i.search(`Test${"abcdefghijklmnopqrs"[n]}`);
    q.w.search = false;
    await q.p.emit("search-changed", false);
    for (let n = 0; n < 20; n++) await q.p.click("back");
    assert.deepEqual([q.p.app.page, q.i.at(), q.i.$("finder").hidden, arrow(q.p)], ["inspect", "Testchanter", true, true]);
    await q.p.click("back");
    assert.equal(q.p.app.page, "home");
  },

  async "in a window of its own Inspect steps back as in the launcher, and shows an arrow for it"() {
    const { w, p, i } = await open();
    await i.search("Testchanter");
    await p.click("pop");
    w.on["pop-inspect-1"] = w.on.launcher;
    const own = await popout(p, "pop-inspect-1");
    const o = await inspect(own, w);
    assert.deepEqual([o.at(), own.$("back").hidden], ["Testchanter", true]);
    await o.click("#find");
    await o.click('[data-look="RankedB1"]');
    assert.ok(!own.$("back").hidden);
    await own.click("back");
    assert.match(o.at(), /^list Testholm/);
    await o.esc(o.doc.body);
    assert.deepEqual([o.at(), own.$("back").hidden, w.on["pop-inspect-1"].who.name], ["Testchanter", true, "Testchanter"]);
    await o.esc(o.doc.body);
    assert.deepEqual([o.at(), own.window], ["Testchanter", [["setTitle", "Glass Cannon: Inspect / Testchanter"], ["setTitle", "Glass Cannon: Inspect / RankedB1"], ["setTitle", "Glass Cannon: Inspect / Testchanter"]]]);
    assert.equal(i.at(), "Testchanter", "the launcher's stays as it was");
    // With the keys on its arrow, by a click on it, Esc is the same; and held down it's one.
    await o.search("Seliane");
    await o.search("Brannoc");
    const back = own.$("back");
    back.focus();
    await own.click("back");
    assert.deepEqual([o.at(), own.doc.activeElement.id], ["Seliane", "back"]);
    back.fire("keydown", { key: "Escape", repeat: true });
    await flush();
    assert.equal(o.at(), "Seliane");
    back.fire("keydown", { key: "Escape" });
    await flush();
    assert.deepEqual([o.at(), back.hidden, own.doc.activeElement === own.frame()], ["Testchanter", true, true]);
    const asked = own.window.length;
    back.fire("keydown", { key: "Escape" });
    await flush();
    assert.deepEqual([o.at(), own.window.length], ["Testchanter", asked], "and never the window");
  },

  // ---- your own character

  async "opened on yourself, with that setting: whichever way the page is come to"() {
    const on = { own: true };
    // The first time.
    let { w, p, i } = await open(on);
    assert.deepEqual([i.at(), w.looks], ["Myrrine", ["Myrrine"]]);
    await p.click("back");
    assert.equal(p.app.page, "home", "and that's no step");
    // Before the meter knew you: once it does, as you come back to the page that was kept…
    ({ w, p, i } = await open({ ...on, you: null }));
    assert.equal(i.at(), "The meter doesn't know your character yet");
    w.you = ME;
    await turn(p, "history");
    assert.deepEqual(w.looks, [], "nobody while it's away");
    await p.go("inspect");
    assert.equal(i.at(), "Myrrine");
    // …or as its window gets the keys again.
    ({ w, p, i } = await open({ ...on, you: null }));
    w.you = ME;
    await i.focus();
    assert.equal(i.at(), "Myrrine");
    // Turned on after the page was opened: by the menu, and by the way back.
    for (const by of ["menu", "back"]) {
      ({ w, p, i } = await open());
      await turn(p, "settings");
      w.own = true;
      await (by === "menu" ? p.go("inspect") : p.click("back"));
      assert.equal(i.at(), "Myrrine", by);
    }
    // Lookups off at first.
    ({ w, p, i } = await open({ ...on, enabled: false }));
    await turn(p, "settings");
    w.enabled = true;
    await p.emit("inspect-changed", true);
    await p.go("inspect");
    assert.equal(i.at(), "Myrrine");
    // The index down as it was opened: once more as you come back, not at every turn to it.
    ({ w, p, i } = await open({ ...on, down: true }));
    assert.equal(i.at(), "Couldn't look Myrrine up");
    await i.focus();
    assert.equal(w.looks.length, 1);
    w.down = false;
    await turn(p, "history");
    await p.go("inspect");
    assert.equal(i.at(), "Myrrine");
    // Another of yours by now.
    w.you = ALT;
    await i.focus();
    assert.equal(i.at(), "Myrrine", "not under your eyes");
    await turn(p, "history");
    await p.go("inspect");
    assert.equal(i.at(), "Kaelvar");
  },

  async "made anew by the way back, or put back from a window on nobody, it opens on you too"() {
    const { w, p } = await open();
    for (const to of ["history", "collection", "market"]) await turn(p, to);
    assert.ok(!p.framed().includes("inspect"));
    w.own = true;
    for (let n = 0; n < 3; n++) await p.click("back");
    assert.equal(p.app.page, "inspect");
    assert.equal((await inspect(p, w)).at(), "Myrrine");
    // On you as it was let go, and another of yours by now: on that one, at once.
    const a = await open({ own: true });
    for (const to of ["history", "collection", "market"]) await turn(a.p, to);
    assert.ok(!a.p.framed().includes("inspect"));
    a.w.you = ALT;
    await a.p.go("inspect");
    assert.equal((await inspect(a.p, a.w)).at(), "Kaelvar");
    // A window of its own stays on whom it was opened on, looked back at too.
    const o = await open({ own: true });
    await o.p.click("pop");
    o.w.on["pop-inspect-1"] = o.w.on.launcher;
    o.w.you = ALT;
    const own = await popout(o.p, "pop-inspect-1");
    const page = await inspect(own, o.w);
    assert.equal(page.at(), "Myrrine");
    for (const showing of [false, true]) await o.p.stand("pop-inspect-1", { showing });
    assert.equal(page.at(), "Myrrine");
    const q = await open();
    await q.p.click("pop");
    q.w.own = true;
    await q.p.asks("pop-inspect-1", [])("put_back", { carried: {}, show: true });
    await flush();
    assert.equal((await inspect(q.p, q.w)).at(), "Myrrine");
  },

  async "someone else's look that failed stays as you come back, with the name typed; back is before it"() {
    // (Mistyped, and one that was there and couldn't be read again.)
    for (const again of [false, true]) {
      const { w, p, i } = await open({ own: true });
      if (again) await i.search("Seliane");
      w.down = true;
      if (again) await i.click("#again");
      else await i.search("Selianne");
      w.down = false;
      const said = `Couldn't look ${again ? "Seliane" : "Selianne"} up`;
      await turn(p, "history");
      await p.go("inspect");
      assert.deepEqual([i.at(), i.$("name").value], [said, again ? "Seliane" : "Selianne"]);
      await p.click("back");
      assert.deepEqual([i.at(), p.app.page], ["Myrrine", "inspect"]);
    }
    // Your own that failed, and another of yours by now: on that one.
    const { w, p, i } = await open({ own: true, down: true });
    w.down = false;
    w.you = ALT;
    await turn(p, "history");
    await p.go("inspect");
    assert.equal(i.at(), "Kaelvar");
  },

  async "someone you looked up stays, and so does the ranking; with the setting off it's nobody"() {
    const { w, p, i } = await open({ own: true });
    await i.click('#party [data-look="Seliane"]');
    await turn(p, "history");
    await p.go("inspect");
    assert.equal(i.at(), "Seliane");
    const q = await open({ own: true, you: null });
    await q.i.click("#find");
    q.w.you = ME;
    await turn(q.p, "history");
    await q.p.go("inspect");
    assert.match(q.i.at(), /^list /);
    const off = await open();
    await off.i.focus();
    assert.deepEqual([off.i.at(), off.w.looks], ["Nobody looked up yet", []]);
  },

  async "My character: who that is on its tip, or why it's grey; only a click asks"() {
    const b = (i) => [i.$("mine").disabled, i.$("mine").title];
    const { w, p, i } = await open();
    assert.deepEqual([i.text("mine"), ...b(i)], ["My character", false, "Look your own character up: Myrrine"]);
    assert.ok(!i.$("mine").getAttribute("data-look"), "nor as the pointer rests on it");
    assert.deepEqual(w.looks, []);
    await i.search("Seliane");
    await i.click("#mine");
    assert.deepEqual([i.at(), w.looks, w.on.launcher.yours], ["Myrrine", ["Seliane", "Myrrine"], true]);
    await p.click("back");
    assert.equal(i.at(), "Seliane");
    // From the ranking, and back to it.
    await i.click("#find");
    await i.click("#mine");
    assert.equal(i.at(), "Myrrine");
    await p.click("back");
    assert.match(i.at(), /^list /);
    const unknown = await open({ you: null });
    assert.deepEqual(b(unknown.i), [true, "The meter doesn't know your character yet. It learns your name and server when you log in or load into a map with it running."]);
    unknown.w.you = ME;
    await unknown.i.focus();
    assert.equal(unknown.i.$("mine").disabled, false);
    const off = await open({ enabled: false });
    assert.deepEqual(b(off.i), [true, "Character lookups are off: the switch is in Settings, General"]);
  },
});
