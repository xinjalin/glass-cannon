// The arrange menu's groups of widgets (ui/hud.js), the overlay's script run as it is on a
// stand-in page: node crates/glass-cannon/ui-tests/arrange.test.mjs (exits non-zero on a
// failure).
//
// What it holds the menu to: every widget is in it once, in a group (one no group names in
// "other"); a group says how many of its widgets are on; at first every group is folded, and
// from then on what's folded is what you left folded, whatever is in the PC's storage; none
// opens by itself; the buttons ask for the right widget; a change redraws nothing but what
// changed, so the list stays where it's scrolled to; and nothing's made or read while not
// arranging. And where a widget's settings panel opens: clear of what the widget shows past
// its box. And its guides' part (what lines up with what is lineups.test.mjs's): the switches
// and your own lines kept with the layout and back again, the guides there only during a
// drag, the keys held with it, and a widget moved a pixel at a time. And the launcher's look
// (ui/arrange.css, ui/arrangelook.html; what those are is arrangelook.test.mjs's): there only
// while arranging. And Reset layout, which asks first.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const source = read("hud.js");
// Loaded before it, as the page does.
const lineups = read("lineups.js");
const html = read("hud.html");
// (theme.js's own, as far as this page asks for it. What each widget's glass does is
// glass.test.mjs's.)
const glassOf = new Function(`${read("theme.js").match(/^const glassOf = .*$/m)[0]} return glassOf;`)();

