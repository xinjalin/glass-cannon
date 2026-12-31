// What the launcher (ui/shell.js) gives the companion's engine beyond the ground it stands on, which
// is in shell.test.mjs: node crates/glass-cannon/ui-tests/mateshell.test.mjs (exits non-zero on a
// failure).
//
// Its door and its voices, what the scene behind it is to it, the fish and the open water, the food
// it throws, how much it roams and speaks, and the sound it's given back. The engine itself is a
// stand-in here, as in shell.test.mjs; its own tests are mate.test.mjs.

import { createRequire } from "node:module";
import vm from "node:vm";
import assert from "node:assert/strict";
import { SCENES, flush, launcher, run } from "./shellpage.mjs";

const { koiPond, POND } = createRequire(import.meta.url)("../ui/scene.js").parts;
const plain = (v) => JSON.parse(JSON.stringify(v));

const COMPANION = (more) => ({ home: "launcher", who: "scholar", size: "medium", sound: true, speaks: "touch", quiet: false, roams: "some", play_touch: false, at_launcher: null, at_overlay: null, ...more });
// The launcher in sight, with a stand-in for the engine: what each was made with, and what it was set.
async function withMate(body, { answers = {}, ...options } = {}) {
  const p = await launcher({ answers: { companion_setup: () => COMPANION(), ...answers }, ...options });
  p.hosts = [];
  p.sets = [];
  p.context.__made = (host) => {
    p.hosts.push(host);
    return { set: (more) => p.sets.push(plain(more)), layoutChanged() {}, away() {}, pointer() {}, hold() {}, place: () => null, destroy() {} };
  };
  vm.runInContext("Mate.create = __made", p.context);
  await p.tell({ up: true });
  assert.equal(p.hosts.length, 1);
  await body(p, p.hosts[0]);
}
const wear = async (p, change) => (p.skin.change(change), await flush());
const put = (n, left, top, right, bottom) => (n.getBoundingClientRect = () => ({ left, top, right, bottom, width: right - left, height: bottom - top }));
// Home in a window of that size, as the browser lays it out (measured at 1280 x 780): the scene over
// all of it, what's written on the left, the tiles along the bottom.
function lay(p, W, H, { words = 519, left = 0, top = 0 } = {}) {
  const at = (id, x0, y0, x1, y1) => put(typeof id === "string" ? p.$(id) : id, left + x0, top + y0, left + x1, top + y1);
  at("scene", 0, 0, W, H);
  at("page-home", 238, 54, W - 14, H - 14);
  at("feed", W - 98, 58, W - 58, 94);
  at(p.$("hero").children[0], 238, H - 780 + words, 573, H - 130);
  at("tile-fight", 238, H - 118, 573, H - 14);
}
const inside = (v, least, most, what) => assert.ok(v >= least && v <= most, `${what}: ${v}, not ${least} to ${most}`);

