// The attack direction widget (ui/attackdirection.js) and its settings
// (ui/attackdirectionsettings.js), run as the pages have them with just enough of a page
// around them and a clock of their own:
// node crates/glass-cannon/ui-tests/attackdirection.test.mjs (exits non-zero on a failure).
//
// What's kept here: each direction's word and colour, the newest hit at once, that nothing
// untrue stays up (a direction turned off, the target gone, its time over), that it does
// nothing between hits, the sample while arranging, that a word is only ever text, and that
// its first place is clear of the other widgets'.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ui = new URL("../ui/", import.meta.url);
const read = (name) => readFileSync(new URL(name, ui), "utf8").replace(/\r\n/g, "\n");
const SOURCE = read("attackdirection.js");
const SETTINGS = read("attackdirectionsettings.js");
const html = read("attackdirectionsettings.html");
const rust = readFileSync(new URL("../src/attackdirection.rs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const theme = read("theme.js");
// The page's own `unchanged` and `setText`, as theme.js has them.
const helper = (name) => {
  const m = theme.match(new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{\\n[\\s\\S]*?\\n\\}\\n`));
  assert.ok(m, `theme.js has no ${name}`);
  return m[0];
};

const FIRST = { back: true, back_word: "BEHIND", back_tone: "good", front: true, front_word: "FRONT", front_tone: "bad", side: true, side_word: "SIDE", side_tone: "warn", size: 100, stays: 2, bosses: false };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const settle = () => new Promise((ok) => setImmediate(ok));

function clock() {
  let now = 1000;
  let timers = [];
  let ids = 0;
  return {
    now: () => now,
    setTimeout: (fn, ms) => (timers.push({ id: ++ids, at: now + ms, fn }), ids),
    clearTimeout: (id) => (timers = timers.filter((t) => t.id !== id)),
    timers: () => timers.length,
    on(ms) {
      const to = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        if (!timers.length || timers[0].at > to) break;
        const due = timers.shift();
        now = due.at;
        due.fn();
      }
      now = to;
    },
  };
}

// The widget's page, loaded with these settings and this answer.
async function widget(settings = {}, answer = { seq: 0, from: null, age_ms: 0, boss: false }) {
  const time = clock();
  const page = { answer, asked: [], writes: 0, room: 230, wide: 100 };
  const word = {
    dataset: {},
    style: { transform: "", setProperty(k, v) { word.vars[k] = v; } },
    vars: {},
    get textContent() { return page.text ?? ""; },
    set textContent(t) { page.text = t; page.writes += 1; },
    get offsetWidth() { return page.wide; },
  };
  const box = { get clientWidth() { return page.room; } };
  const heard = {};
  const document = { hidden: false, documentElement: { style: { setProperty() {} } } };
  let tick = null;
  const given = {
    $: (id) => ({ ad: box, word })[id],
    document,
    window: { addEventListener: (name, fn) => (heard[name] = fn) },
    location: { search: "?bleed=40" },
    invoke: async (cmd) => {
      page.asked.push(cmd);
      return cmd === "attack_direction" ? page.answer : { ...FIRST, ...settings };
    },
    tauri: { event: { listen: (name, fn) => (heard[name] = fn) } },
    onTick: (ms, fn) => (tick = { ms, fn }),
    ResizeObserver: class { constructor(fn) { heard.resize = fn; } observe() {} },
    performance: { now: time.now },
    setTimeout: time.setTimeout,
    clearTimeout: time.clearTimeout,
  };
  new Function(...Object.keys(given), `const lastSeen = new Map();${helper("unchanged")}${SOURCE}`)(...Object.values(given));
  await settle();
  let seq = page.answer.seq;
  return Object.assign(page, {
    word,
    document,
    on: time.on,
    timers: time.timers,
    says: () => [word.textContent, word.dataset.tone],
    hit: (from, more = {}) => heard["attack-direction"]({ payload: { seq: ++seq, from, age_ms: 0, boss: false, ...more } }),
    set: (change) => heard["attack-direction-setup"]({ payload: { ...FIRST, ...settings, ...change } }),
    arrange: (on) => heard.message({ data: { type: "gc-editing", on } }),
    resize: () => heard.resize(),
    ticks: () => tick,
  });
}

test("a word for each direction, the newest hit's at once", async () => {
  const p = await widget();
  assert.equal(p.text ?? "", "", "nothing before a hit");
  p.hit("back");
  assert.deepEqual(p.says(), ["BEHIND", "good"]);
  p.hit("front");
  assert.deepEqual(p.says(), ["FRONT", "bad"]);
  p.hit("side");
  assert.deepEqual(p.says(), ["SIDE", "warn"]);
  // The same again: nothing's written, seven times a second.
  const writes = p.writes;
  for (let i = 0; i < 7; i += 1) {
    p.on(140);
    p.hit("side");
  }
  assert.equal(p.writes, writes);
});

test("a word stays as long as it's set to after the last hit, then nothing's left to do", async () => {
  for (const stays of [1, 2, 5]) {
    const p = await widget({ stays });
    p.hit("back");
    p.on(stays * 1000 - 100);
    assert.equal(p.text, "BEHIND");
    // Another from there renews it.
    p.hit("back");
    p.on(stays * 1000 - 1);
    assert.equal(p.text, "BEHIND");
    p.on(1);
    assert.equal(p.text, "");
    assert.equal(p.timers(), 0, "no timer between fights");
  }
  // One that's told late is up for what's left of its time, one too late not at all.
  const p = await widget();
  p.hit("front", { age_ms: 1500 });
  p.on(499);
  assert.equal(p.text, "FRONT");
  p.on(1);
  assert.equal(p.text, "");
  p.hit("front", { age_ms: 2000 });
  assert.equal(p.text, "");
});

test("a direction that's turned off clears the word", async () => {
  const p = await widget({ front: false });
  p.hit("back");
  p.hit("front");
  assert.equal(p.text, "");
  assert.equal(p.timers(), 0);
  p.hit("back");
  assert.equal(p.text, "BEHIND");
  // Turned off while it's up: gone at once.
  p.set({ back: false });
  assert.equal(p.text, "");
});

test("a word that's up takes another size at once", async () => {
  const p = await widget();
  p.hit("back");
  assert.equal(p.word.vars["--ad-size"], "1");
  p.set({ size: 150 });
  assert.deepEqual([p.text, p.word.vars["--ad-size"]], ["BEHIND", "1.5"]);
});

test("the target gone, the word is too", async () => {
  const p = await widget();
  p.hit("back");
  p.hit(null);
  assert.equal(p.text, "");
  assert.equal(p.timers(), 0);
});

test("only on bosses: the app says which hit counts, and the page drops one that doesn't", async () => {
  const p = await widget({ bosses: true });
  p.hit("back", { boss: true });
  assert.equal(p.text, "BEHIND");
  p.hit("front");
  assert.equal(p.text, "");
  // Turned on while a dummy's word is up: gone; and asked again, for what counts now.
  const q = await widget();
  q.hit("side");
  assert.equal(q.text, "SIDE");
  q.answer = { seq: 1, from: "back", age_ms: 300, boss: true };
  const asked = q.asked.length;
  q.set({ bosses: true });
  assert.equal(q.text, "");
  await settle();
  assert.deepEqual(q.asked.slice(asked), ["attack_direction"]);
  assert.equal(q.text, "BEHIND");
});

test("asked as it loads and once a second after, never going back to an older hit", async () => {
  const p = await widget({}, { seq: 41, from: "back", age_ms: 400, boss: true });
  assert.equal(p.text, "BEHIND");
  assert.ok(p.ticks().ms >= 1000, "a slow catch-up");
  p.hit("front");
  p.answer = { seq: 42, from: "front", age_ms: 100, boss: true };
  // (An answer that was on its way as the next hit came.)
  const late = p.ticks().fn();
  p.hit("side");
  await late;
  assert.equal(p.text, "SIDE");
  // One that didn't arrive is caught up with.
  p.answer = { seq: 44, from: "back", age_ms: 700, boss: true };
  await p.ticks().fn();
  assert.equal(p.text, "BEHIND");
  // The meter begun again counts from the start: taken.
  p.answer = { seq: 2, from: "front", age_ms: 0, boss: true };
  await p.ticks().fn();
  assert.equal(p.text, "FRONT");
  // Hidden, it asks nothing and takes nothing.
  p.document.hidden = true;
  const asked = p.asked.length;
  await p.ticks().fn();
  p.hit("back");
  assert.equal(p.asked.length, asked);
  assert.equal(p.text, "FRONT");
});

test("arranging, the words that show go by in turn, and stop when it's done", async () => {
  const p = await widget();
  p.arrange(true);
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    seen.push(p.says());
    p.on(1200);
  }
  assert.deepEqual(seen, [["BEHIND", "good"], ["FRONT", "bad"], ["SIDE", "warn"], ["BEHIND", "good"]]);
  // A hit meanwhile isn't shown over it.
  p.hit("side");
  assert.notEqual(p.text, "SIDE");
  p.on(5000);
  p.arrange(false);
  assert.equal(p.text, "");
  assert.equal(p.timers(), 0);
  // One changed is the one shown, as it's set.
  p.arrange(true);
  p.set({ side_word: "flank", side_tone: "accent", size: 180 });
  assert.deepEqual(p.says(), ["flank", "accent"]);
  assert.equal(p.word.vars["--ad-size"], "1.8");
  // Those turned off are left out; one alone stands still, and none says so.
  p.set({ back: false, side: false });
  assert.deepEqual([p.text, p.timers()], ["FRONT", 0]);
  p.set({ back: false, side: false, front: false });
  assert.deepEqual([p.text, p.timers()], ["all off", 0]);
  p.arrange(false);
  assert.equal(p.text, "");
});

test("a word is only ever text, and is made to fit its box", async () => {
  const p = await widget({ back_word: "<b>back</b>" });
  p.hit("back");
  assert.equal(p.text, "<b>back</b>");
  for (const source of [SOURCE, SETTINGS]) assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.equal(p.word.style.transform, "");
  p.wide = 460;
  p.hit("front");
  assert.equal(p.word.style.transform, "scale(0.500)");
  p.room = 460;
  p.resize();
  assert.equal(p.word.style.transform, "");
  // Nothing in it moves by itself.
  assert.doesNotMatch(read("attackdirection.css"), /animation|transition|@keyframes/);
});

// ---- its settings

// The settings' page: the elements its script asks for, made from the page's own.
async function settingsPage() {
  const time = clock();
  const sent = [];
  let kept = { ...FIRST };
  const heard = {};
  const doc = { activeElement: null };
  const made = (tag, attributes) => {
    const node = {
      tag, value: "", textContent: "", children: [], on: {}, attributes: {}, dataset: {},
      classList: { off: false, toggle(name, on) { this[name] = on; } },
      setAttribute(k, v) { node.attributes[k] = v; },
      addEventListener(name, fn) { node.on[name] = fn; },
      append(...kids) { node.children.push(...kids); },
      blur() { if (doc.activeElement === node) doc.activeElement = null; node.on.blur?.(); },
    };
    for (const [, k, v] of attributes.matchAll(/ data-([\w-]+)="([^"]*)"/g)) node.dataset[k.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = v;
    return node;
  };
  const all = [...html.matchAll(/<(\w+)((?: [\w-]+(?:="[^"]*")?)*)>/g)].map(([, tag, attributes]) => Object.assign(made(tag, attributes), { source: attributes }));
  const matching = (selector) => {
    if (selector === ".ad-line") return all.filter((n) => / class="ad-line[ "]/.test(n.source));
    const m = selector.match(/^(?:input|\.bs-value)?\[data-([\w-]+)(?:="([^"]+)")?\]$/);
    assert.ok(m, `a selector this test doesn't know: ${selector}`);
    return all.filter((n) => n.source.includes(m[2] ? ` data-${m[1]}="${m[2]}"` : ` data-${m[1]}="`));
  };
  doc.querySelectorAll = matching;
  doc.querySelector = (selector) => matching(selector)[0];
  const given = {
    document: doc,
    $: (id) => all.find((n) => n.source.includes(` id="${id}"`)),
    el: (tag) => made(tag, ""),
    invoke: async (cmd, args) => {
      if (cmd === "set_attack_direction") {
        sent.push(args.change);
        kept = { ...kept, ...args.change };
        // (As the app does with a word that's empty.)
        if (!kept.back_word.trim()) kept.back_word = FIRST.back_word;
      }
      if (cmd === "reset_attack_direction") kept = { ...FIRST };
      return { ...kept };
    },
    tauri: { event: { listen: (name, fn) => (heard[name] = fn) } },
    setTimeout: time.setTimeout,
    clearTimeout: time.clearTimeout,
  };
  new Function(...Object.keys(given), helper("setText") + SETTINGS)(...Object.values(given));
  await settle();
  return {
    doc,
    sent,
    on: time.on,
    find: doc.querySelector,
    reset: () => given.$("ad-reset").on.click(),
    // Changed elsewhere: the app tells the panel.
    elsewhere: (change) => heard["attack-direction-setup"]({ payload: (kept = { ...kept, ...change }) }),
  };
}

test("the colours to pick are the widget's own, the light theme's turned to its dark side where the widget is", () => {
  const swatch = { dataset: {}, style: { removeProperty() {} } };
  const line = (name) => theme.match(new RegExp(`\\nconst ${name} = [^\\n]*\\n`))[0];
  const put = SETTINGS.match(/\nfunction overlayColours\(a\) \{\n[\s\S]*?\n\}\n/)[0];
  const nothing = () => {};
  const colours = new Function("document", "PART_VARS", "customTheme", "applyParts", "applyText", ["isHexColor", "rgbOf", "brightness", "isPale", "glassOf", "DARK_SIDE"].map(line).join("") + helper("turnsDark") + put + "return overlayColours;")({ querySelectorAll: () => [swatch] }, [], nothing, nothing, nothing);
  const wears = (a) => (colours({ backdrop: "tinted", glass: {}, ...a }), swatch.dataset.theme);
  const light = { theme: "seafoam-light" };
  assert.equal(wears(light), "seafoam-light");
  assert.equal(wears({ ...light, background_color: "#0c1821" }), "seafoam", "on a dark glass colour");
  assert.equal(wears({ ...light, backdrop: "clear" }), "seafoam", "with no glass");
  assert.equal(wears({ ...light, glass: { "attack-direction": "clear" } }), "seafoam", "by its own glass");
  assert.equal(wears({ ...light, glass: { party: "clear" } }), "seafoam-light", "and not another's");
  assert.deepEqual([wears({ theme: "night" }), wears({ theme: "#ff5fa2" })], ["night", "custom"]);
});

test("the settings panel has each setting, by the app's own names", async () => {
  const fields = rust.match(/pub struct DirectionSetup \{\n([\s\S]*?)\n\}/)[1];
  const names = [...fields.matchAll(/^ {4}pub (\w+):/gm)].map((m) => m[1]).sort();
  assert.deepEqual(names, Object.keys(FIRST).sort());
  const there = [...html.matchAll(/ data-(?:word|tone-of|toggle|key)="([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(there, names);
  // The colours are the app's, and each has one in the stylesheet.
  const tones = [...rust.match(/pub const TONES: \[&str; \d+\] = \[([^\]]+)\]/)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
  const p = await settingsPage();
  assert.deepEqual(p.find('[data-tone-of="back_tone"]').children.map((b) => b.dataset.tone), tones);
  for (const tone of tones) assert.match(read("attackdirection.css"), new RegExp(`\\[data-tone="${tone}"\\] \\{ --tone: var\\(--[\\w-]+\\); \\}`));
  // The same limits as the app's.
  assert.match(rust, /WORD_MOST: usize = 24;/);
  assert.equal([...html.matchAll(/ maxlength="24"/g)].length, 3);
  assert.match(rust, /SIZES: RangeInclusive<u16> = 50\.\.=300;/);
  assert.match(html, /min="50" max="300" step="10" data-key="size"/);
  assert.match(rust, /STAYS: RangeInclusive<u16> = 1\.\.=5;/);
  assert.match(html, /min="1" max="5" step="1" data-key="stays"/);
});

test("a word is saved once you stop typing it, and never written over meanwhile", async () => {
  const p = await settingsPage();
  const input = p.find('[data-word="back_word"]');
  assert.equal(input.value, "BEHIND");
  p.doc.activeElement = input;
  for (const text of ["", "b", "ba"]) {
    input.value = text;
    input.on.input();
    p.on(100);
  }
  assert.deepEqual(p.sent, [], "not a save a key");
  // Something else set meanwhile: what's typed stays as it is.
  p.find('[data-toggle="side"]').on.click();
  await settle();
  assert.equal(input.value, "ba");
  p.on(300);
  await settle();
  assert.deepEqual(p.sent, [{ side: false }, { back_word: "ba" }]);
  // Emptied and left: saved at once, and shown as the app kept it.
  input.value = " ";
  input.on.input();
  input.blur();
  await settle();
  assert.deepEqual(p.sent.at(-1), { back_word: " " });
  assert.equal(input.value, "BEHIND");
  assert.equal(p.sent.length, 3);
  p.on(1000);
  assert.equal(p.sent.length, 3, "once");
  // Reset: all as at first, and nothing typed comes after it.
  p.doc.activeElement = input;
  input.value = "x";
  input.on.input();
  p.doc.activeElement = null;
  await p.reset();
  p.on(1000);
  assert.equal(p.sent.length, 3);
  assert.equal(input.value, "BEHIND");
  assert.equal(p.find('[data-toggle="side"]').attributes["aria-pressed"], "true");
});

test("Enter or leaving a word saves it at once, and the old one doesn't come back meanwhile", async () => {
  const p = await settingsPage();
  const input = p.find('[data-word="back_word"]');
  for (const [word, done] of [["flank", () => input.on.keydown({ key: "Enter" })], ["rear", () => input.blur()]]) {
    p.doc.activeElement = input;
    input.value = word;
    input.on.input();
    input.on.keydown({ key: "a" });
    assert.notDeepEqual(p.sent.at(-1), { back_word: word }, "still typing");
    done();
    assert.deepEqual(p.sent.at(-1), { back_word: word });
    assert.equal(input.value, word, "before the app has answered");
    await settle();
    assert.equal(input.value, word);
  }
  assert.equal(p.sent.length, 2);
  // Left with nothing typed: shown as it's kept, and nothing's saved.
  p.doc.activeElement = input;
  p.elsewhere({ back_word: "BACK" });
  assert.equal(input.value, "rear");
  input.blur();
  assert.equal(input.value, "BACK");
  assert.equal(p.sent.length, 2);
});

test("a change made elsewhere shows in the panel, but not under your hand", async () => {
  const p = await settingsPage();
  const size = p.find('input[data-key="size"]');
  const typed = p.find('[data-word="back_word"]');
  typed.value = "fl";
  typed.on.input();
  p.doc.activeElement = size;
  size.value = "150";
  p.elsewhere({ back_word: "BACK", side_word: "flank", front: false, size: 120, stays: 4 });
  assert.equal(p.find('[data-word="side_word"]').value, "flank");
  assert.equal(p.find('[data-toggle="front"]').attributes["aria-pressed"], "false");
  assert.equal(p.find('input[data-key="stays"]').value, 4);
  assert.equal(typed.value, "fl", "a word on its way");
  assert.equal(size.value, "150", "a slider being dragged");
  // Let go of, it's where the setting is.
  p.doc.activeElement = null;
  p.elsewhere({});
  assert.equal(size.value, 120);
});

// (On a smaller screen the others' boxes, most of them of a fixed size, leave no room for
// it near your character.)
test("its first place, and the status effects', is clear of every other widget's, on screens from 1440 x 900 and 1536 x 864 up", () => {
  const defaults = new Function(`return ${read("hud.js").match(/\nconst DEFAULTS = (\{[\s\S]*?\n\});/)[1]}`)();
  const names = Object.keys(defaults);
  assert.ok(names.length > 25 && names.includes("attack-direction") && names.includes("status-effects"));
  for (const [W, H] of [[1440, 900], [1536, 864], [1600, 900], [1707, 960], [1920, 1080], [1920, 1200], [2560, 1080], [2560, 1440], [3440, 1440], [3840, 2160]]) {
    const box = ({ x, y, w, h }) => ({ left: x * W, top: y * H, right: x * W + (w <= 1 ? w * W : w), bottom: y * H + h });
    for (const its of ["attack-direction", "status-effects"]) {
      const mine = box(defaults[its]);
      assert.ok(mine.right <= W && mine.bottom <= H, `${its} at ${W} x ${H}`);
      for (const name of names.filter((n) => n !== its)) {
        const r = box(defaults[name]);
        assert.ok(r.right <= mine.left || r.left >= mine.right || r.bottom <= mine.top || r.top >= mine.bottom, `${its} over ${name} at ${W} x ${H}`);
      }
    }
  }
});

for (const [name, fn] of tests) {
  await fn();
  console.log(`ok ${name}`);
}
console.log(`${tests.length} passed`);
