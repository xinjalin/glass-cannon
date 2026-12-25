// The widgets' shared tick (ui/theme.js's onTick) and what it counts for the performance
// log: node crates/glass-cannon/ui-tests/ticks.test.mjs (exits non-zero on a failure).
//
// What it holds the page to: a widget whose answer hasn't come isn't asked to refresh
// again until it has (or has failed), but isn't left waiting without end either; one that
// returns nothing ticks as ever; and window.__gcPerf counts what ran, for how long, how
// late, and what was left out, starting over when it's set back to nothing. And to every
// page giving it the promise to wait for.

import { readdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";

const theme = readFileSync(new URL("../ui/theme.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const src = theme.match(/\nconst TICK_GIVE_UP_MS = [\s\S]*?\nfunction onTick\(ms, fn\) \{\n[\s\S]*?\n\}\n/);
assert.ok(src, "theme.js has no onTick");

// A page with a clock of its own: timers run when it's moved on, each as late as told.
function page() {
  let now = 0;
  let timers = [];
  const window = {};
  const { onTick, GIVE_UP } = new Function("window", "performance", "Date", "setTimeout", `${src[0]}; return { onTick, GIVE_UP: TICK_GIVE_UP_MS };`)(
    window,
    { now: () => now },
    { now: () => 1_000_000 + now },
    (fn, ms) => timers.push({ at: now + ms, fn }),
  );
  const settle = () => new Promise((ok) => setImmediate(ok));
  return {
    window,
    onTick,
    GIVE_UP,
    spend: (ms) => (now += ms),
    // The next timer, `late` ms after its time.
    async tick(late = 0) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers.shift();
      now = Math.max(now, t.at + late);
      t.fn();
      await settle();
    },
    settle,
    waiting: () => timers.length,
  };
}
const promise = () => {
  let ok, fail;
  const p = new Promise((a, b) => ([ok, fail] = [a, b]));
  return { p, ok, fail };
};

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}

await test("a callback still waiting for its answer isn't run again until it has it", async () => {
  const p = page();
  const asked = [];
  p.onTick(100, () => {
    const a = promise();
    asked.push(a);
    return a.p;
  });
  await p.tick();
  await p.tick();
  await p.tick();
  assert.equal(asked.length, 1);
  assert.equal(p.window.__gcPerf.skipped, 2);
  asked[0].ok();
  await p.settle();
  await p.tick();
  assert.equal(asked.length, 2, "asked again once answered");
  assert.equal(p.window.__gcPerf.ticks, 2);
  assert.equal(p.waiting(), 1, "one timer, however many were left out");
});

await test("an answer that fails ends the wait too, and is still reported", async () => {
  const p = page();
  let ran = 0;
  const reported = [];
  const hear = (e) => reported.push(e.message);
  process.on("unhandledRejection", hear);
  p.onTick(100, () => {
    ran += 1;
    return ran === 1 ? Promise.reject(new Error("no answer")) : undefined;
  });
  await p.tick();
  await p.settle();
  await p.tick();
  process.off("unhandledRejection", hear);
  assert.equal(ran, 2);
  assert.deepEqual(reported, ["no answer"]);
});

await test("an answer that never comes is given up on after a few seconds", async () => {
  const p = page();
  const asked = [];
  p.onTick(1000, () => {
    const a = promise();
    asked.push(a);
    return a.p;
  });
  assert.ok(p.GIVE_UP >= 2000 && p.GIVE_UP <= 10_000);
  await p.tick();
  for (let ms = 1000; ms < p.GIVE_UP; ms += 1000) await p.tick();
  assert.equal(asked.length, 1);
  await p.tick();
  assert.equal(asked.length, 2, "asked again");
  // The first one's answer, long after: the second is still being waited for.
  asked[0].ok();
  await p.settle();
  await p.tick();
  assert.equal(asked.length, 2);
  asked[1].ok();
  await p.settle();
  await p.tick();
  assert.equal(asked.length, 3);
});

await test("a callback that returns nothing runs at every tick", async () => {
  const p = page();
  let ran = 0;
  p.onTick(50, () => {
    ran += 1;
  });
  for (let i = 0; i < 5; i += 1) await p.tick();
  assert.equal(ran, 5);
  assert.equal(p.window.__gcPerf.skipped, 0);
});

await test("the ticks' time, the longest, and how late they came are counted", async () => {
  const p = page();
  const takes = [3, 12, 5];
  p.onTick(100, () => {
    p.spend(takes.shift());
  });
  assert.deepEqual(p.window.__gcPerf, { ticks: 0, ms: 0, late_ms: 0, worst_ms: 0, skipped: 0 });
  await p.tick();
  await p.tick(20);
  await p.tick(7);
  assert.deepEqual(p.window.__gcPerf, { ticks: 3, ms: 20, late_ms: 27, worst_ms: 12, skipped: 0 });
});

await test("counting starts over, whether the numbers are zeroed or the object replaced", async () => {
  const p = page();
  p.onTick(100, () => {
    p.spend(2);
  });
  await p.tick();
  for (const k of Object.keys(p.window.__gcPerf)) p.window.__gcPerf[k] = 0;
  await p.tick();
  assert.equal(p.window.__gcPerf.ticks, 1);
  p.window.__gcPerf = { ticks: 0, ms: 0, late_ms: 0, worst_ms: 0, skipped: 0 };
  await p.tick();
  assert.deepEqual(p.window.__gcPerf, { ticks: 1, ms: 2, late_ms: 0, worst_ms: 2, skipped: 0 });
});

await test("every page's tick hands over the promise of what it asks", () => {
  const ui = new URL("../ui/", import.meta.url);
  let asking = 0;
  for (const name of readdirSync(ui).filter((f) => f.endsWith(".js"))) {
    const source = readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
    const isAsync = new Set([...source.matchAll(/^async function (\w+)\(/gm)].map((m) => m[1]));
    for (const [, body] of source.matchAll(/^ *onTick\(\w+, \(\) => \{\n([\s\S]*?)\n *\}\);/gm)) {
      for (const [call, given, fn] of body.matchAll(/(return )?\b(\w+)\(/g)) {
        if (!isAsync.has(fn)) continue;
        asking += 1;
        assert.ok(given, `${name}: onTick's callback calls ${call}) without returning it`);
      }
    }
  }
  assert.ok(asking >= 12, `only ${asking} found`);
});

console.log(`${passed} passed`);
