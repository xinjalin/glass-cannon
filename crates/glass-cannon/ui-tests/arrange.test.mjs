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
// drag, the keys held with it, and a widget moved a pixel at a time.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const source = read("hud.js");
// Loaded before it, as the page does.
const lineups = read("lineups.js");
const html = read("hud.html");

// An element with what the script uses of one. Its list of children is only changed by
// append and replaceChildren, and as in a browser, one emptied is scrolled back to the top.
class El {
  constructor(tag) {
    Object.assign(this, { tag, id: "", className: "", type: "", title: "", hidden: false, dataset: {}, scrollTop: 0, rebuilt: 0, children: [], parent: null, text: "", attrs: {}, on: {} });
    this.style = { setProperty() {}, removeProperty() {} };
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

const settle = () => new Promise((ok) => setImmediate(ok));

// The overlay's page, started with these widgets on and these that fade.
async function overlay({ on = [], fades = [], localStorage = storage(), script = source, layout = null } = {}) {
  const byId = new Map();
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) byId.set(id, Object.assign(new El("div"), { id }));
  const root = new El("html");
  const made = [];
  // What a test puts there to be found by a selector.
  const found = {};
  const document = {
    hidden: false,
    documentElement: root,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => {
      const el = new El(tag);
      made.push(el);
      return el;
    },
    querySelector: (sel) => found[sel] || null,
    // The widgets there are: the side ones the script has made.
    querySelectorAll: (sel) => (/^\.widget(\[data-side\]|:not\(\[hidden\]\))?$/.test(sel) ? [...byId.get("widgets").children] : []),
  };
  const heard = {};
  const said = [];
  const resized = [];
  const sent = [];
  // hooks.appearance, once a test sets it, is what a change of theme or text size does to the page.
  const hooks = {};
  // The layout as the app keeps it.
  const kept = { layout };
  const page = {
    window: {
      __TAURI__: {
        core: {
          invoke: async (cmd, args) => {
            sent.push([cmd, args]);
            if (cmd === "widgets_shown") return on;
            if (cmd === "widgets_fading") return fades;
            if (cmd === "appearance") return hooks.appearance ? {} : null;
            if (cmd === "hud_layout") return kept.layout;
            if (cmd === "set_hud_layout") kept.layout = JSON.parse(JSON.stringify(args.layout));
            return null;
          },
        },
        event: { listen: async (name, fn) => (heard[name] = fn) },
      },
      addEventListener: (type, fn) => (type === "message" ? said.push(fn) : type === "resize" && resized.push(fn)),
    },
    document,
    localStorage,
    innerWidth: 1920,
    innerHeight: 1080,
    applyAppearance: (a) => hooks.appearance?.(a),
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
  for (let i = 0; i < 10; i += 1) await settle();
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
      assert.equal(mark.textContent, open ? "▾" : "▸");
      assert.equal(mark.attrs["aria-hidden"], "true", "aria-expanded says it; the mark isn't read out as well");
      const cells = rows.children.filter((c) => !c.hidden);
      assert.equal(cells.length % 3, 0, "a row's name and buttons show or hide together");
      out.push({
        name: name.textContent,
        count: count.textContent,
        dim: count.classList.contains("none"),
        open,
        head,
        rows: Array.from({ length: cells.length / 3 }, (_, r) => ({ name: cells[3 * r].textContent, on: cells[3 * r + 1], fade: cells[3 * r + 2] })),
      });
    }
    return out;
  };
  return {
    byId,
    list,
    made,
    sent,
    localStorage,
    groups,
    group: (name) => groups().find((g) => g.name === name),
    open: () => groups().filter((g) => g.open).map((g) => g.name),
    arrange: (yes = true) => heard["hud-edit"]({ payload: yes }),
    show: (names) => heard["hud-widgets"]({ payload: names }),
    fade: (names) => heard["hud-fading"]({ payload: names }),
    hear: (name, payload) => heard[name]({ payload }),
    found,
    // A widget's or a panel's page to the overlay's.
    message: (data) => said.forEach((fn) => fn({ data })),
    resize: (w, h) => {
      Object.assign(screen, { w, h });
      resized.forEach((fn) => fn());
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
// them (or, for a kind's switch, the kind's name).
const under = (el) => el.children.flatMap((c) => [c, ...under(c)]);
function guidesMenu(p) {
  const all = under(p.byId.get("menu-guides"));
  const buttons = all.filter((el) => el.tag === "button");
  const switches = {};
  for (const [i, el] of all.entries()) if (el.className === "menu-label") switches[el.textContent] = all[i + 1];
  return {
    head: buttons[0],
    body: p.byId.get("menu-guides").children[1],
    switches,
    button: (text, n = 0) => buttons.filter((b) => b.textContent === text)[n],
    says: (name) => all.find((el) => el.className === name).textContent,
  };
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
const NAMES = ["meter and fight", "your character", "combat text", "action bars", "party", "bosses", "world"];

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
    ["player", "vitals", "cast-bar", "cooldowns"],
    ["combat-text", "combat-text-taken", "combat-text-healed", "combat-text-heals"],
    ["action-bar", "action-bar-2", "action-bar-3", "action-bar-4", "action-bar-5", "action-bar-6"],
    ["party", "party-cooldowns"],
    ["boss-warnings", "boss-timers"],
    ["timers", "timer-pins", "cubes", "pets", "farm", "market-pins"],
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
  assert.deepEqual(counts(), { "meter and fight": "1 of 5 on", "your character": "none on", "combat text": "2 of 4 on", "action bars": "1 of 2 on", party: "none on", bosses: "none on", world: "none on" });
  assert.deepEqual(p.groups().filter((g) => g.dim).map((g) => g.name), ["your character", "party", "bosses", "world"]);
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

await test("the columns have their titles only while a group is open", async () => {
  const p = await overlay({ on: ["meter"] });
  p.arrange();
  const bare = () => p.byId.get("arrange-menu").classList.contains("all-folded");
  assert.equal(bare(), true);
  p.group("world").head.click();
  assert.equal(bare(), false);
  p.press("menu-fold-all");
  assert.equal(bare(), true);
  assert.match(read("hud.css"), /\.all-folded \.menu-cols span:not\(:first-child\) \{ visibility: hidden; \}/);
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
  assert.deepEqual(JSON.parse(p.localStorage.kept["arrange-folded"]).sort(), ["action-bars", "bosses", "character", "combat-text", "party"]);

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
  const says = (r) => [r.on.textContent, r.on.attrs["aria-pressed"], r.fade.textContent, r.fade.attrs["aria-pressed"]];
  assert.deepEqual(says(row), ["[on]", "true", "[stays]", "false"]);
  assert.equal(row.on.title, "Show or hide the combat text: healing in");
  assert.equal(row.fade.title, "The combat text: healing in always shows: click to have it fade outside combat");
  assert.deepEqual(says(p.group("meter and fight").rows[0]), ["[on]", "true", "[fades]", "true"]);
  p.show(["meter"]);
  p.fade(["combat-text-healed"]);
  assert.deepEqual(says(row), ["[off]", "false", "[fades]", "true"]);
  assert.equal(row.fade.title, "The combat text: healing in fades outside combat: click to keep it shown");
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

await test("[open all] and [fold all], remembered too", async () => {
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
  // [open all] at the screen's foot moves the menu most of all: the button now under the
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
    const panel = p.byId.get("widget-panel");
    Object.assign(panel, { hidden: true, offsetWidth: 380, offsetHeight: 500 });
    p.found[`.widget[data-widget="${widget}"]`] = { getBoundingClientRect: () => ({ ...rect, right: rect.left + rect.width }) };
    p.message({ type: "gc-panel-height", height: 400 });
    p.message({ type: "gc-open-settings", widget });
    await new Promise((ok) => setTimeout(ok, 200));
    assert.equal(panel.hidden, false);
    // (So its timer for a page that never says how tall it is doesn't outlast the test.)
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
  // Not one of the widgets' groups: [fold all] leaves it.
  p.press("menu-fold-all");
  assert.equal(g.body.hidden, false);
  assert.equal(guidesMenu(p).head, g.head, "the same button, redrawn");
  const again = await overlay({ localStorage: storage(p.localStorage.kept) });
  again.arrange();
  g = guidesMenu(again);
  assert.equal(g.body.hidden, false);
  assert.match(g.body.textContent, /Ctrl.*Shift.*double-click/);
});

await test("a kind of guide turned off is kept with the layout, and off", async () => {
  const p = await overlay({ on: ["combat-text", "combat-text-taken"], layout: COMBAT });
  p.arrange();
  const g = guidesMenu(p);
  g.switches.mirror.click();
  g.switches["equal spacing"].click();
  g.switches["equal spacing"].click();
  assert.deepEqual(p.kept.layout._guides, { edges: true, mirror: false, spacing: true, sizes: true, measure: true });
  assert.deepEqual([g.switches.mirror.textContent, g.switches.mirror.attrs["aria-pressed"], g.switches["equal spacing"].textContent], ["[off]", "false", "[on]"]);
  assert.match(g.head.textContent, /4 of 5 on$/);
  // Started again: still off, and damage taken goes by the grid where its mirror was.
  const again = await overlay({ on: ["combat-text", "combat-text-taken"], layout: p.kept.layout });
  again.arrange();
  assert.equal(guidesMenu(again).switches.mirror.textContent, "[off]");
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
  assert.equal(g.button("[clear lines]").disabled, true);
  g.button("[+ vertical line]").click();
  g.button("[+ horizontal line]").click();
  g.button("[+ vertical line]").click();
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
  // A double click takes that one away; [clear lines] all.
  for (const fn of again.lines()[1].on.dblclick) fn();
  assert.equal(again.kept.layout._lines.x.length, 1);
  assert.equal(again.lines().length, 2);
  guidesMenu(again).button("[clear lines]").click();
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
  assert.deepEqual([g.button("[+ horizontal line]").disabled, g.button("[+ vertical line]").disabled], [true, false]);
  for (let i = 0; i < 20; i += 1) g.button("[+ vertical line]").click();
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
  const right = g.button("[→]");
  assert.equal(right.disabled, true);
  assert.equal(g.says("menu-at"), "click a widget first");
  const el = p.widget("combat-text-taken");
  el.mouse("pointerdown", 1500, 500);
  el.mouse("pointerup", 1500, 500);
  assert.deepEqual([g.says("menu-touched"), g.says("menu-at"), right.disabled], ["combat text: taken", "left 1453 · top 453 · 160 × 214", false]);
  assert.ok(el.classList.contains("touched") && !p.widget("combat-text").classList.contains("touched"));
  right.click();
  right.click(2);
  g.button("[↑]").click();
  assert.deepEqual(boxOf(el), [1455, 452, 160, 214]);
  g.button("[↓]", 1).click();
  assert.deepEqual(boxOf(el), [1455, 460, 160, 214]);
  assert.equal(g.says("menu-at"), "left 1455 · top 460 · 160 × 214");
  assert.ok(Math.abs(p.kept.layout["combat-text-taken"].x * 1920 - 1455) < 1e-6);
  assert.equal(p.guides().length, 0);
  // Not off the screen.
  for (let i = 0; i < 60; i += 1) g.button("[→]", 1).click();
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
    assert.equal(g.says("menu-at"), `left ${left} · top ${top} · ${w} × ${h}`);
    return left;
  };
  assert.equal(right(), 1453);
  p.press("edit-reset");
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
  assert.equal(guidesMenu(p).button("[→]").disabled, false);
});

await test("new lines go each side of the middle, none on another", async () => {
  // 64 px on a low screen: fewer steps than there can be lines.
  for (const h of [1080, 617]) {
    const p = await overlay({ layout: { _grid: 64 } });
    p.resize(1920, h);
    p.arrange();
    const add = guidesMenu(p).button("[+ horizontal line]");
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
  guidesMenu(p).button("[→]").click();
  assert.deepEqual([boxOf(el)[0], p.guides().length], [left + 1, 0]);
});

await test("a centre line lit, or a line that's met, has its colour", () => {
  const css = read("hud.css").replace(/\/\*[\s\S]*?\*\//g, "");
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
    assert.equal(colour(["guide", way, "centre", "on"], side), "var(--warn)");
    assert.equal(colour(["guide", way, "met", "own"], side), "var(--warn)");
    assert.equal(colour(["guide", way, "met"], side), "var(--accent)");
  }
});

await test("[reset layout] keeps the grid, the guides and your lines", async () => {
  const p = await overlay({ on: ["combat-text"], layout: { ...COMBAT, _guides: { mirror: false }, _lines: { x: [0.25], y: [] } } });
  p.arrange();
  p.press("edit-reset");
  assert.deepEqual(p.kept.layout, { _grid: 8, _guides: { mirror: false }, _lines: { x: [0.25], y: [] } });
  assert.equal(p.lines().length, 1);
  // And it says so.
  assert.match(html.match(/<button id="edit-reset"[^>]*>/)[0], /title="[^"]*your own lines stay[^"]*\[clear lines\]/);
});

await test("no guide is ever in the mouse's way, or animated", () => {
  const css = read("hud.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /#guides \{[^}]*pointer-events: none/);
  let seen = 0;
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!/guide|own-line/.test(sel)) continue;
    seen += 1;
    assert.ok(!/transition|animation/.test(body), `${sel.trim()} is animated`);
    if (/pointer-events: auto/.test(body)) assert.equal(sel.trim(), ".own-line");
  }
  assert.ok(seen > 20);
  assert.match(css, /#own-lines \{ display: none;/);
});

await test("the list scrolls inside the menu, and folding isn't animated", () => {
  const css = read("hud.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const list = css.match(/#arrange-menu > #menu-widgets \{([^}]*)\}/)[1];
  assert.match(list, /max-height: 70vh/);
  assert.match(list, /overflow-y: auto/);
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (/menu/.test(sel)) assert.ok(!/transition|animation/.test(body), `${sel.trim()} is animated`);
  }
});

console.log(`${passed} passed`);