// An element with what the script uses of one. Its list of children is only changed by
// append and replaceChildren, and as in a browser, one emptied is scrolled back to the top.
class El {
  constructor(tag, doc = null) {
    Object.assign(this, { tag, doc, id: "", className: "", type: "", title: "", hidden: false, dataset: {}, scrollTop: 0, rebuilt: 0, children: [], parent: null, text: "", attrs: {}, on: {}, offsetWidth: 0, offsetHeight: 0 });
    this.style = {
      setProperty(k, v) {
        this[k] = v;
      },
      removeProperty(k) {
        delete this[k];
      },
      getPropertyValue(k) {
        return this[k] || "";
      },
    };
    const names = () => this.className.split(" ").filter(Boolean);
    this.classList = {
      contains: (c) => names().includes(c),
      add: (c) => this.classList.toggle(c, true),
      remove: (c) => this.classList.toggle(c, false),
      toggle: (c, on = !names().includes(c)) => {
        this.className = [...names().filter((n) => n !== c), ...(on ? [c] : [])].join(" ");
        return on;
      },
    };
  }
  get textContent() {
    return this.text + this.children.map((c) => c.textContent).join("");
  }
  set textContent(t) {
    this.children = [];
    this.text = String(t);
  }
  set innerHTML(_) {
    throw new Error("text is set with textContent, never innerHTML");
  }
  append(...els) {
    for (const el of els) el.parent = this;
    this.children.push(...els);
  }
  replaceChildren(...els) {
    this.children = [];
    this.scrollTop = 0;
    this.rebuilt += 1;
    this.append(...els);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  getAttribute(k) {
    return this.attrs[k] ?? null;
  }
  get parentElement() {
    return this.parent;
  }
  get offsetLeft() {
    return parseFloat(this.style.left) || 0;
  }
  contains(el) {
    for (; el; el = el.parent) if (el === this) return true;
    return false;
  }
  // (By its tag only.)
  closest(tag) {
    return this.tag === tag ? this : this.parent && this.parent.closest(tag);
  }
  focus() {
    this.doc.activeElement = this;
    this.doc.fire("focusin", { target: this });
  }
  fire(type) {
    for (const fn of [...(this.on[type] || [])]) fn({ type });
  }
  addEventListener(type, fn) {
    (this.on[type] ||= []).push(fn);
  }
  removeEventListener(type, fn) {
    this.on[type] = (this.on[type] || []).filter((f) => f !== fn);
  }
  setPointerCapture() {}
  // The mouse on it: pressed, moved or let go at (x, y), with these keys held.
  mouse(type, x, y, keys = {}, target = this) {
    for (const fn of [...(this.on[type] || [])]) fn({ button: 0, pointerId: 1, clientX: x, clientY: y, target, ctrlKey: false, shiftKey: false, altKey: false, stopPropagation() {}, ...keys });
  }
  // `detail` is which click of a double click this is, as the browser counts it.
  click(detail = 1) {
    for (const fn of this.on.click || []) fn({ detail, stopPropagation() {} });
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  getBoundingClientRect() {
    return this.rect || { left: 0, top: 0, width: 0, height: 0 };
  }
}

// The PC's storage, kept from one page to the next.
function storage(kept = {}) {
  return {
    kept,
    asked: 0,
    getItem(k) {
      this.asked += 1;
      return Object.hasOwn(kept, k) ? kept[k] : null;
    },
    setItem(k, v) {
      kept[k] = String(v);
    },
  };
}

const settle = async (n = 10) => {
  for (; n; n -= 1) await new Promise((ok) => setImmediate(ok));
};

// What hud.html has, one in another, each with what the script reads of it.
function bodyOf(byId, doc) {
  const top = new El("body", doc);
  let at = top;
  for (const [, end, tag, attrs, text] of html.replace(/<!--[\s\S]*?-->/g, "").replace(/[\s\S]*<body>/, "").matchAll(/<(\/?)(\w+)([^>]*)>([^<]*)/g)) {
    if (end) {
      at = at.parent || top;
      continue;
    }
    const el = new El(tag, doc);
    for (const [, k, v = ""] of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      if (k === "id" || k === "title" || k === "type") el[k] = v;
      else if (k === "class") el.className = v;
      else if (k === "hidden") el.hidden = true;
      else el.attrs[k] = v;
    }
    el.text = text.trim();
    if (el.id) byId.set(el.id, el);
    at.append(el);
    if (tag !== "input") at = el;
  }
  return top;
}

// The overlay's page, started with these widgets on and these that fade.
async function overlay({ on = [], fades = [], localStorage = storage(), script = source, layout = null, answers = {} } = {}) {
  const byId = new Map();
  const made = [];
  const listeners = {};
  const document = {
    hidden: false,
    activeElement: null,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => {
      const el = new El(tag, document);
      made.push(el);
      return el;
    },
    // A widget by its name (it's there if it's on).
    querySelector: (sel) => {
      const [, id] = sel.match(/^\.widget\[data-widget="([\w-]+)"\](?::not\(\[hidden\]\))?$/) || assert.fail(`not known here: ${sel}`);
      return byId.get("widgets").children.find((el) => el.dataset.widget === id) || null;
    },
    // The widgets there are: the side ones the script has made.
    querySelectorAll: (sel) => {
      const widgets = [...byId.get("widgets").children];
      if (sel === ".gear") return widgets.flatMap((w) => w.children.filter((c) => c.className === "gear"));
      return /^\.widget(\[data-side\]|:not\(\[hidden\]\))?$/.test(sel) ? widgets : [];
    },
    addEventListener: (type, fn) => (listeners[type] ||= []).push(fn),
    fire: (type, e) => (listeners[type] || []).forEach((fn) => fn(e)),
    fonts: { asked: [], load: async (f) => document.fonts.asked.push(f) },
  };
  const root = new El("html", document);
  Object.assign(document, { documentElement: root, head: new El("head", document), body: bodyOf(byId, document) });
  // (The page's own widgets aren't these tests': only the side ones the script makes.)
  byId.get("widgets").children = [];
  byId.get("widget-panel-frame").contentWindow = { its: "the panel's page" };
  const heard = {};
  const tell = (name, payload) => Promise.all((heard[name] || []).map((fn) => fn({ payload })));
  const said = [];
  const onWindow = { resize: [], blur: [] };
  const sent = [];
  // Its timers, by a clock of the test's own (wait).
  const clock = { now: 0, next: 1, timers: new Map() };
  // hooks.appearance, once a test sets it, is what a change of theme or text size does to the page.
  const hooks = {};
  // The layout as the app keeps it.
  const kept = { layout };
  const page = {
    setTimeout: (fn, ms = 0) => {
      clock.timers.set(clock.next, { fn, at: clock.now + ms });
      return clock.next++;
    },
    clearTimeout: (id) => clock.timers.delete(id),
    window: {
      __TAURI__: {
        core: {
          invoke: async (cmd, args) => {
            sent.push([cmd, args]);
            if (answers[cmd]) return answers[cmd](args);
            if (cmd === "widgets_shown") return on;
            if (cmd === "widgets_fading") return fades;
            if (cmd === "appearance") return hooks.appearance ? {} : null;
            if (cmd === "hud_layout") return kept.layout;
            if (cmd === "set_hud_layout") kept.layout = JSON.parse(JSON.stringify(args.layout));
            return null;
          },
        },
        event: {
          listen: async (name, fn) => {
            (heard[name] ||= []).push(fn);
            return () => (heard[name] = heard[name].filter((f) => f !== fn));
          },
        },
      },
      addEventListener: (type, fn) => (type === "message" ? said : onWindow[type]).push(fn),
    },
    document,
    localStorage,
    innerWidth: 1920,
    innerHeight: 1080,
    applyAppearance: (a) => hooks.appearance?.(a),
    glassOf,
    onTick() {},
    setText: (el, text) => {
      if (el.textContent !== text) el.textContent = text;
    },
  };
  // The screen's size as the script reads it, which a test can change.
  const screen = { w: page.innerWidth, h: page.innerHeight };
  delete page.innerWidth;
  delete page.innerHeight;
  new Function(...Object.keys(page), "screen", `with ({ get innerWidth() { return screen.w; }, get innerHeight() { return screen.h; } }) {\n${lineups}\n${script}\n}`)(...Object.values(page), screen);
  await settle();
  const list = byId.get("menu-widgets");
  // The menu as it reads: each group's header, and its rows if it's open.
  const groups = () => {
    const out = [];
    for (let i = 0; i < list.children.length; i += 2) {
      const [head, rows] = [list.children[i], list.children[i + 1]];
      assert.equal(head.tag, "button", "a group's header is a button");
      assert.equal(head.attrs["aria-controls"], rows.id);
      const [mark, name, count] = head.children;
      const open = !rows.hidden;
      assert.equal(head.attrs["aria-expanded"], String(open));
      assert.deepEqual([mark.className, mark.textContent], ["ar-i small i-right", ""], "a drawn sign, which arrange.css turns by aria-expanded");
      assert.equal(mark.attrs["aria-hidden"], "true", "aria-expanded says it; the mark isn't read out as well");
      const lines = rows.children.filter((c) => !c.hidden);
      assert.ok(lines.every((l) => l.classList.contains("menu-line") && l.children.length === 3), "a line a widget: its name, fades or stays, on or off");
      out.push({
        name: name.textContent,
        count: count.textContent,
        dim: count.classList.contains("none"),
        open,
        head,
        rows: lines.map((line) => ({ line, name: line.children[0].textContent, label: line.children[0], fade: line.children[1], on: line.children[2] })),
      });
    }
    return out;
  };
  // The launcher's look on its way: its sheet, and the frame nobody sees.
  const sheet = () => document.head.children.find((el) => el.href === "arrange.css");
  const frame = () => document.body.children.find((el) => el.src === "arrangelook.html");
  return {
    window: page.window,
    document,
    root,
    sheet,
    frame,
    // Its timers' time goes on.
    wait: async (ms) => {
      const until = clock.now + ms;
      for (;;) {
        const [id, t] = [...clock.timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0] || [];
        if (!t) break;
        clock.timers.delete(id);
        clock.now = t.at;
        t.fn();
        await settle();
      }
      clock.now = until;
      await settle();
    },
    // The look comes: these colours, by a skin of the test's own (skin.js as far as hud.js knows
    // it; the order things are told in is its draw's: the pages, then those that follow).
    async dress(colours = ["#111111", "#222222", "#333333", "#444444"]) {
      const its = new El("html", document);
      const skin = { pages: [], followers: [], listening: [], asked: 0 };
      skin.draw = (c) => {
        ["--acc", "--acc2", "--acc-ink", "--ground"].forEach((v, i) => its.style.setProperty(v, c[i]));
        for (const f of skin.pages) if (f.seen()) f.redo({ saved: "appearance" });
        for (const f of skin.followers) f();
      };
      frame().contentDocument = { documentElement: its };
      frame().contentWindow = {
        GCSkin: {
          follow: (fn) => skin.followers.push(fn),
          start: (ask, listen) => listen("launcher-look", (e) => skin.draw(e.payload)),
          stands: async () => {
            skin.asked += 1;
            skin.draw(colours);
          },
          page: (a) => ({ ...a, inTheLook: true }),
          join: (w, redo, seen) => skin.pages.push({ w, redo, seen }),
        },
      };
      sheet().fire("load");
      frame().fire("load");
      await settle();
      return skin;
    },
    colours: () => ["--acc", "--acc2", "--acc-ink", "--ground"].map((v) => root.style.getPropertyValue(v)),
    // The mouse pressed on something, as the page hears it: the document first.
    pressed: (el) => document.fire("pointerdown", { target: el }),
    key: (key) => document.fire("keydown", { key, target: document.activeElement }),
    blur: () => onWindow.blur.forEach((fn) => fn()),
    listening: (name) => (heard[name] || []).length,
    byId,
    list,
    made,
    sent,
    localStorage,
    groups,
    group: (name) => groups().find((g) => g.name === name),
    open: () => groups().filter((g) => g.open).map((g) => g.name),
    arrange: (yes = true) => tell("hud-edit", yes),
    show: (names) => tell("hud-widgets", names),
    fade: (names) => tell("hud-fading", names),
    hear: tell,
    // A widget's or a panel's page to the overlay's.
    message: (data) => said.forEach((fn) => fn({ data })),
    resize: (w, h) => {
      Object.assign(screen, { w, h });
      onWindow.resize.forEach((fn) => fn());
    },
    hooks,
    press: (id) => byId.get(id).click(),
    kept,
    widget: (id) => byId.get("widgets").children.find((el) => el.dataset.widget === id),
    // The guides there are now, and your own lines.
    guides: () => byId.get("met-guides").children,
    lines: () => byId.get("own-lines").children,
  };
}

// Everything under an element, and the guides' part of the menu: its buttons by what's on
// them (a kind's switch by the kind's name, an arrow by the way its sign points; the first of
// a way is a pixel, the second a step of the grid).
const under = (el) => el.children.flatMap((c) => [c, ...under(c)]);
function guidesMenu(p) {
  const all = under(p.byId.get("menu-guides"));
  const buttons = all.filter((el) => el.tag === "button");
  const switches = Object.fromEntries(buttons.filter((b) => b.className === "menu-switched").map((b) => [b.textContent, b]));
  return {
    head: buttons[0],
    body: p.byId.get("menu-guides").children[1],
    switches,
    button: (text, n = 0) => buttons.filter((b) => b.textContent === text)[n],
    arrow: (way, n = 0) => buttons.filter((b) => b.children.length === 1 && b.children[0].classList.contains(`i-${way}`))[n],
    says: (name) => all.find((el) => el.classList.contains(name)).textContent,
  };
}
// The menu and the panel with a size and a place, as arrange.css gives them at text 14: the
// menu in the middle until it's put somewhere else, the panel as high as it's made.
function laidOut(p) {
  const [menu, head, panel, frame] = ["arrange-menu", "menu-head", "widget-panel", "widget-panel-frame"].map((id) => p.byId.get(id));
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const none = rect(0, 0, 0, 0);
  const at = (el, first) => ["left", "top"].map((k, i) => (el.style[k] ? parseFloat(el.style[k]) : first[i]));
  menu.high = 423;
  menu.getBoundingClientRect = () => (menu.hidden ? none : rect(...at(menu, [(1920 - 348) / 2, 14]), 348, menu.high));
  head.getBoundingClientRect = () => (menu.hidden ? none : { ...menu.getBoundingClientRect(), ...rect(menu.getBoundingClientRect().left, menu.getBoundingClientRect().top, 348, 44) });
  const high = () => (panel.hidden ? 0 : parseFloat(panel.style.height) || 640);
  panel.wide = 460;
  Object.defineProperties(panel, { offsetWidth: { get: () => (panel.hidden ? 0 : panel.wide) }, offsetHeight: { get: high } });
  // (Its strip, and the room round the page.)
  Object.defineProperty(frame, "offsetHeight", { get: () => (panel.hidden ? 0 : high() - 62) });
  panel.getBoundingClientRect = () => (panel.hidden ? none : rect(...at(panel, [0, 0]), panel.wide, high()));
  // Each widget where the script has put it.
  for (const w of p.byId.get("widgets").children) w.getBoundingClientRect = () => rect(...boxOf(w));
  return { menu, head, panel, frame };
}
// The user's combat text (their screen's place of it, on this one): damage dealt on the
// right of the middle (960), damage taken beside it.
const COMBAT = {
  _grid: 8,
  "combat-text": { x: 1235 / 1920, y: 453 / 1080, w: 160, h: 212 },
  "combat-text-taken": { x: 1453 / 1920, y: 453 / 1080, w: 160, h: 214 },
};
const boxOf = (el) => ["left", "top", "width", "height"].map((k) => Math.round(parseFloat(el.style[k]) * 100) / 100);

const LABELS = new Function(`${source.match(/^const LABELS = \[[\s\S]*?^\];$/m)[0]} return LABELS;`)();
const ALL = LABELS.map(([id]) => id);
const NAMES = ["meter and fight", "your character", "combat text", "action bars", "party", "bosses", "world", "system"];

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}

// Which widget each row is for, by what its button asks for.
function widgetsOf(p, rows) {
  return rows.map((r) => {
    p.sent.length = 0;
    r.on.click();
    return p.sent[0][1].name;
  });
}

await test("every widget is in one group, in the menu's order", async () => {
  const p = await overlay({ on: ALL });
  p.arrange();
  assert.deepEqual(p.groups().map((g) => g.name), NAMES);
  const listed = p.groups().map((g) => widgetsOf(p, g.rows));
  assert.deepEqual(listed, [
    ["meter", "target", "stagger", "attack-direction", "death-popup"],
    ["player", "vitals", "cast-bar", "cooldowns", "status-effects"],
    ["combat-text", "combat-text-taken", "combat-text-healed", "combat-text-heals"],
    ["action-bar", "action-bar-2", "action-bar-3", "action-bar-4", "action-bar-5", "action-bar-6"],
    ["party", "party-cooldowns"],
    ["boss-warnings", "boss-timers"],
    ["timers", "timer-pins", "cubes", "pets", "farm", "market-pins"],
    ["character-notice"],
  ]);
  assert.deepEqual(listed.flat().sort(), [...ALL].sort(), "each once, and none left out");
  assert.deepEqual(p.group("combat text").rows.map((r) => r.name), ["damage dealt", "damage taken", "healing received", "healing done"]);
  assert.deepEqual(p.group("meter and fight").rows.map((r) => r.name), ["meter", "target frame", "stagger bar", "attack direction", "death popup"]);
});

await test("a widget no group names still shows, in a last group", async () => {
  const script = source.replace("const LABELS = [\n", 'const LABELS = [\n  ["made-up", "made-up widget"],\n');
  assert.notEqual(script, source);
  const p = await overlay({ on: ["made-up"], script });
  p.arrange();
  assert.deepEqual(p.groups().map((g) => g.name), [...NAMES, "other"]);
  assert.deepEqual(p.open(), []);
  p.group("other").head.click();
  assert.deepEqual(p.open(), ["other"]);
  assert.deepEqual(p.group("other").rows.map((r) => r.name), ["made-up widget"]);
  assert.deepEqual(widgetsOf(p, p.group("other").rows), ["made-up"]);
});

await test("a header says how many of its widgets are on", async () => {
  const p = await overlay({ on: ["meter", "combat-text", "combat-text-taken", "action-bar-3"] });
  p.arrange();
  const counts = () => Object.fromEntries(p.groups().map((g) => [g.name, g.count]));
  assert.deepEqual(counts(), { "meter and fight": "1 of 5 on", "your character": "none on", "combat text": "2 of 4 on", "action bars": "1 of 2 on", party: "none on", bosses: "none on", world: "none on", system: "none on" });
  assert.deepEqual(p.groups().filter((g) => g.dim).map((g) => g.name), ["your character", "party", "bosses", "world", "system"]);
  p.show(["meter", "target", "party"]);
  assert.equal(p.group("meter and fight").count, "2 of 5 on");
  assert.equal(p.group("combat text").count, "none on");
  assert.equal(p.group("party").count, "1 of 2 on");
  assert.equal(p.group("party").dim, false);
});

await test("at first every group is folded, whatever is on", async () => {
  for (const on of [[], ["target", "party", "farm"], ALL]) {
    const p = await overlay({ on });
    p.arrange();
    assert.deepEqual(p.groups().map((g) => g.name), NAMES);
    assert.deepEqual(p.open(), []);
    p.arrange(false);
    p.arrange();
    assert.deepEqual(p.open(), []);
    assert.deepEqual(p.localStorage.kept, {}, "nothing's kept until you fold or open one");
  }
});

await test("nothing opens or folds when a widget comes on or goes off", async () => {
  const p = await overlay({ on: ["target"] });
  p.arrange();
  p.show(["target", "boss-timers"]);
  assert.equal(p.group("bosses").count, "1 of 2 on");
  assert.deepEqual(p.open(), []);
  p.group("bosses").head.click();
  // Its last widget off: its rows stay under the mouse.
  p.show(["target", "farm"]);
  assert.equal(p.group("bosses").count, "none on");
  assert.deepEqual(p.open(), ["bosses"]);
  p.show(ALL);
  assert.deepEqual(p.open(), ["bosses"]);
});

await test("each button of a row says what it is by itself: the columns have no titles", async () => {
  const p = await overlay({ on: ALL });
  p.arrange();
  assert.ok(!/menu-cols/.test(html));
  const rows = p.groups().flatMap((g) => g.rows);
  assert.equal(rows.length, ALL.length);
  for (const [i, r] of rows.entries()) {
    const whole = new Map(LABELS).get(widgetsOf(p, [r])[0]);
    assert.deepEqual([r.on.attrs.role, r.on.attrs["aria-label"], r.on.title, r.on.textContent], ["switch", `${whole} on the overlay`, `Show or hide the ${whole}`, ""], `row ${i}`);
    assert.match(r.fade.textContent, /^(Fades|Stays)$/);
    assert.ok(r.fade.title.startsWith(`The ${whole} `));
    assert.ok(r.label.tag === "button" && r.label.title.startsWith(`The ${whole}: pick it`));
  }
});

await test("what you fold stays folded, redrawn or started again", async () => {
  const on = ["meter", "party"];
  const p = await overlay({ on });
  p.arrange();
  for (const name of ["meter and fight", "party", "world"]) p.group(name).head.click();
  assert.deepEqual(p.open(), ["meter and fight", "party", "world"]);
  p.group("party").head.click();
  const left = ["meter and fight", "world"];
  assert.deepEqual(p.open(), left);
  p.show([...on, "player"]);
  p.fade(["party"]);
  assert.deepEqual(p.open(), left);
  p.arrange(false);
  p.arrange();
  assert.deepEqual(p.open(), left);
  assert.deepEqual(JSON.parse(p.localStorage.kept["arrange-folded"]).sort(), ["action-bars", "bosses", "character", "combat-text", "party", "system"]);

  const again = await overlay({ on: [...on, "player"], localStorage: storage(p.localStorage.kept) });
  again.arrange();
  assert.deepEqual(again.open(), left);
  again.group("party").head.click();
  assert.deepEqual(again.open(), ["meter and fight", "party", "world"]);
});

await test("a group new since then starts folded too", async () => {
  const kept = { "arrange-folded": '["fight"]', "arrange-groups": '["fight","world"]' };
  const p = await overlay({ on: ["meter", "party"], localStorage: storage(kept) });
  p.arrange();
  assert.deepEqual(p.open(), ["world"]);
});

await test("storage with something else in it, or none that works, is no trouble", async () => {
  for (const bad of ["", "{", "null", "7", '{"fight":true}', '"fight"', "[1,null,{}]"]) {
    const p = await overlay({ on: ["meter"], localStorage: storage({ "arrange-folded": bad }) });
    p.arrange();
    assert.deepEqual(p.open(), [], bad);
  }
  // The folded ones lost, the groups there were aren't all taken for open.
  const half = await overlay({ on: ["meter"], localStorage: storage({ "arrange-folded": "{", "arrange-groups": '["world","party"]' }) });
  half.arrange();
  assert.deepEqual(half.open(), []);
  const none = () => {
    throw new Error("no storage here");
  };
  const p = await overlay({ on: ["meter"], localStorage: { getItem: none, setItem: none } });
  p.arrange();
  assert.deepEqual(p.open(), []);
  p.group("world").head.click();
  assert.deepEqual(p.open(), ["world"], "it folds and opens all the same");
});

await test("a row's buttons ask for its widget, and say how it stands", async () => {
  const p = await overlay({ on: ["meter", "combat-text-healed"], fades: ["meter"] });
  p.arrange();
  const row = p.group("combat text").rows[2];
  assert.equal(row.name, "healing received");
  p.sent.length = 0;
  row.on.click();
  row.fade.click();
  assert.deepEqual(p.sent, [
    ["toggle_widget", { name: "combat-text-healed" }],
    ["toggle_widget_fade", { name: "combat-text-healed" }],
  ]);
  const says = (r) => [r.on.attrs["aria-checked"], r.line.classList.contains("off"), r.fade.textContent, r.fade.attrs["aria-pressed"]];
  assert.deepEqual(says(row), ["true", false, "Stays", "false"]);
  assert.equal(row.on.title, "Show or hide the combat text: healing received");
  assert.equal(row.fade.title, "The combat text: healing received always shows: click to have it fade outside combat");
  assert.deepEqual(says(p.group("meter and fight").rows[0]), ["true", false, "Fades", "true"]);
  p.show(["meter"]);
  p.fade(["combat-text-healed"]);
  assert.deepEqual(says(row), ["false", true, "Fades", "true"]);
  assert.equal(row.fade.title, "The combat text: healing received fades outside combat: click to keep it shown");
});

await test("action bars 2 to 6 only once added", async () => {
  const p = await overlay({ on: ["action-bar"] });
  p.arrange();
  const bars = () => p.group("action bars").rows.map((r) => r.name);
  assert.deepEqual(bars(), ["bar 1"]);
  assert.equal(p.group("action bars").count, "1 of 1 on");
  p.show(["action-bar-2", "action-bar-5"]);
  assert.deepEqual(bars(), ["bar 1", "bar 2", "bar 5"]);
  assert.equal(p.group("action bars").count, "2 of 3 on");
  p.show(["action-bar-5"]);
  assert.deepEqual(bars(), ["bar 1", "bar 5"]);
});

await test("Open all and Fold all, remembered too", async () => {
  const p = await overlay({ on: ["meter"] });
  p.arrange();
  p.press("menu-open-all");
  assert.deepEqual(p.open(), NAMES);
  let again = await overlay({ localStorage: storage({ ...p.localStorage.kept }) });
  again.arrange();
  assert.deepEqual(again.open(), NAMES);
  p.press("menu-fold-all");
  assert.deepEqual(p.open(), []);
  again = await overlay({ on: ALL, localStorage: storage({ ...p.localStorage.kept }) });
  again.arrange();
  assert.deepEqual(again.open(), []);
});

await test("a change leaves the list where it's scrolled to, and its rows the same", async () => {
  const p = await overlay({ on: ALL });
  p.arrange();
  const before = p.groups().flatMap((g) => g.rows.map((r) => r.on));
  assert.equal(p.list.rebuilt, 1);
  p.list.scrollTop = 120;
  p.show(ALL.filter((id) => id !== "farm"));
  p.fade(["farm"]);
  p.group("party").head.click();
  p.group("party").head.click();
  assert.equal(p.list.scrollTop, 120);
  assert.equal(p.list.rebuilt, 1, "made once");
  const after = p.groups().flatMap((g) => g.rows.map((r) => r.on));
  assert.ok(before.length === after.length && before.every((b, i) => b === after[i]), "the same buttons (one with the keyboard's focus keeps it)");
});

await test("a menu moved by its title stays on the screen as it grows", async () => {
  const p = await overlay({ on: ["meter"] });
  p.arrange();
  const menu = p.byId.get("arrange-menu");
  menu.rect = { left: 30, top: 700, width: 300, height: 600 };
  p.press("menu-open-all");
  assert.equal(menu.style.top, undefined, "where the page puts it, until it's moved");
  menu.style.top = "700px";
  p.press("menu-open-all");
  assert.deepEqual([menu.style.left, menu.style.top], ["30px", "480px"]);
});

await test("larger text keeps a moved menu on the screen too", async () => {
  const p = await overlay({ on: ["meter"] });
  p.arrange();
  const menu = p.byId.get("arrange-menu");
  menu.style.top = "700px";
  menu.rect = { left: 1700, top: 700, width: 300, height: 380 };
  p.press("menu-fold-all");
  assert.deepEqual([menu.style.left, menu.style.top], ["1620px", "700px"]);
  // The text made larger in the settings window: the menu grows where it stands.
  p.hooks.appearance = () => (menu.rect = { left: 1620, top: 700, width: 380, height: 480 });
  await p.hear("appearance", { font_size: 18 });
  assert.deepEqual([menu.style.left, menu.style.top], ["1540px", "600px"]);
  // A setup taken in, with larger text still: the menu is drawn before the text changes.
  menu.rect = { left: 1540, top: 600, width: 380, height: 480 };
  p.hooks.appearance = () => (menu.rect = { left: 1540, top: 600, width: 400, height: 500 });
  await p.hear("setup-imported");
  assert.deepEqual([menu.style.left, menu.style.top], ["1520px", "580px"]);
});

await test("a double click's second click on another button does nothing", async () => {
  // A group opened at the screen's foot moves the menu up, and another button under the pointer.
  const p = await overlay({ on: ["meter", "party"] });
  p.arrange();
  p.group("party").head.click(1);
  const row = p.group("party").rows[1];
  p.sent.length = 0;
  row.fade.click(2);
  row.on.click(3);
  assert.deepEqual(p.sent, [], "not the button that was clicked first");
  assert.deepEqual(p.open(), ["party"]);
  row.fade.click(1);
  row.fade.click(2);
  assert.deepEqual(p.sent.map(([cmd]) => cmd), ["toggle_widget_fade", "toggle_widget_fade"], "twice on one button is still twice");
  // A header under the pointer after the move isn't folded by it either; its own double click is.
  p.group("world").head.click(2);
  assert.deepEqual(p.open(), ["party"]);
  p.group("world").head.click(1);
  p.group("world").head.click(2);
  assert.deepEqual(p.open(), ["party"]);
  // Open all at the screen's foot moves the menu most of all: the button now under the
  // pointer isn't pressed, even if it was the last one pressed before.
  row.on.click(1);
  p.sent.length = 0;
  p.press("menu-open-all");
  row.on.click(2);
  assert.deepEqual(p.sent, []);
  p.press("menu-fold-all");
  p.group("party").head.click(1);
  // The keyboard's click has no count.
  p.group("bosses").head.click(0);
  assert.deepEqual(p.open(), ["party", "bosses"]);
});

await test("nothing's drawn or read while not arranging", async () => {
  const p = await overlay({ on: ["meter"] });
  p.show(["meter", "party"]);
  p.fade(["meter"]);
  assert.equal(p.list.children.length, 0);
  assert.equal(p.localStorage.asked, 0);
  assert.equal(p.made.filter((el) => /menu/.test(el.className)).length, 0);
  p.arrange();
  assert.equal(p.list.children.length, 2 * NAMES.length);
  const asked = p.localStorage.asked;
  assert.ok(asked > 0);
  p.arrange(false);
  p.show([]);
  assert.equal(p.group("party").count, "1 of 2 on", "left as it was");
  p.arrange();
  assert.equal(p.group("party").count, "none on");
  assert.equal(p.localStorage.asked, asked, "read once");
});

await test("a widget's settings open clear of what it shows past its box", async () => {
  // Where the panel (380 px wide) opens beside a widget there, on a screen 1920 px wide.
  const opened = async (widget, rect) => {
    const p = await overlay({ on: [widget] });
    p.arrange();
    await p.dress();
    const panel = p.byId.get("widget-panel");
    assert.equal(panel.hidden, true);
    Object.assign(panel, { offsetWidth: 380, offsetHeight: 500 });
    p.widget(widget).rect = { ...rect, right: rect.left + rect.width };
    p.message({ type: "gc-open-settings", widget });
    await p.wait(200);
    assert.equal(panel.hidden, false);
    p.message({ type: "gc-panel-height", height: 400 });
    return parseFloat(panel.style.left);
  };
  const at = (left, width = 200) => ({ left, width, top: 300 });
  // A combat text area's numbers go up to 120 px past its box: as it is at first...
  assert.equal(await opened("combat-text", at(1075)), 1075 + 200 + 120 + 12);
  // ...with no room for that on its right, on its left...
  assert.equal(await opened("combat-text", at(1300)), 1300 - 120 - 12 - 380);
  // ...and with none on either, right beside it, as beside a widget that keeps to its box.
  assert.equal(await opened("combat-text", at(400, 1100)), 1512);
  assert.equal(await opened("action-bar", at(1075)), 1075 + 200 + 12);
  assert.equal(await opened("action-bar", at(1500)), 1500 - 12 - 380);
});

await test("a drag shows its guides, and they're gone as it ends", async () => {
  const p = await overlay({ on: ["combat-text", "combat-text-taken"], layout: COMBAT });
  p.arrange();
  const el = p.widget("combat-text-taken");
  assert.deepEqual(boxOf(el), [1453, 453, 160, 214]);
  assert.equal(p.guides().length, 0);
  el.mouse("pointerdown", 1500, 500);
  assert.equal(p.guides().length, 0, "none until it moves");
  // To 527, 455 or so: 525 is as far from the middle as damage dealt (275 px).
  el.mouse("pointermove", 1500 - 926, 502);
  assert.deepEqual(boxOf(el), [525, 453, 160, 214]);
  const has = (name) => p.guides().filter((g) => g.className.split(" ").includes(name));
  assert.deepEqual(has("mirror").filter((g) => g.textContent).map((g) => g.textContent), ["275", "275"]);
  assert.equal(has("met").filter((g) => g.className === "guide h met").length, 1, "level with it");
  assert.deepEqual(has("readout").map((g) => g.textContent), ["left 525 · top 453 · 160 × 214"]);
  // (As many however long it goes on.)
  const count = p.guides().length;
  el.mouse("pointermove", 1500 - 927, 501);
  assert.equal(p.guides().length, count);
  p.sent.length = 0;
  el.mouse("pointerup", 1500 - 927, 501);
  assert.equal(p.guides().length, 0);
  assert.equal(p.sent.filter(([cmd]) => cmd === "set_hud_layout").length, 1);
  assert.ok(Math.abs(p.kept.layout["combat-text-taken"].x * 1920 - 525) < 1e-6);
  // Let go, it stays where it is.
  el.mouse("pointermove", 100, 100);
  assert.deepEqual([boxOf(el)[0], p.guides().length], [525, 0]);
});

await test("the screen's centre lines light up on it, and only then", async () => {
  const p = await overlay({ on: ["combat-text"], layout: COMBAT });
  p.arrange();
  const el = p.widget("combat-text");
  const lit = () => ["centre-x", "centre-y"].map((id) => p.byId.get(id).classList.contains("on"));
  el.mouse("pointerdown", 1300, 500);
  el.mouse("pointermove", 1300 - 353, 500);
  assert.deepEqual([boxOf(el)[0], ...lit()], [880, true, false]);
  el.mouse("pointermove", 1300 - 353, 480);
  assert.deepEqual([boxOf(el)[1], ...lit()], [434, true, true]);
  el.mouse("pointercancel", 0, 0);
  assert.deepEqual([...lit(), p.guides().length], [false, false, 0], "a drag the page is told is off ends too");
});

await test("arranging done, or the widget turned off, in the middle of a drag: it's over", async () => {
  for (const stop of [(p) => p.arrange(false), (p) => p.show(["combat-text"])]) {
    const p = await overlay({ on: ["combat-text", "combat-text-taken"], layout: COMBAT });
    p.arrange();
    const el = p.widget("combat-text-taken");
    el.mouse("pointerdown", 1500, 500);
    el.mouse("pointermove", 1400, 500);
    assert.ok(p.guides().length);
    stop(p);
    assert.equal(p.guides().length, 0);
    const at = JSON.stringify(p.kept.layout);
    el.mouse("pointermove", 1000, 500);
    assert.equal(p.guides().length, 0);
    assert.equal(JSON.stringify(p.kept.layout), at);
  }
});

await test("Ctrl held moves freely, Shift keeps to one way; not while not arranging", async () => {
  const p = await overlay({ on: ["combat-text", "combat-text-taken"], layout: COMBAT });
  const el = p.widget("combat-text-taken");
  el.mouse("pointerdown", 1500, 500);
  el.mouse("pointermove", 1000, 500);
  assert.equal(boxOf(el)[0], 1453);
  p.arrange();
  el.mouse("pointerdown", 1500, 500);
  el.mouse("pointermove", 1500 - 926, 502, { ctrlKey: true });
  assert.deepEqual(boxOf(el).slice(0, 2), [527, 455]);
  el.mouse("pointermove", 1500 - 926, 530, { shiftKey: true });
  assert.deepEqual(boxOf(el).slice(0, 2), [525, 453], "across only");
  el.mouse("pointermove", 1500 - 20, 620, { shiftKey: true });
  assert.deepEqual(boxOf(el).slice(0, 2), [1453, 576], "up and down only (level with nothing: the grid)");
  el.mouse("pointermove", 1500 - 926, 502);
  assert.deepEqual(boxOf(el).slice(0, 2), [525, 453], "let go of, as before");
  el.mouse("pointerup", 0, 0);
});

await test("resized: to another's size, never past the limits a widget has", async () => {
  const p = await overlay({ on: ["combat-text", "combat-text-taken", "target"], layout: { ...COMBAT, "combat-text": { x: 0.3, y: 0.1, w: 300, h: 212 }, target: { x: 0.02, y: 0.6, w: 380 } } });
  p.arrange();
  const el = p.widget("combat-text-taken");
  const grip = (w) => w.children.find((c) => c.className === "grip");
  const drag = (w, dx, dy, keys) => {
    w.mouse("pointerdown", 500, 500, {}, grip(w));
    w.mouse("pointermove", 500 + dx, 500 + dy, keys, grip(w));
  };
  drag(el, 137, -4);
  assert.deepEqual(boxOf(el), [1453, 453, 300, 212]);
  assert.deepEqual(p.guides().filter((g) => /size/.test(g.className) && g.textContent).map((g) => g.textContent), ["= 300", "= 300", "= 212", "= 212"]);
  el.mouse("pointermove", 500 + 137, 540, { shiftKey: true }, grip(el));
  assert.deepEqual(boxOf(el), [1453, 453, 300, 214], "Shift: one way, the other as it was");
  el.mouse("pointermove", -500, -500, {}, grip(el));
  assert.deepEqual(boxOf(el).slice(2), [160, 60]);
  el.mouse("pointerup", 0, 0);
  // One that's as tall as what it shows: its width only.
  const target = p.widget("target");
  const [, , , h] = boxOf(target);
  drag(target, 40, 90);
  assert.equal(boxOf(target)[3], h);
  assert.notEqual(boxOf(target)[2], 380);
  assert.equal(p.kept.layout.target.h, undefined);
  target.mouse("pointerup", 0, 0);
});

await test("the guides' part of the menu: folded at first, then as you left it", async () => {
  const p = await overlay({ on: ["combat-text"] });
  assert.equal(p.byId.get("menu-guides").children.length, 0, "made only once arranging");
  p.arrange();
  let g = guidesMenu(p);
  assert.deepEqual([g.head.attrs["aria-expanded"], g.body.hidden, g.head.attrs["aria-controls"]], ["false", true, g.body.id]);
  assert.match(g.head.textContent, /guides5 of 5 on$/);
  assert.deepEqual(Object.keys(g.switches), ["edges and centres", "mirror", "equal spacing", "same size", "measurements"]);
  g.head.click();
  assert.deepEqual([g.head.attrs["aria-expanded"], g.body.hidden], ["true", false]);
  // Not one of the widgets' groups: Fold all leaves it.
  p.press("menu-fold-all");
  assert.equal(g.body.hidden, false);
  assert.equal(guidesMenu(p).head, g.head, "the same button, redrawn");
  const again = await overlay({ localStorage: storage(p.localStorage.kept) });
  again.arrange();
  g = guidesMenu(again);
  assert.equal(g.body.hidden, false);
  assert.match(g.body.textContent, /Ctrl moves freely, Shift keeps to one way\. Double-click a line of yours to remove it\.$/);
});

await test("a kind of guide turned off is kept with the layout, and off", async () => {
  const p = await overlay({ on: ["combat-text", "combat-text-taken"], layout: COMBAT });
  p.arrange();
  const g = guidesMenu(p);
  g.switches.mirror.click();
  g.switches["equal spacing"].click();
  g.switches["equal spacing"].click();
  assert.deepEqual(p.kept.layout._guides, { edges: true, mirror: false, spacing: true, sizes: true, measure: true });
  assert.deepEqual([g.switches.mirror.attrs.role, g.switches.mirror.attrs["aria-checked"], g.switches["equal spacing"].attrs["aria-checked"]], ["switch", "false", "true"]);
  assert.match(g.head.textContent, /4 of 5 on$/);
  // Started again: still off, and damage taken goes by the grid where its mirror was.
  const again = await overlay({ on: ["combat-text", "combat-text-taken"], layout: p.kept.layout });
  again.arrange();
  assert.equal(guidesMenu(again).switches.mirror.attrs["aria-checked"], "false");
  const el = again.widget("combat-text-taken");
  el.mouse("pointerdown", 1500, 500);
  el.mouse("pointermove", 1500 - 926, 502);
  assert.equal(boxOf(el)[0], 528);
  assert.ok(!again.guides().some((x) => /mirror/.test(x.className)));
  el.mouse("pointerup", 0, 0);
  // A layout from before there were any, or one with something else there: all on.
  for (const _guides of [undefined, null, 7, [], { mirror: "no", edges: 0, other: false }]) {
    const old = await overlay({ layout: { ...COMBAT, _guides } });
    old.arrange();
    assert.match(guidesMenu(old).head.textContent, /5 of 5 on$/);
  }
});

await test("your own lines: added, dragged, removed, kept, and there only while arranging", async () => {
  const p = await overlay({ on: ["combat-text", "combat-text-taken"], layout: COMBAT });
  p.arrange();
  const g = guidesMenu(p);
  assert.equal(g.button("Clear").disabled, true);
  g.button("Vertical").click();
  g.button("Horizontal").click();
  g.button("Vertical").click();
  assert.deepEqual([g.button("Vertical").attrs["aria-label"], g.button("Horizontal").attrs["aria-label"]], ["Add a vertical line", "Add a horizontal line"]);
  assert.deepEqual(p.kept.layout._lines, { x: [0.5, 0.5 + 8 / 1920], y: [0.5] }, "in the middle, and one there already isn't covered");
  assert.deepEqual(p.lines().map((l) => [l.className, l.style.left || l.style.top]), [["own-line v", "50%"], ["own-line v", `${(0.5 + 8 / 1920) * 100}%`], ["own-line h", "50%"]]);
  assert.ok(p.lines().every((l) => /double-click to remove/.test(l.title)));
  // Dragged near damage dealt's left edge: onto it.
  const [line] = p.lines();
  line.mouse("pointerdown", 960, 900);
  line.mouse("pointermove", 1231, 900);
  assert.ok(Math.abs(p.guides().length) > 0);
  line.mouse("pointerup", 1231, 900);
  assert.equal(p.guides().length, 0);
  assert.ok(Math.abs(p.kept.layout._lines.x[0] * 1920 - 1235) < 1e-6);
  // Started again, they come back; not in the page till then.
  const again = await overlay({ on: ["combat-text", "combat-text-taken"], layout: p.kept.layout });
  assert.equal(again.lines().length, 0);
  again.arrange();
  assert.equal(again.lines().length, 3);
  again.arrange(false);
  assert.equal(again.lines().length, 0);
  again.arrange();
  // A widget goes to them, before anything else.
  const el = again.widget("combat-text-taken");
  el.mouse("pointerdown", 1500, 500);
  el.mouse("pointermove", 1500 - 487, 700);
  assert.equal(boxOf(el)[0], 968, "to the line at 968, not the screen's centre at 960");
  assert.ok(again.guides().some((x) => x.className === "guide v met own"));
  el.mouse("pointerup", 0, 0);
  // A double click takes that one away; Clear all.
  for (const fn of again.lines()[1].on.dblclick) fn();
  assert.equal(again.kept.layout._lines.x.length, 1);
  assert.equal(again.lines().length, 2);
  guidesMenu(again).button("Clear").click();
  assert.equal(again.lines().length, 0);
  assert.equal(again.kept.layout._lines, undefined);
  assert.equal(again.kept.layout["combat-text"].w, 160, "the widgets stay where they are");
});

await test("at most 16 lines each way, and only numbers on the screen", async () => {
  const p = await overlay({ layout: { _grid: 8, _lines: { x: [0.1, "0.2", null, -1, 1.5, 0.3], y: Array(40).fill(0.4) } } });
  p.arrange();
  assert.equal(p.lines().filter((l) => l.className === "own-line v").length, 2);
  assert.equal(p.lines().filter((l) => l.className === "own-line h").length, 16);
  const g = guidesMenu(p);
  assert.deepEqual([g.button("Horizontal").disabled, g.button("Vertical").disabled], [true, false]);
  for (let i = 0; i < 20; i += 1) g.button("Vertical").click();
  assert.equal(p.kept.layout._lines.x.length, 16);
  assert.equal(new Set(p.kept.layout._lines.x).size, 16);
  for (const _lines of [null, 5, [0.5], { x: 0.5 }]) {
    const odd = await overlay({ layout: { _lines } });
    odd.arrange();
    assert.equal(odd.lines().length, 0);
  }
});

await test("the widget last touched moves by a pixel, or a step of the grid", async () => {
  const p = await overlay({ on: ["combat-text", "combat-text-taken"], layout: COMBAT });
  p.arrange();
  const g = guidesMenu(p);
  const right = g.arrow("right");
  assert.deepEqual([right.disabled, right.textContent, right.title], [true, "", "Click a widget first"]);
  assert.equal(g.says("menu-at"), "Click a widget first");
  const el = p.widget("combat-text-taken");
  el.mouse("pointerdown", 1500, 500);
  el.mouse("pointerup", 1500, 500);
  assert.deepEqual([g.says("menu-touched"), g.says("menu-at"), right.disabled, right.title], ["combat text: damage taken", "Left 1453, top 453, 160 × 214", false, "Move the combat text: damage taken 1 px right"]);
  assert.ok(el.classList.contains("touched") && !p.widget("combat-text").classList.contains("touched"));
  right.click();
  right.click(2);
  g.arrow("up").click();
  assert.deepEqual(boxOf(el), [1455, 452, 160, 214]);
  g.arrow("down", 1).click();
  assert.deepEqual(boxOf(el), [1455, 460, 160, 214]);
  g.arrow("left", 1).click();
  assert.equal(boxOf(el)[0], 1447);
  g.arrow("right", 1).click();
  assert.equal(g.says("menu-at"), "Left 1455, top 460, 160 × 214");
  assert.ok(Math.abs(p.kept.layout["combat-text-taken"].x * 1920 - 1455) < 1e-6);
  assert.equal(p.guides().length, 0);
  // Not off the screen.
  for (let i = 0; i < 60; i += 1) g.arrow("right", 1).click();
  assert.equal(boxOf(el)[0], 1920 - 160);
  // Turned off, there's nothing to move.
  p.show(["combat-text"]);
  assert.equal(right.disabled, true);
});

await test("the menu says where the touched widget is, whatever moved it", async () => {
  const p = await overlay({ on: ["meter", "combat-text", "combat-text-taken"], layout: COMBAT });
  p.arrange();
  const g = guidesMenu(p);
  const el = p.widget("combat-text-taken");
  el.mouse("pointerdown", 1500, 500);
  el.mouse("pointerup", 1500, 500);
  const right = () => {
    const [left, top, w, h] = boxOf(el).map((v) => Math.round(v * 10) / 10);
    assert.equal(g.says("menu-at"), `Left ${left}, top ${top}, ${w} × ${h}`);
    return left;
  };
  assert.equal(right(), 1453);
  p.press("edit-reset");
  p.press("edit-reset-yes");
  const first = right();
  assert.notEqual(first, 1453, "back where it was at first");
  p.resize(1600, 900);
  assert.notEqual(right(), first);
  // Its page says how much room it takes.
  el.dataset.grows = "";
  p.message({ type: "gc-fit", widget: "combat-text-taken", height: 333 });
  right();
  assert.match(g.says("menu-at"), /× 333$/);
});

await test("a widget turned off and on again is still the one touched", async () => {
  const on = ["combat-text", "combat-text-taken"];
  const p = await overlay({ on, layout: COMBAT });
  p.arrange();
  p.widget("combat-text-taken").mouse("pointerdown", 1500, 500);
  p.widget("combat-text-taken").mouse("pointerup", 1500, 500);
  p.show(["combat-text"]);
  p.show(on);
  assert.deepEqual(on.map((id) => p.widget(id).classList.contains("touched")), [false, true]);
  assert.equal(guidesMenu(p).arrow("right").disabled, false);
});

await test("new lines go each side of the middle, none on another", async () => {
  // 64 px on a low screen: fewer steps than there can be lines.
  for (const h of [1080, 617]) {
    const p = await overlay({ layout: { _grid: 64 } });
    p.resize(1920, h);
    p.arrange();
    const add = guidesMenu(p).button("Horizontal");
    for (let i = 0; i < 16; i += 1) add.click();
    const at = p.kept.layout._lines.y.map((v) => v * h);
    assert.ok([h / 2, h / 2 + 64, h / 2 - 64].every((v, i) => Math.abs(at[i] - v) < 1e-6), at.slice(0, 3).join());
    const sorted = [...at].sort((a, b) => a - b);
    assert.equal(sorted.length, 16);
    assert.ok(sorted.every((v, i) => v > 0 && v < h && (!i || v - sorted[i - 1] >= 15)), sorted.join());
  }
});

await test("a distance is written on the screen, however near its edge", async () => {
  const p = await overlay({ on: ["combat-text"], layout: { ...COMBAT, _guides: { edges: false } } });
  p.arrange();
  const el = p.widget("combat-text");
  // A label's place, with letters 20 px high and as wide as they get.
  const EM = 20;
  const sum = (css, size) => new Function("clamp", `return ${css.replace(/calc/g, "").replace(/100%/g, size).replace(/([\d.]+)em/g, (_, n) => n * EM).replace(/px/g, "")};`)((lo, v, hi) => Math.max(lo, Math.min(v, hi)));
  el.mouse("pointerdown", 1300, 500);
  for (const [left, top] of [[1920 - 160 - 12, 1080 - 212 - 8], [6, 4]]) {
    el.mouse("pointermove", 1300 + left - 1235, 500 + top - 453, { ctrlKey: true });
    const labels = p.guides().filter((g) => /guide-label far/.test(g.className));
    assert.equal(labels.length, 4);
    // (Where it is and how big, too: from its left.)
    const [says] = p.guides().filter((g) => /readout/.test(g.className));
    const ends = sum(says.style.left, 1920) + (0.6 * says.textContent.length + 0.7) * EM;
    assert.ok(ends <= 1920.01, `${says.textContent} to ${ends}`);
    for (const l of labels) {
      const [x, y] = [sum(l.style.left, 1920), sum(l.style.top, 1080)];
      const [w, h] = [(0.6 * l.textContent.length + 0.7) * EM, 1.45 * EM];
      const has = (c) => l.classList.contains(c);
      // As hud.css shifts them.
      const from = [has("aside") ? x + 10 : x - w / 2, has("over") ? y - h - 8 : y - h / 2];
      assert.ok(from[0] >= -0.01 && from[1] >= -0.01 && from[0] + w <= 1920.01 && from[1] + h <= 1080.01, `${l.textContent} at ${from}`);
    }
  }
  el.mouse("pointerup", 0, 0);
});

await test("a drag whose end the page is never told of is over once the pointer's lost", async () => {
  const p = await overlay({ on: ["combat-text", "combat-text-taken"], layout: COMBAT });
  p.arrange();
  const el = p.widget("combat-text-taken");
  const press = () => {
    el.mouse("pointerdown", 1500, 500);
    el.mouse("pointermove", 1400, 500);
    assert.ok(p.guides().length);
  };
  press();
  const at = boxOf(el);
  // What the browser says as the mouse is back with no button held; then it moves on.
  el.mouse("lostpointercapture", 900, 300);
  el.mouse("pointermove", 900, 300);
  assert.deepEqual([boxOf(el), p.guides().length], [at, 0], "where it was, not after the mouse");
  // Or as an arrow is pressed in the menu.
  press();
  const [left] = boxOf(el);
  guidesMenu(p).arrow("right").click();
  assert.deepEqual([boxOf(el)[0], p.guides().length], [left + 1, 0]);
});

await test("a centre line lit, or a line that's met, has its colour", () => {
  // (arrange.css comes after it, as arranging starts.)
  const css = `${read("hud.css")}\n${read("arrange.css")}`.replace(/\/\*[\s\S]*?\*\//g, "");
  // The colour a guide's own side ends up with, by the rules for its classes.
  const colour = (classes, side) => {
    const found = [];
    for (const [, sels, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      for (const sel of sels.split(/,(?![^(]*\))/).map((s) => s.trim())) {
        if (!/^\.guide(\.[\w-]+|:not\(\.[\w-]+\))*$/.test(sel)) continue;
        const not = [...sel.matchAll(/:not\(\.([\w-]+)\)/g)].map((m) => m[1]);
        const has = [...sel.replace(/:not\([^)]*\)/g, "").matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
        if (!has.every((c) => classes.includes(c)) || not.some((c) => classes.includes(c))) continue;
        found.push({ weight: has.length + not.length, body });
      }
    }
    let is = null;
    for (const { body } of found.sort((a, b) => a.weight - b.weight)) {
      for (const [, name, value] of body.matchAll(/([\w-]+):\s*([^;]+)/g)) {
        if (name === "border-color" || name === `border-${side}-color`) is = value.trim();
        // Set as one, a side with no colour given has the text's.
        else if (name === `border-${side}` || name === "border") is = (value.match(/(var|color-mix|rgba?)\(.*\)$/) || ["the text's"])[0];
      }
    }
    return is;
  };
  for (const [way, side] of [["v", "left"], ["h", "top"]]) {
    assert.equal(colour(["guide", way, "centre", "on"], side), "var(--star)");
    assert.equal(colour(["guide", way, "met", "own"], side), "var(--star)");
    // (The launcher's own: it's furniture, as the menu is.)
    assert.equal(colour(["guide", way, "met"], side), "var(--acc)");
  }
});

await test("Reset layout, once told to, keeps the grid, the guides and your lines", async () => {
  const p = await overlay({ on: ["combat-text"], layout: { ...COMBAT, _guides: { mirror: false }, _lines: { x: [0.25], y: [] } } });
  p.arrange();
  p.press("edit-reset");
  p.press("edit-reset-yes");
  assert.deepEqual(p.kept.layout, { _grid: 8, _guides: { mirror: false }, _lines: { x: [0.25], y: [] } });
  assert.equal(p.lines().length, 1);
  // And it says so, on the button and as it asks.
  assert.match(p.byId.get("edit-reset").title, /your own lines stay.*Clear/);
  assert.match(p.byId.get("menu-ask-stays").textContent, /^Every widget goes back.*The grid, the guides and your own lines stay\.$/);
});

// ---- Reset layout asks first (the owner: "make it ask are you sure")

// Arranging, with the question up; and whether the layout's as it was and the question gone.
async function asked(on = ["combat-text"]) {
  const p = await overlay({ on, layout: COMBAT });
  p.arrange();
  await p.dress();
  p.press("edit-reset");
  assert.equal(p.byId.get("menu-ask").hidden, false, "it asks");
  p.kept_ = () => {
    assert.deepEqual(p.sent.filter(([cmd]) => cmd === "set_hud_layout"), [], "nothing's saved");
    assert.deepEqual(boxOf(p.widget("combat-text")), [1235, 453, 160, 212], "nothing's moved");
    assert.equal(p.byId.get("menu-ask").hidden, true, "and it asks no more");
  };
  return p;
}

await test("Reset layout asks first, in the menu, with the keyboard on the answer that keeps it", async () => {
  const p = await overlay({ on: ["combat-text"], layout: COMBAT });
  p.arrange();
  assert.equal(p.byId.get("menu-ask").hidden, true);
  p.press("edit-reset");
  assert.deepEqual(p.sent.filter(([cmd]) => cmd === "set_hud_layout"), []);
  assert.deepEqual(boxOf(p.widget("combat-text")), [1235, 453, 160, 212]);
  const ask = p.byId.get("menu-ask");
  assert.ok(!ask.hidden && p.byId.get("arrange-menu").contains(ask));
  assert.equal(ask.attrs.role, "alertdialog");
  const buttons = under(ask).filter((el) => el.tag === "button");
  assert.deepEqual(buttons.map((b) => [b.id, b.textContent, b.classList.contains("danger")]), [["edit-reset-no", "Keep my layout", false], ["edit-reset-yes", "Reset layout", true]]);
  assert.equal(p.document.activeElement.id, "edit-reset-no");
  // Never one of the browser's own boxes.
  assert.ok(!/\b(confirm|alert|prompt)\(/.test(source.replace(/\/\/.*/g, "")));
});

await test("only the red button resets, once", async () => {
  const p = await asked();
  p.press("edit-reset-yes");
  assert.deepEqual(p.kept.layout, { _grid: 8 });
  assert.notEqual(boxOf(p.widget("combat-text"))[0], 1235);
  assert.deepEqual([p.byId.get("menu-ask").hidden, p.document.activeElement.id], [true, "edit-reset"]);
  // Not asked, it does nothing.
  p.sent.length = 0;
  p.press("edit-reset-yes");
  assert.deepEqual(p.sent, []);
});

await test("the other answer keeps the layout", async () => {
  const p = await asked();
  p.press("edit-reset-no");
  p.kept_();
  assert.equal(p.document.activeElement.id, "edit-reset");
});

await test("Esc keeps the layout, and ends nothing else", async () => {
  const p = await asked();
  p.key("Enter");
  assert.equal(p.byId.get("menu-ask").hidden, false, "another key isn't an answer");
  p.key("Escape");
  p.kept_();
  assert.equal(p.document.activeElement.id, "edit-reset");
  p.key("Escape");
  assert.ok(p.root.classList.contains("editing"));
  assert.ok(!p.sent.some(([cmd]) => cmd === "hud_edit"));
});

await test("a click elsewhere keeps the layout: the menu, a widget, a settings panel's page", async () => {
  let p = await asked();
  p.pressed(p.byId.get("menu-ask-what"));
  assert.equal(p.byId.get("menu-ask").hidden, false, "(its own words aren't elsewhere)");
  p.pressed(p.byId.get("menu-head"));
  p.kept_();
  p = await asked();
  p.pressed(p.widget("combat-text"));
  p.kept_();
  p = await asked();
  p.pressed(p.document.body);
  p.kept_();
  // One in a page's frame is that page's to hear: this one loses the keyboard. It isn't taken
  // back from the field pressed.
  p = await asked();
  const field = (p.document.activeElement = new El("iframe", p.document));
  p.blur();
  p.kept_();
  assert.ok(p.document.activeElement === field);
  // And the keyboard gone on to something else.
  p = await asked();
  p.byId.get("edit-reset-yes").focus();
  assert.equal(p.byId.get("menu-ask").hidden, false);
  p.byId.get("setup-export").focus();
  p.kept_();
  assert.equal(p.document.activeElement.id, "setup-export");
});

await test("Done while it asks keeps the layout, and it doesn't ask the next time", async () => {
  for (const done of [(p) => (p.pressed(p.byId.get("edit-done")), p.press("edit-done"), p.arrange(false)), (p) => p.arrange(false)]) {
    const p = await asked();
    done(p);
    p.kept_();
    p.arrange();
    p.kept_();
  }
});

await test("a double click on Reset layout answers nothing", async () => {
  const p = await asked();
  // Its second click, wherever the question put its buttons.
  p.byId.get("edit-reset-yes").click(2);
  assert.equal(p.byId.get("menu-ask").hidden, false);
  p.press("edit-reset-no");
  p.kept_();
});

await test("no guide is ever in the mouse's way, or animated", () => {
  const css = read("hud.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /#guides \{[^}]*pointer-events: none/);
  let seen = 0;
  for (const [, sel, body] of `${css}\n${read("arrange.css").replace(/\/\*[\s\S]*?\*\//g, "")}`.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!/guide(?!s)|#guides|own-line/.test(sel) || /menu/.test(sel)) continue;
    seen += 1;
    assert.ok(!/transition|animation/.test(body), `${sel.trim()} is animated`);
    if (/pointer-events: auto/.test(body)) assert.equal(sel.trim(), ".own-line");
  }
  assert.ok(seen > 20);
  assert.match(css, /#own-lines \{ display: none;/);
});

await test("the list scrolls inside the menu, and folding isn't animated", () => {
  const css = `${read("hud.css")}\n${read("arrange.css")}`.replace(/\/\*[\s\S]*?\*\//g, "");
  // The menu's never taller than the screen; of what's in it the list alone gives way.
  assert.match(css.match(/#arrange-menu \{([^}]*)\}/)[1], /max-height: calc\(100vh - 28px\)/);
  assert.match(css.match(/#menu-body > \* \{([^}]*)\}/)[1], /flex: none/);
  const list = css.match(/#menu-body > #menu-widgets \{([^}]*)\}/)[1];
  assert.match(list, /flex: 0 1 auto/);
  assert.match(list, /overflow: hidden auto/);
  // What moves in it are a sign that turns and a knob that slides, and the whole of it fades
  // for a drag: nothing that lays anything out again.
  const moves = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, sel, body]) => /menu/.test(sel) && /(transition|animation)(?!: none)/.test(body)).map(([, sel, body]) => [sel.trim(), body.match(/transition: ([^;]*)/)?.[1]]);
  assert.deepEqual(moves, [[".ar .menu-switch::before", "transform 0.12s"], [".menu-group > .ar-i", "transform 0.12s"], ["#arrange-menu, #widget-panel", "opacity 0.12s"]]);
});

// ---- the launcher's look, there only while arranging

await test("nothing of the launcher is there before arranging, nor 2.1 s after; within 2 s nothing's loaded twice", async () => {
  const p = await overlay({ on: ["farm"] });
  const none = () => {
    assert.deepEqual([p.sheet(), p.frame(), "GCShell" in p.window, p.colours()], [undefined, undefined, false, ["", "", "", ""]]);
    assert.equal(p.listening("launcher-look"), 0);
  };
  none();
  assert.ok(!/arrange\.css|arrangelook|shell\.css|pagekit|skin\.js/.test(html), "the page itself links none of it");
  p.arrange();
  const [sheet, frame] = [p.sheet(), p.frame()];
  assert.ok(sheet && frame);
  assert.deepEqual([sheet.tag, sheet.rel, frame.tag, frame.style.display], ["link", "stylesheet", "iframe", "none"]);
  const skin = await p.dress(["#a1a1a1", "#b2b2b2", "#c3c3c3", "#d4d4d4"]);
  assert.deepEqual([p.colours(), "GCShell" in p.window, p.listening("launcher-look")], [["#a1a1a1", "#b2b2b2", "#c3c3c3", "#d4d4d4"], true, 1]);
  assert.deepEqual(p.document.fonts.asked, ['600 13px "Sora"', '400 11px "JetBrains Mono"']);
  p.arrange(false);
  await p.wait(1900);
  assert.equal(p.sheet(), sheet, "there while the panel's page still saves");
  p.arrange();
  await p.wait(5000);
  assert.ok(p.sheet() === sheet && p.frame() === frame, "back before it went: the same, for as long as it takes");
  assert.equal(skin.asked, 1);
  assert.equal(p.made.filter((el) => el.href === "arrange.css" || el.src === "arrangelook.html").length, 2);
  assert.equal(p.byId.get("arrange-menu").hidden, false);
  p.arrange(false);
  await p.wait(2100);
  none();
  // A second time it starts in the colours it had, before its frame is there.
  p.arrange();
  assert.deepEqual(p.colours(), ["#a1a1a1", "#b2b2b2", "#c3c3c3", "#d4d4d4"]);
  assert.notEqual(p.sheet(), sheet);
  p.arrange(false);
  await p.wait(2100);
  none();
});

await test("another look saved between Done and arranging again within 2 s: the menu comes back in it", async () => {
  // (The app tells the overlay of a new look only while it's arranged: launcherlook.rs.)
  const [first, second, third] = ["1", "2", "3"].map((n) => Array(4).fill(`#${n.repeat(6)}`));
  let answer = async () => second;
  const p = await overlay({ on: ["farm"], answers: { launcher_look: () => answer() } });
  const menu = () => !p.byId.get("arrange-menu").hidden;
  p.arrange();
  await p.dress(first);
  assert.deepEqual([p.colours(), menu()], [first, true]);
  p.arrange(false);
  await p.wait(1000);
  const frame = p.frame();
  p.arrange();
  assert.equal(menu(), false, "not in the old one first");
  await p.wait(1);
  assert.equal(p.frame(), frame);
  assert.deepEqual([p.colours(), menu()], [second, true]);
  // One it's told while that is being read is the newer.
  let say;
  const later = () => new Promise((ok) => (say = ok));
  p.arrange(false);
  await p.wait(1000);
  answer = later;
  p.arrange();
  await p.hear("launcher-look", third);
  say(second);
  await p.wait(1);
  assert.deepEqual([p.colours(), menu()], [third, true]);
  // No answer, or none that's a look: in the one it has.
  p.arrange(false);
  await p.wait(1000);
  p.arrange();
  await p.wait(599);
  assert.equal(menu(), false);
  await p.wait(1);
  assert.deepEqual([p.colours(), menu()], [third, true]);
  p.arrange(false);
  await p.wait(1000);
  answer = async () => Promise.reject(new Error("no"));
  p.arrange();
  await p.wait(1);
  assert.deepEqual([p.colours(), menu()], [third, true]);
  // Done again before the answer: it stays away, and the look goes with it.
  p.arrange(false);
  await p.wait(1000);
  answer = later;
  p.arrange();
  p.arrange(false);
  await p.wait(2100);
  say(second);
  await p.wait(1);
  assert.deepEqual([p.colours(), menu()], [["", "", "", ""], false]);
});

await test("the menu shows as its look is there, and after 600 ms whatever comes", async () => {
  let p = await overlay({ on: ["farm"] });
  const menu = () => !p.byId.get("arrange-menu").hidden;
  assert.equal(menu(), false);
  p.arrange();
  await p.wait(100);
  assert.equal(menu(), false, "not in half of it");
  await p.dress();
  assert.equal(menu(), true);
  assert.equal(p.colours()[0], "#111111");
  p.arrange(false);
  assert.equal(menu(), false);
  // Neither its sheet nor its frame ever loads.
  p = await overlay({ on: ["farm"] });
  p.arrange();
  p.widget("farm").mouse("pointerdown", 100, 100);
  p.widget("farm").mouse("pointerup", 100, 100);
  assert.ok(p.widget("farm").classList.contains("touched"), "the widgets don't wait for it");
  await p.wait(599);
  assert.equal(menu(), false);
  await p.wait(1);
  assert.equal(menu(), true);
  assert.ok(p.colours().every((c) => /^#[\da-f]{6}$/.test(c)), "with some colours: without any it has no ground");
  // Late, they come all the same.
  await p.dress();
  assert.equal(p.colours()[0], "#111111");
  // Done before it was there: it stays away.
  p = await overlay({ on: ["farm"] });
  p.arrange();
  p.arrange(false);
  await p.wait(700);
  assert.equal(menu(), false);
});

await test("the settings panel's page, and only it, is taken in by the look", async () => {
  const p = await overlay({ on: ["farm", "party"] });
  p.arrange();
  const skin = await p.dress();
  laidOut(p);
  const shell = p.window.GCShell;
  const panel = p.byId.get("widget-panel-frame").contentWindow;
  assert.deepEqual(shell.join({ its: "a widget's page" }, () => assert.fail("told"), () => {}), { shown: false, part: false });
  p.group("world").rows.find((r) => r.name === "farming").label.click();
  const seen = [];
  assert.deepEqual(shell.join(panel, () => {}, () => seen.push(p.colours()[0])), { shown: true, part: true });
  assert.deepEqual([shell.popped, "settings" in shell, shell.dress({ a: 1 })], [true, false, { a: 1, inTheLook: true }]);
  // A new look while arranging: this page has its colours before the panel's is told, which
  // takes them from here.
  await p.hear("launcher-look", ["#999999", "#888888", "#777777", "#666666"]);
  assert.deepEqual(seen, ["#999999"]);
  assert.deepEqual(p.colours(), ["#999999", "#888888", "#777777", "#666666"]);
  // Esc in it comes here as "back".
  shell.back();
  assert.equal(p.byId.get("widget-panel").hidden, true);
  assert.ok(p.root.classList.contains("editing"));
  skin.draw(["#1", "#2", "#3", "#4"]);
  assert.equal(seen.length, 1, "closed, it's told nothing");
});

await test("a panel's page there before the look's frame follows it as it comes", async () => {
  const p = await overlay({ on: ["farm"] });
  p.arrange();
  laidOut(p);
  await p.wait(600);
  p.widget("farm").children.find((c) => c.className === "gear").click();
  const seen = [];
  p.window.GCShell.join(p.byId.get("widget-panel-frame").contentWindow, () => {}, () => seen.push(p.colours()[0]));
  assert.deepEqual(p.window.GCShell.dress({ a: 1 }), { a: 1 });
  await p.dress();
  assert.deepEqual(seen, ["#111111"]);
});

// ---- the panel's place, and the menu's

// Arranging with these widgets where the layout has them, the menu and the panel laid out.
async function arranged(layout, more = {}) {
  const p = await overlay({ on: Object.keys(layout).filter((k) => k[0] !== "_"), layout: { _grid: 8, ...layout }, ...more });
  p.arrange();
  await p.dress();
  const at = laidOut(p);
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top, r.width, r.height].map(Math.round);
  };
  const apart = (a, b) => a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0] || a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1];
  return Object.assign(p, {
    at, box, apart,
    gear: (id) => p.widget(id).children.find((c) => c.className === "gear"),
    // Its page says how tall it is.
    tall: (height) => p.message({ type: "gc-panel-height", height }),
    row: (id) => p.groups().flatMap((g) => g.rows).find((r) => r.label.title.startsWith(`The ${new Map(LABELS).get(id)}: `)),
    drag: (el, from, to) => {
      el.mouse("pointerdown", ...from);
      el.mouse("pointermove", ...to);
      el.mouse("pointerup", ...to);
    },
  });
}
const HOME = [786, 14, 348, 423];
// In the middle, high up: its panel can't be anywhere near it without the menu making way.
const MIDDLE = { farm: { x: 700 / 1920, y: 100 / 1080, w: 300, h: 90 }, party: { x: 20 / 1920, y: 300 / 1080, w: 260, h: 150 } };

await test("opened at its widget, the panel is beside it and the menu makes way, and comes home as it closes", async () => {
  const p = await arranged(MIDDLE);
  assert.deepEqual(p.box(p.at.menu), HOME);
  p.gear("farm").click();
  p.tall(338);
  assert.deepEqual(p.box(p.at.panel), [1012, 100, 460, 400]);
  const menu = p.box(p.at.menu);
  assert.notDeepEqual(menu, HOME);
  assert.ok(p.apart(menu, p.box(p.at.panel)) && p.apart(menu, boxOf(p.widget("farm"))), menu.join());
  assert.equal(p.byId.get("widget-panel-title").textContent, "farming");
  p.press("widget-panel-close");
  assert.deepEqual([p.at.panel.hidden, p.box(p.at.menu)], [true, HOME]);
  // One the menu isn't in the way of: it stays where it is.
  p.gear("party").click();
  p.tall(338);
  assert.deepEqual([p.box(p.at.panel).slice(0, 2), p.box(p.at.menu)], [[292, 300], HOME]);
  // Its gear, which says so, closes it.
  assert.deepEqual(["party", "farm"].map((id) => p.gear(id).attrs["aria-expanded"]), ["true", "false"]);
  p.gear("party").click();
  assert.deepEqual([p.at.panel.hidden, p.gear("party").attrs["aria-expanded"]], [true, "false"]);
});

await test("opened from the list, the panel finds a free place and the menu stays under the mouse", async () => {
  const p = await arranged(MIDDLE);
  p.press("menu-open-all");
  p.row("farm").label.click();
  p.tall(338);
  assert.deepEqual(p.box(p.at.menu), HOME);
  assert.ok(p.apart(p.box(p.at.panel), HOME) && p.apart(p.box(p.at.panel), boxOf(p.widget("farm"))));
  // One that's off: beside the menu, and it says it's off until it's on.
  p.row("market-pins").label.click();
  p.tall(338);
  assert.deepEqual(p.box(p.at.panel), [1146, 14, 460, 400]);
  assert.equal(p.byId.get("widget-panel-off").hidden, false);
  p.show(["farm", "party", "market-pins"]);
  assert.equal(p.byId.get("widget-panel-off").hidden, true);
  assert.equal(p.gear("market-pins").attrs["aria-expanded"], "true", "its gear, there only now, is lit");
  assert.deepEqual(p.box(p.at.menu), HOME);
});

await test("where there's room for neither, the panel is never on the menu's strip: Done is there", async () => {
  for (const [w, h] of [[1280, 720], [1024, 600]]) {
    for (const x of [0.05, 0.3, 0.4, 0.5, 0.7]) {
      const p = await arranged({ farm: { x, y: 0.02, w: 300, h: 90 } });
      p.resize(w, h);
      p.at.menu.getBoundingClientRect = ((was) => () => {
        const r = was();
        return p.at.menu.style.left ? r : { ...r, left: (w - 348) / 2, right: (w + 348) / 2 };
      })(p.at.menu.getBoundingClientRect);
      p.gear("farm").click();
      p.tall(338);
      const strip = p.box(p.at.menu);
      assert.ok(p.apart(p.box(p.at.panel), [...strip.slice(0, 3), 44]), `${w} wide, widget at ${x}: panel ${p.box(p.at.panel)}, menu ${strip}`);
    }
  }
});

await test("its page grown or shrunk, the panel keeps its side, and goes up only as far as it must", async () => {
  const p = await arranged({ farm: { x: 700 / 1920, y: 500 / 1080, w: 300, h: 90 } });
  p.gear("farm").click();
  p.tall(200);
  assert.deepEqual(p.box(p.at.panel), [1012, 500, 460, 262]);
  // The widget's somewhere else by now, moved by the arrows: the panel doesn't jump after it.
  for (let i = 0; i < 10; i += 1) for (const way of ["left", "up"]) guidesMenu(p).arrow(way, 1).click();
  assert.deepEqual(boxOf(p.widget("farm")).slice(0, 2), [620, 420]);
  p.tall(900);
  assert.deepEqual(p.box(p.at.panel), [1012, 440, 460, 640], "at its most, and on the screen");
  p.tall(200);
  assert.deepEqual(p.box(p.at.panel), [1012, 500, 460, 262]);
});

await test("larger letters make the panel wider: it's beside its widget again, not on it", async () => {
  const p = await arranged({ farm: { x: 1400 / 1920, y: 500 / 1080, w: 300, h: 90 } });
  p.gear("farm").click();
  p.tall(338);
  assert.deepEqual(p.box(p.at.panel), [928, 500, 460, 400]);
  p.at.panel.wide = 494;
  p.tall(338);
  assert.deepEqual(p.box(p.at.panel), [894, 500, 494, 400]);
  // The menu had made way for it, and still does.
  const q = await arranged({ farm: { x: 1478 / 1920, y: 100 / 1080, w: 300, h: 90 } });
  q.gear("farm").click();
  q.tall(338);
  assert.deepEqual([q.box(q.at.panel).slice(0, 2), q.box(q.at.menu).slice(0, 2)], [[1006, 100], [646, 14]]);
  q.at.panel.wide = 494;
  q.tall(338);
  assert.deepEqual([q.box(q.at.panel).slice(0, 2), q.box(q.at.menu).slice(0, 2)], [[972, 100], [612, 14]]);
});

await test("its widget let go, the panel is beside it again; one you've moved stays", async () => {
  const p = await arranged({ farm: { x: 100 / 1920, y: 500 / 1080, w: 300, h: 90 }, party: { x: 20 / 1920, y: 800 / 1080, w: 260, h: 150 } });
  p.gear("farm").click();
  p.tall(338);
  assert.equal(p.box(p.at.panel)[0], 412);
  p.drag(p.widget("farm"), [120, 520], [920, 520]);
  const [x] = boxOf(p.widget("farm"));
  assert.ok(x > 800);
  assert.equal(p.box(p.at.panel)[0], x + 312);
  // Another widget's drag, or a click on its own, is nothing to it.
  const was = p.box(p.at.panel);
  p.drag(p.widget("party"), [50, 850], [250, 850]);
  guidesMenu(p).arrow("up", 1).click();
  p.widget("farm").mouse("pointerdown", 920, 520);
  guidesMenu(p).arrow("up", 1).click();
  p.widget("farm").mouse("pointerdown", 920, 520);
  p.widget("farm").mouse("pointerup", 920, 520);
  assert.deepEqual(p.box(p.at.panel), was);
  p.drag(p.byId.get("widget-panel-head"), [was[0] + 10, was[1] + 10], [was[0] - 90, was[1] + 60]);
  assert.deepEqual(p.box(p.at.panel).slice(0, 2), [was[0] - 100, was[1] + 50]);
  p.drag(p.widget("farm"), [920, 520], [120, 520]);
  p.tall(300);
  assert.deepEqual(p.box(p.at.panel).slice(0, 2), [was[0] - 100, was[1] + 50]);
});

await test("a menu you've moved makes way for nothing; pressed on Done or the caret it isn't moved at all", async () => {
  const p = await arranged(MIDDLE);
  for (const id of ["edit-done", "menu-small"]) {
    p.at.head.mouse("pointerdown", 1000, 30, {}, p.byId.get(id));
    p.at.head.mouse("pointermove", 500, 400);
    p.at.head.mouse("pointerup", 500, 400);
  }
  // (Nor by a press on its title that goes nowhere: it still makes way.)
  p.at.head.mouse("pointerdown", 800, 30);
  p.at.head.mouse("pointerup", 800, 30);
  assert.deepEqual(p.box(p.at.menu), HOME);
  p.gear("farm").click();
  assert.notDeepEqual(p.box(p.at.menu), HOME);
  p.gear("farm").click();
  p.drag(p.at.head, [800, 30], [850, 130]);
  const put = [836, 114, 348, 423];
  assert.deepEqual(p.box(p.at.menu), put);
  p.gear("farm").click();
  p.tall(338);
  assert.deepEqual(p.box(p.at.menu), put);
  p.press("widget-panel-close");
  assert.deepEqual(p.box(p.at.menu), put);
});

await test("the menu folds to its strip and opens again", async () => {
  const p = await arranged(MIDDLE);
  p.press("menu-small");
  assert.deepEqual([p.at.menu.classList.contains("small"), p.byId.get("menu-small").attrs["aria-expanded"]], [true, "false"]);
  assert.match(read("arrange.css"), /#arrange-menu\.small #menu-body \{ display: none; \}/);
  assert.ok(p.at.head.contains(p.byId.get("edit-done")) && !p.byId.get("menu-body").contains(p.byId.get("edit-done")), "Done stays");
  p.press("menu-small");
  assert.deepEqual([p.at.menu.classList.contains("small"), p.byId.get("menu-small").attrs["aria-expanded"]], [false, "true"]);
});

await test("the menu and the panel step back only once something's dragged, and are back however it ends", async () => {
  const ends = {
    "let go": (p, el) => el.mouse("pointerup", 700, 500),
    "taken away": (p, el) => el.mouse("pointercancel", 0, 0),
    "the pointer lost": (p, el) => el.mouse("lostpointercapture", 0, 0),
    "arranging done": (p) => p.arrange(false),
    "turned off": (p) => p.show(["party"]),
    "an arrow pressed": (p) => guidesMenu(p).arrow("up").click(),
  };
  for (const [how, end] of Object.entries(ends)) {
    const p = await arranged(MIDDLE);
    const back = () => p.root.classList.contains("dragging");
    const el = p.widget("farm");
    el.mouse("pointerdown", 720, 120);
    assert.equal(back(), false);
    el.mouse("pointermove", 722, 121);
    assert.equal(back(), false, "2 px is a click");
    el.mouse("pointermove", 724, 120);
    assert.equal(back(), true);
    el.mouse("pointermove", 720, 120);
    assert.equal(back(), true, "and stays back to the end of it");
    end(p, el);
    assert.equal(back(), false, how);
    el.mouse("pointermove", 900, 500);
    assert.equal(back(), false, how);
  }
  // A click, and then the mouse goes on.
  const p = await arranged(MIDDLE);
  p.widget("farm").mouse("pointerdown", 720, 120);
  p.widget("farm").mouse("pointerup", 720, 120);
  p.widget("farm").mouse("pointermove", 900, 500);
  assert.equal(p.root.classList.contains("dragging"), false);
  assert.match(read("arrange.css"), /html\.dragging :is\(#arrange-menu, #widget-panel\) \{ opacity: 0\.14; pointer-events: none; \}/);
});

// ---- picking from the list

await test("a click on a name picks its widget and opens its settings; one without any is only picked", async () => {
  const p = await arranged({ ...MIDDLE, stagger: { x: 0.1, y: 0.8 } });
  p.press("menu-open-all");
  const picked = () => p.groups().flatMap((g) => g.rows).filter((r) => r.line.classList.contains("picked")).map((r) => r.name);
  p.row("farm").label.click();
  assert.deepEqual([picked(), p.at.panel.hidden, p.byId.get("widget-panel-title").textContent, guidesMenu(p).says("menu-touched")], [["farming"], false, "farming", "farming"]);
  assert.match(p.at.frame.src, /farmsettings\.html$/);
  assert.ok(p.widget("farm").classList.contains("touched"));
  // Again: it stays open.
  p.row("farm").label.click();
  assert.equal(p.at.panel.hidden, false);
  assert.match(p.row("stagger").label.title, /pick it$/);
  p.row("stagger").label.click();
  assert.deepEqual([picked(), p.at.panel.hidden], [["stagger bar"], true]);
  // A click on a widget itself lights its row; so does its gear.
  p.widget("farm").mouse("pointerdown", 720, 120);
  p.widget("farm").mouse("pointerup", 720, 120);
  assert.deepEqual([picked(), p.at.panel.hidden], [["farming"], true]);
  p.gear("party").click();
  assert.deepEqual(picked(), ["frames"]);
  // One with a panel and no settings: its glass, in the panel by itself.
  assert.match(p.row("player").label.title, /open its settings$/);
  p.row("player").label.click();
  assert.deepEqual([picked(), p.at.panel.hidden, p.at.frame.hidden, p.byId.get("widget-panel-title").textContent], [["player bars"], false, true, "player bars"]);
});

await test("the menu moved aside doesn't go home from under a click in its list", async () => {
  const p = await arranged({ ...MIDDLE, stagger: { x: 0.1, y: 0.8 } });
  p.press("menu-open-all");
  p.gear("farm").click();
  p.tall(338);
  const aside = p.box(p.at.menu);
  assert.notDeepEqual(aside, HOME);
  p.row("stagger").label.click();
  assert.deepEqual([p.at.panel.hidden, p.box(p.at.menu)], [true, aside]);
});

await test("a row pointed at lights its widget, and no more once it isn't", async () => {
  const p = await arranged(MIDDLE);
  p.press("menu-open-all");
  const lit = () => Object.keys(MIDDLE).filter((id) => p.widget(id).classList.contains("pointed"));
  p.row("farm").line.fire("pointerenter");
  assert.deepEqual(lit(), ["farm"]);
  p.row("farm").line.fire("pointerleave");
  assert.deepEqual(lit(), []);
  p.row("party").line.fire("pointerenter");
  p.arrange(false);
  assert.deepEqual(lit(), []);
});

await test("a widget has one name: in the list, on its tab, over its settings, on its gear", async () => {
  const p = await arranged({ "combat-text": { x: 0.1, y: 0.1, w: 200, h: 200 } });
  const el = p.widget("combat-text");
  p.gear("combat-text").click();
  assert.deepEqual(
    [el.dataset.tag, p.byId.get("widget-panel-title").textContent, p.gear("combat-text").title, p.gear("combat-text").attrs["aria-label"], p.gear("combat-text").textContent],
    ["Combat text: damage dealt", "combat text: damage dealt", "The combat text: damage dealt's settings", "The combat text: damage dealt's settings", ""],
  );
  assert.match(read("arrange.css"), /\.editing \.widget::before \{ content: attr\(data-tag\)/);
});

await test("the grid's five choices are the same buttons after a redraw", async () => {
  const p = await arranged({ ...MIDDLE, _grid: 16 });
  const grid = p.byId.get("menu-grid");
  const before = [...grid.children];
  assert.deepEqual(before.map((b) => b.textContent), ["Off", "8", "16", "32", "64"]);
  const picked = () => grid.children.filter((b) => b.attrs["aria-pressed"] === "true").map((b) => b.textContent);
  assert.deepEqual(picked(), ["16"]);
  before[3].click();
  assert.deepEqual([picked(), p.kept.layout._grid, p.root.style.getPropertyValue("--grid")], [["32"], 32, "32px"]);
  p.show(["farm"]);
  before[0].click();
  assert.deepEqual([picked(), p.kept.layout._grid, p.root.classList.contains("gridded")], [["Off"], 0, false]);
  assert.ok(grid.children.length === 5 && grid.children.every((b, i) => b === before[i]), "so the keyboard's place is kept");
});

// ---- what's said, and saved

await test("export and import say what came of them, and why not", async () => {
  let refuse = null;
  const answers = {
    export_setup: ({ parts }) => {
      assert.deepEqual(parts, ["layout", "theme", "settings"]);
      if (refuse) throw refuse;
      return "D:\\made-up\\exports\\glass-cannon-setup-1.json";
    },
    import_setup: ({ json }) => {
      assert.equal(json, "made-up text");
      if (refuse) throw refuse;
      return ["layout", "theme"];
    },
  };
  const p = await arranged(MIDDLE, { answers });
  const said = p.byId.get("menu-said");
  const says = () => [said.hidden, said.textContent, said.classList.contains("bad")];
  const take = async () => {
    Object.assign(p.byId.get("setup-file"), { files: [{ text: async () => "made-up text" }] });
    p.byId.get("setup-file").fire("change");
    await settle();
  };
  assert.deepEqual(says(), [true, "", false]);
  p.press("setup-export");
  await settle();
  assert.deepEqual([...says(), said.title], [false, "Saved as glass-cannon-setup-1.json, in the exports folder", false, "D:\\made-up\\exports\\glass-cannon-setup-1.json"]);
  await take();
  assert.deepEqual([...says(), said.title], [false, "Took in its layout, theme", false, ""]);
  refuse = "that isn't a setup";
  await take();
  assert.deepEqual(says(), [false, "That isn't a setup", true]);
  refuse = "couldn't save it";
  p.press("setup-export");
  await settle();
  assert.deepEqual(says(), [false, "Couldn't save it", true]);
  // Gone the next time.
  p.arrange(false);
  p.arrange();
  assert.deepEqual(says(), [true, "", false]);
});

await test("on a screen too small for all of the menu, what's under its title scrolls, and what's said is in sight", async () => {
  assert.match(read("hud.css"), /#menu-body \{ overflow: hidden auto;/);
  assert.match(read("arrange.css"), /\n\.menu-ask \{ position: absolute; right: 0; bottom: 0;/, "the question lies on the menu, not in what scrolls");
  assert.doesNotMatch(read("arrange.css") + read("hud.css"), /#menu-body \{[^}]*position:/);
  const p = await arranged(MIDDLE, { answers: { export_setup: () => "exports\\a.json" } });
  const body = p.byId.get("menu-body");
  body.scrollHeight = 680;
  p.press("setup-export");
  await settle();
  assert.equal(body.scrollTop, 680, "its last line, the one just said");
  // Nothing to say, nothing moves.
  body.scrollTop = 12;
  p.arrange(false);
  p.arrange();
  assert.equal(body.scrollTop, 12);
});

await test("a panel closed from within gives the keyboard back to where it was opened from", async () => {
  const p = await arranged({ ...MIDDLE, stagger: { x: 0.1, y: 0.8 } });
  const at = () => p.document.activeElement;
  p.press("menu-open-all");
  for (const from of [p.gear("farm"), p.row("party").label]) {
    from.focus();
    from.click();
    // In its page (the frame has the keyboard, as this page sees it): Esc.
    p.at.frame.focus();
    p.window.GCShell.back();
    assert.deepEqual([p.at.panel.hidden, at() === from], [true, true]);
    from.click();
    p.byId.get("widget-panel-close").focus();
    p.press("widget-panel-close");
    assert.deepEqual([p.at.panel.hidden, at() === from], [true, true]);
  }
  // Closed from elsewhere, or with arranging: the keyboard stays where it is.
  p.gear("farm").focus();
  p.gear("farm").click();
  p.row("stagger").label.focus();
  p.row("stagger").label.click();
  assert.deepEqual([p.at.panel.hidden, at() === p.row("stagger").label], [true, true]);
  p.gear("farm").focus();
  p.gear("farm").click();
  p.at.frame.focus();
  p.arrange(false);
  assert.equal(at(), p.at.frame, "in play this page asks for no keyboard");
});

await test("the panel's page is told as it's left: closed, done, or for another's", async () => {
  const p = await arranged(MIDDLE);
  const told = [];
  const open = (id) => {
    p.gear(id).click();
    p.window.GCShell.join(p.byId.get("widget-panel-frame").contentWindow, (now) => told.push([id, now, p.at.frame.src]), () => {});
  };
  open("farm");
  assert.deepEqual(told, []);
  open("party");
  assert.deepEqual(told, [["farm", false, "farmsettings.html"]], "before its frame has the other's");
  p.press("widget-panel-close");
  assert.deepEqual(told.at(-1), ["party", false, "partysettings.html"]);
  await p.wait(1900);
  assert.equal(p.at.frame.src, "partysettings.html", "it's still saving");
  await p.wait(100);
  assert.equal(p.at.frame.src, "about:blank");
  open("farm");
  p.arrange(false);
  assert.deepEqual(told.at(-1).slice(0, 2), ["farm", false]);
  assert.equal(told.length, 3, "once each");
});

console.log(`${passed} passed`);