await run({
  async "it's made with its door and its voices, as their files have them"() {
    await withMate(async (p, host) => {
      const table = (name) => plain(vm.runInContext(name, p.context));
      assert.deepEqual(plain(host.door), table("MATE_DOOR"));
      assert.deepEqual(plain(host.voices), table("MATE_VOICES"));
      for (const who of ["scholar", "merchant"]) for (const kind of ["nyerks", "laughs", "lines"]) assert.ok(host.voices[who][kind].length, `${who}'s ${kind}`);
    });
  },

  async "without the table of voices it's made all the same, and nothing is thrown"() {
    const { runInContext } = vm;
    const said = [];
    const { error } = console;
    vm.runInContext = (code, context, options) => (options && options.filename === "matevoices.js" ? undefined : runInContext(code, context, options));
    console.error = (...words) => said.push(words);
    try {
      await withMate(async (p, host) => {
        assert.equal(vm.runInContext("typeof MATE_VOICES", p.context), "undefined", "the table is left out");
        assert.equal(host.voices, undefined);
        assert.ok(host.door && host.sheets.scholar);
        await p.emit("companion-setup", COMPANION({ who: "merchant" }));
        assert.equal(p.sets.at(-1).who, "merchant");
      });
    } finally {
      vm.runInContext = runInContext;
      console.error = error;
    }
    assert.deepEqual(said, []);
  },

  async "the scenes of space are for gazing, the live pond is for feeding, and no other is anything to it"() {
    await withMate(async (p, host) => {
      const moods = {};
      for (const { id } of SCENES) {
        await wear(p, { scene: id });
        assert.equal(p.skin.now().look.scene, id);
        moods[id] = host.mood();
      }
      const those = (mood) => Object.keys(moods).filter((id) => moods[id] === mood).sort();
      assert.deepEqual(those("space"), ["dawn", "drift", "eclipse", "halo", "maelstrom"]);
      assert.deepEqual(those("pond"), ["pond"]);
      // (An artwork, one with koi in it too; Atreia, in each of its versions; and the plain ground.)
      for (const id of ["bloom", "koimaple", "koilotus", "atreia"]) assert.equal(moods[id], null, id);
      for (const { id } of SCENES.find((s) => s.id === "atreia").presets) {
        await wear(p, { scene: "atreia", preset: id });
        assert.equal(host.mood(), null, `atreia, ${id}`);
      }
      await wear(p, { scene: "overlay" });
      assert.equal(host.mood(), null);
      // It's asked each time: a scene worn later is the one that counts.
      await wear(p, { scene: "halo" });
      assert.equal(host.mood(), "space");
    });
  },

  async "there are fish to feed only while the scene says so, and with Home showing"() {
    await withMate(async (p, host) => {
      lay(p, 1280, 780);
      assert.equal(host.feeds(), false, "no pond");
      await wear(p, { scene: "pond" });
      assert.equal(host.feeds(), true);
      assert.ok(host.water());
      // Standing still, they don't eat.
      await wear(p, { motion: "still" });
      assert.equal(host.feeds(), false);
      await wear(p, { motion: "full" });
      assert.equal(host.feeds(), true);
      // On another page, its own or one in a frame, the panels lie over the pond.
      for (const page of ["widgets", "history"]) {
        await p.go(page);
        assert.deepEqual([host.feeds(), host.water(), host.mood()], [false, null, "pond"], page);
      }
      await p.go("home");
      assert.equal(host.feeds(), true);
      assert.ok(host.water());
      await p.tell({ up: false });
      assert.equal(host.feeds(), false, "minimised, the scene rests");
      assert.equal(p.engine.fed, undefined, "asking feeds nobody");
    });
    // Nothing to draw a scene with: no fish, and nothing thrown.
    await withMate(async (p, host) => {
      assert.equal(p.skin.now().engine, null);
      assert.equal(host.feeds(), false);
      host.onFeed({ x: 600, y: 300, ms: 900 });
    }, { scene: false });
  },

  async "the open water is what Home leaves free of it, where the window is"() {
    await withMate(async (p, host) => {
      await wear(p, { scene: "pond" });
      // Over what's written, and beside it where that's more.
      lay(p, 1280, 780);
      const over = plain(host.water());
      inside(over.left, 238, 239, "left");
      inside(over.right, 1000, 1266, "right");
      inside(over.top, 94, 140, "top");
      inside(over.bottom, 518, 519, "bottom");
      lay(p, 1280, 780, { words: 180 });
      const beside = plain(host.water());
      inside(beside.left, 572, 574, "left, beside it");
      inside(beside.bottom, 640, 662, "bottom, beside it");
      // The scene elsewhere in the window, and all of it goes along.
      lay(p, 1280, 780, { left: 30, top: 20 });
      const moved = plain(host.water());
      for (const [k, by] of [["left", 30], ["right", 30], ["top", 20], ["bottom", 20]]) inside(moved[k] - over[k], by - 0.01, by + 0.01, `${k}, moved`);
      // None left: none said.
      put(p.$("feed"), 1182, 640, 1222, 676);
      lay(p, 1280, 780, { words: 60 });
      put(p.$("tile-fight"), 238, 80, 573, 184);
      assert.equal(host.water(), null);
    });
  },

  async "the food goes in at once, on a small part round where it comes down, in the open water"() {
    await withMate(async (p, host) => {
      await wear(p, { scene: "pond" });
      const [W, H, left, top] = [1280, 780, 30, 20];
      lay(p, W, H, { left, top });
      host.onFeed({ x: left + 640, y: top + 300, ms: 1100 });
      assert.equal(p.engine.fed.length, 1, "without waiting for what it threw");
      const [part] = p.engine.fed;
      assert.deepEqual([part.x0, part.x1].map((v) => Math.round(v * W)), [560, 720]);
      assert.deepEqual([part.y0, part.y1].map((v) => Math.round(v * H)), [248, 352]);
      // Wherever it comes down in the water, by its edge too, it's as large, has that point in it, and
      // is no part of what a panel lies over.
      const water = host.water();
      for (const x of [water.left, water.left + 5, 700, water.right - 1, water.right]) {
        for (const y of [water.top, water.top + 5, 400, water.bottom]) {
          host.onFeed({ x, y, ms: 900 });
          const { x0, y0, x1, y1 } = p.engine.fed.at(-1);
          const [l, t, r, b] = [left + x0 * W, top + y0 * H, left + x1 * W, top + y1 * H];
          assert.deepEqual([r - l, b - t].map(Math.round), [160, 104]);
          inside(l, water.left - 1e-6, x + 1e-6, "its left");
          inside(r, x - 1e-6, water.right + 1e-6, "its right");
          inside(t, water.top - 1e-6, y + 1e-6, "its top");
          inside(b, y - 1e-6, water.bottom + 1e-6, "its bottom");
        }
      }
      // Little water, and it's no more than that. None (another page came meanwhile), or a point past
      // the edge: it's still a part of the canvas.
      lay(p, W, H, { words: 200 });
      put(p.$("tile-fight"), 238, 170, 573, 274);
      const little = host.water();
      host.onFeed({ x: 700, y: little.top + 1, ms: 900 });
      const { y0, y1 } = p.engine.fed.at(-1);
      assert.ok(little.bottom - little.top < 104);
      assert.deepEqual([y0, y1].map((v) => Math.round(v * H)), [little.top, little.bottom].map(Math.round));
      await p.go("widgets");
      for (const x of [-60, 0, 640, 1280, 1400]) {
        for (const y of [-60, 0, 400, 780, 900]) {
          host.onFeed({ x, y, ms: 900 });
          const at = p.engine.fed.at(-1);
          assert.ok(0 <= at.x0 && at.x0 < at.x1 && at.x1 <= 1 && 0 <= at.y0 && at.y0 < at.y1 && at.y1 <= 1, `${x}, ${y}`);
        }
      }
      // A canvas that isn't laid out has no parts.
      const { length } = p.engine.fed;
      put(p.$("scene"), 0, 0, 0, 0);
      host.onFeed({ x: 640, y: 300, ms: 900 });
      assert.equal(p.engine.fed.length, length);
    });
  },

  // The scene keeps its food to the middle of its pond (scene.js, openWater): what's thrown past that
  // would come down in one spot at the edge of it, somewhere else than it was thrown.
  async "wherever it can throw to, the scene lets the food fall there"() {
    await withMate(async (p, host) => {
      await wear(p, { scene: "pond" });
      const pond = koiPond.at(20, POND[0]);
      for (const [W, H] of [[1280, 780], [960, 640], [1000, 1100], [1920, 1080], [2560, 1440], [3440, 1440]]) {
        lay(p, W, H);
        const water = host.water();
        assert.ok(water, `${W} x ${H}`);
        for (const x of [water.left, (water.left + water.right) / 2, water.right]) {
          for (const y of [water.top, (water.top + water.bottom) / 2, water.bottom]) {
            host.onFeed({ x, y, ms: 900 });
            const { ax, ay, bx, by } = koiPond.open(pond, W, H, POND[0], p.engine.fed.at(-1));
            // (In the pond's own measure, as scene.js has it.)
            const s = Math.max(W / 1.5, H);
            const [px, py] = [(x - (W - 1.5 * s) / 2) / s, (y - (H - s) / 2) / s];
            inside(px, ax - 1e-6, bx + 1e-6, `${W} x ${H}, across`);
            inside(py, ay - 1e-6, by + 1e-6, `${W} x ${H}, down`);
            assert.ok(bx - ax > 0 && by - ay > 0, `${W} x ${H}: strewn, not all on a line`);
          }
        }
      }
    });
  },

  async "how much it roams and speaks reaches it, at first and as it's changed"() {
    await withMate(async (p, host) => {
      assert.deepEqual([host.settings.roams, host.settings.speaks], ["much", "rarely"]);
      for (const [roams, speaks] of [["little", "often"], ["some", "touch"]]) {
        await p.emit("companion-setup", COMPANION({ roams, speaks }));
        const now = p.sets.at(-1);
        assert.deepEqual([now.roams, now.speaks], [roams, speaks]);
      }
      assert.equal(p.hosts.length, 1, "on the one there is");
    }, { answers: { companion_setup: () => COMPANION({ roams: "much", speaks: "rarely" }) } });
  },

  async "the sound it starts is given back, to be stopped as the next begins; with nothing to hear, nothing is"() {
    let heard = { on: true, volume: 60, volumes: { companion: 50 } };
    await withMate(async (p, host) => {
      const made = [];
      p.context.Audio = class {
        constructor(src) { Object.assign(this, { src, playing: false }); made.push(this); }
        play() { this.playing = true; return Promise.reject(new Error("no device")); }
        pause() { this.playing = false; }
      };
      const first = host.play("sounds/shugo/scholar-line-01.ogg");
      // (Stopped before it has begun, as the engine does it: by the promise.)
      first.then((sound) => sound && sound.pause());
      const sound = await host.play("sounds/shugo/scholar-nyerk-02.ogg");
      await flush();
      assert.equal(await first, made[0]);
      assert.equal(sound, made[1]);
      assert.deepEqual(made.map((s) => [s.src, s.volume, s.playing]), [["sounds/shugo/scholar-line-01.ogg", 0.3, false], ["sounds/shugo/scholar-nyerk-02.ogg", 0.3, true]]);
      for (heard of [{ on: true, volume: 60, volumes: { companion: 0 } }, null]) assert.equal(await host.play("sounds/shugo/scholar-nyerk-01.ogg"), undefined);
      assert.equal(made.length, 2);
      // The alert sound off silences the alerts, not the companion: that's its own switch's.
      heard = { on: false, volume: 60, volumes: {} };
      assert.equal(await host.play("sounds/shugo/scholar-nyerk-01.ogg"), made[2]);
      assert.deepEqual([made.length, made[2].volume], [3, 0.6]);
    }, { answers: { sounds: () => heard } });
  },
});
