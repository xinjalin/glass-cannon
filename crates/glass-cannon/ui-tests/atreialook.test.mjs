// The launcher in Atreia's look (ui/skin.js and ui/inshell.js, with looks.js), run around a stand-in
// for the app and one for the scene's engine (shellpage.mjs):
// node crates/glass-cannon/ui-tests/atreialook.test.mjs (exits non-zero on a failure).
//
// What it holds it to: the clip waits while the overlay is over the game and the launcher isn't the
// window you're in, and for nothing else does the app get asked more; and the launcher and the pages
// in its frames wear one house's sheet at a time, whichever they go from and to.

import assert from "node:assert/strict";
import { launcher, read, run } from "./shellpage.mjs";

const asks = (p) => p.asked().filter((c) => c === "launcher_state").length;
async function worn(look, showing = true) {
  const p = await launcher({ up: true });
  p.state.overlay_showing = showing;
  p.skin.change(look);
  await p.tell({});
  p.asked();
  return p;
}
const ATREIA = { scene: "atreia", preset: "elyos" };

await run({
  async "the clip waits while you're in the game with the overlay over it, and goes on as you come back"() {
    const p = await worn(ATREIA);
    assert.equal(p.engine.resting, false);
    await p.tell({ focused: false });
    assert.equal(p.engine.resting, true, "at once");
    await p.tell({ focused: true });
    assert.equal(p.engine.resting, false);
    // Beside the game with no overlay over it, it plays on; and waits when that comes.
    p.state.overlay_showing = false;
    await p.tell({ focused: false });
    await p.wait(3000);
    assert.equal(p.engine.resting, false);
    p.state.overlay_showing = true;
    await p.wait(1000);
    assert.equal(p.engine.resting, true);
    // (Another faction by a setup taken in: drawn, and still waiting.)
    p.skin.change({ preset: "asmodian" });
    assert.deepEqual([p.engine.options.preset, p.engine.resting], ["asmodian", true]);
    p.state.overlay_showing = false;
    await p.wait(1000);
    assert.equal(p.engine.resting, false);
  },

  async "hidden it rests as any scene does, and shown again beside the game it waits"() {
    const p = await worn(ATREIA);
    await p.tell({ focused: false });
    await p.tell({ up: false });
    assert.equal(p.engine.resting, true);
    p.asked();
    await p.wait(5000);
    assert.equal(asks(p), 0, "nothing is asked for a window nobody sees");
    await p.tell({ up: true });
    assert.equal(p.engine.resting, true);
    await p.tell({ focused: true });
    assert.equal(p.engine.resting, false);
  },

  async "any other scene goes on beside the game, and only a clip that's playing asks how the overlay stands"() {
    // The menu's card asks once a second by itself.
    for (const [look, more] of [[{ scene: "eclipse" }, 0], [{ scene: "horizon", preset: "tier1" }, 0], [{ ...ATREIA, motion: "still" }, 0], [ATREIA, 5]]) {
      const p = await worn(look);
      await p.wait(5000);
      const usual = asks(p);
      await p.tell({ focused: false });
      p.asked();
      await p.wait(5000);
      assert.equal(asks(p) - usual, more, JSON.stringify(look));
      assert.equal(p.engine.resting, !!more, JSON.stringify(look));
      // And with another picked meanwhile it's over.
      p.skin.change({ scene: "flare" });
      p.asked();
      await p.wait(5000);
      assert.deepEqual([asks(p), p.engine.resting], [usual, false]);
    }
  },

  async "each house has its own sheet, from any to any other, and one link does for all"() {
    const p = await launcher({ up: true });
    const links = () => p.doc.head.querySelectorAll("link").filter((l) => /-launcher\.css$/.test(l.href));
    assert.equal(links().length, 0);
    const on = p.doc.documentElement.dataset;
    for (const preset of ["elyos", "asmodian", "elyos"]) {
      p.skin.change({ scene: "atreia", preset });
      assert.deepEqual([on.house, links().map((l) => [l.href, l.media])], [preset, [[`themes/${preset}-launcher.css`, "all"]]]);
      p.skin.change({ scene: "horizon", preset: "tier1" });
      assert.deepEqual([on.house, links().map((l) => [l.href, l.media])], ["tier1", [["themes/tier1-launcher.css", "all"]]]);
    }
    p.skin.change({ scene: "atreia", preset: "asmodian" });
    p.skin.change({ scene: "flare" });
    assert.deepEqual([on.house, links()[0].media], [undefined, "not all"]);
    p.skin.change({ scene: "atreia" });
    assert.deepEqual([on.house, links().length, links()[0].href, links()[0].media], ["asmodian", 1, "themes/asmodian-launcher.css", "all"]);
  },

  async "a page in a frame changes its sheet with the house as well"() {
    const code = read("inshell.js");
    const from = code.indexOf("  let dressing = null;");
    const wear = code.slice(from, code.indexOf("\n  };\n", from) + 6);
    const made = [];
    const root = { dataset: {} };
    const document = { createElement: (tag) => ({ tag }), head: { append: (n) => made.push(n) } };
    const put = new Function("document", "root", `${wear}\nreturn wear;`)(document, root);
    put(undefined);
    assert.equal(made.length, 0);
    for (const house of ["tier1", "elyos", "asmodian", "tier1"]) {
      put(house);
      assert.deepEqual([root.dataset.house, made.map((l) => [l.rel, l.href, l.media])], [house, [["stylesheet", `themes/${house}-launcher.css`, "all"]]]);
    }
    put(undefined);
    assert.deepEqual([root.dataset.house, made[0].media], [undefined, "not all"]);
  },
});
