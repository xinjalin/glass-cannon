// The party frames' damage trail (ui/party.js), run as the page has it with just enough of a
// page around it: node crates/glass-cannon/ui-tests/party.test.mjs (exits non-zero on a
// failure). Made-up members only.
//
// What it holds the page to: a trail held for a member has the tiles built again until it's
// let down, and no longer: not for one who left, died or whose trail was turned off in the
// middle of it (every tile was then built four times a second from there on). And the party's
// leader, the dead and the one your target's attacking told by drawn signs, not letters. And what
// the tiles are filled in, and their HP warning colours.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const helper = (file, name) => {
  const src = read(file).match(new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{\\n[\\s\\S]*?\\n\\}\\n`));
  assert.ok(src, `${file} has no ${name}`);
  return src[0];
};

function node(tag) {
  const n = {
    tag,
    className: "",
    textContent: "",
    title: "",
    hidden: false,
    dataset: {},
    kids: [],
    style: { setProperty(k, v) { n.style[k] = v; } },
    classList: { add: (c) => (n.className += ` ${c}`) },
    append: (...k) => n.kids.push(...k),
    prepend: (...k) => n.kids.unshift(...k),
    setAttribute: (k, v) => (n[k] = v),
    replaceChildren: (...k) => (n.kids = k),
  };
  return n;
}
const document = { hidden: false, createElement: node };
let now = 0;
const byId = { frames: node("ol"), panel: node("main"), empty: node("p") };
let built = 0;
byId.frames.replaceChildren = (...k) => {
  built += 1;
  byId.frames.kids = k;
};

let members = [];
let hears = null;
let ticked = null;
const page = {
  document,
  performance: { now: () => now },
  $: (id) => byId[id],
  invoke: async (cmd) => (cmd === "party_frames" ? structuredClone(members) : null),
  tauri: { event: { listen: (name, fn) => (hears = fn) } },
  onTick: (ms, fn) => (ticked = fn),
  iconFor: () => node("span"),
};
const party = new Function(
  ...Object.keys(page),
  `const lastSeen = new Map();
${helper("theme.js", "unchanged")}${read("theme.js").match(/\nwindow\.sign = [^]*?\n\};\n/)[0].replace("window.sign =", "const sign =")}${helper("panel.js", "el")}${helper("panel.js", "fmt")}${helper("panel.js", "shieldSpan")}
${read("party.js")}
return { trails, flashes };`,
)(...Object.values(page));

const LOOK = { layout: "grid", columns: 0, size: 100, hp_text: "percent", names: true, effects: "both", sort: "roster", hp_warn: false, trail: true, target_mark: true, cleanse_mark: "off", cleanse_flash: true, incoming: false };
const member = (name, hp, extra = {}) => ({ name, class_code: 11, hp, hp_max: 1000, mp: 10, mp_max: 10, ...extra });
const settle = () => new Promise((ok) => setImmediate(ok));
async function poll(ms = 250) {
  now += ms;
  await ticked();
}
// How many times the tiles are built in the next ten polls with nothing changing.
async function rebuilt() {
  const before = built;
  for (let i = 0; i < 10; i += 1) await poll();
  return built - before;
}
async function start(look = LOOK) {
  members = [member("Testchanter", 1000), member("Testcleric", 1000)];
  hears({ payload: { ...look } });
  await settle();
  for (let i = 0; i < 10; i += 1) await poll();
}
// Testcleric is hit, and their trail is being held.
async function hit() {
  members = [member("Testchanter", 1000), member("Testcleric", 600)];
  await poll();
  await poll();
  assert.ok(party.trails.get("Testcleric").hold, "their trail is held");
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}

await test("the tick gives back its refresh, so it isn't run again before that's done", async () => {
  assert.equal(typeof ticked().then, "function");
  document.hidden = true;
  assert.equal(ticked(), undefined);
  document.hidden = false;
  await settle();
});

await test("a trail is held, let down, and then the tiles are left alone", async () => {
  await start();
  assert.equal(await rebuilt(), 0);
  await hit();
  const width = () => byId.frames.kids[1].kids.find((k) => k.className === "fr-trail").style.width;
  assert.equal(width(), "100%");
  assert.ok((await rebuilt()) >= 1);
  assert.equal(width(), "60%");
  assert.equal(await rebuilt(), 0);
});

await test("a member who leaves with their trail held isn't waited for", async () => {
  await start();
  await hit();
  members = [member("Testchanter", 1000)];
  await poll();
  assert.equal(await rebuilt(), 0);
  assert.deepEqual([...party.trails.keys()], ["Testchanter"]);
});

await test("nor one who dies, whose HP goes unknown, or the trail turned off", async () => {
  for (const gone of [member("Testcleric", 0), member("Testcleric", null)]) {
    await start();
    await hit();
    members = [member("Testchanter", 1000), gone];
    await poll();
    assert.equal(await rebuilt(), 0);
    assert.ok(!party.trails.has("Testcleric"));
  }
  await start();
  await hit();
  hears({ payload: { ...LOOK, trail: false } });
  await settle();
  assert.equal(await rebuilt(), 0);
  assert.equal(party.trails.size, 0);
});

await test("a cleanse is forgotten with the member who had it", async () => {
  await start();
  members = [member("Testchanter", 1000, { cleansed: 7 }), member("Testcleric", 1000, { cleansed: 8 })];
  await poll();
  assert.deepEqual([...party.flashes.keys()], ["Testchanter", "Testcleric"]);
  members = [member("Testchanter", 1000, { cleansed: 7 })];
  await poll();
  assert.deepEqual([...party.flashes.keys()], ["Testchanter"]);
  members = [];
  await poll();
  assert.equal(party.flashes.size + party.trails.size, 0);
  assert.equal(byId.empty.hidden, false);
});

await test("the leader, the dead and the one attacked have a drawn sign each, and no letter for it", async () => {
  await start();
  members = [member("Testchanter", 1000, { leader: true, targeted: true }), member("Testcleric", 0)];
  hears({ payload: { ...LOOK, trail: false, target_mark: true } });
  await settle();
  const [lead, dead] = byId.frames.kids;
  const part = (tile, cls) => tile.kids.find((k) => k.className.split(" ").includes(cls));
  const signs = (n) => n.kids.map((k) => k.className);
  assert.deepEqual([part(lead, "fr-name").textContent, signs(part(lead, "fr-name"))], ["Testchanter", ["w-i i-star"]]);
  assert.equal(part(lead, "fr-target").className, "w-i i-aim fr-target");
  assert.deepEqual([part(lead, "fr-value").textContent, signs(part(lead, "fr-value"))], ["100%", []]);
  assert.deepEqual([part(dead, "fr-value").textContent, signs(part(dead, "fr-value"))], ["dead", ["w-i i-skull"]]);
  assert.deepEqual([signs(part(dead, "fr-name")), part(dead, "fr-target")], [[], undefined]);
});

await test("the tiles say what they're filled in, and one under half or a fifth warns in the player's colours", async () => {
  members = [member("Testchanter", 510), member("Testcleric", 500), member("Testranger", 200), member("Testtemplar", 0), member("Testbrawler", null)];
  const drawn = async (look) => {
    hears({ payload: { ...LOOK, trail: false, ...look } });
    await settle();
    return byId.frames.kids.map((t) => [t.className, t.kids.find((k) => k.className === "fr-hp").style.background]);
  };
  const plain = [["frame c11", undefined], ["frame c11", undefined], ["frame c11", undefined], ["frame c11 dead", undefined], ["frame c11 unknown", undefined]];
  assert.deepEqual(await drawn({}), plain);
  // (A look saved before there was a choice, or none sent: the classes'.)
  assert.equal(byId.frames.dataset.fill, "class");
  for (const fill of ["class", "hp", "accent"]) {
    assert.deepEqual(await drawn({ fill, hp_warn: true }), [
      plain[0],
      ["frame c11 half", "color-mix(in srgb, var(--warn-own, #f5c542) 70%, transparent)"],
      ["frame c11 low", "color-mix(in srgb, var(--bad-own, #e5383b) 70%, transparent)"],
      plain[3],
      plain[4],
    ]);
    assert.equal(byId.frames.dataset.fill, fill);
  }
});

console.log(`${passed} passed`);
