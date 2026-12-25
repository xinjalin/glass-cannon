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
// its box.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const source = read("hud.js");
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
async function overlay({ on = [], fades = [], localStorage = storage(), script = source } = {}) {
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
    querySelectorAll: (sel) => (/^\.widget(\[data-side\])?$/.test(sel) ? [...byId.get("widgets").children] : []),
  };
  const heard = {};
  const said = [];
  const sent = [];
  // hooks.appearance, once a test sets it, is what a change of theme or text size does to the page.
  const hooks = {};
  const page = {
    window: {
      __TAURI__: {
        core: {
          invoke: async (cmd, args) => {
            sent.push([cmd, args]);
            if (cmd === "widgets_shown") return on;
            if (cmd === "widgets_fading") return fades;
            if (cmd === "appearance") return hooks.appearance ? {} : null;
            return null;
          },
        },
        event: { listen: async (name, fn) => (heard[name] = fn) },
      },
      addEventListener: (type, fn) => type === "message" && said.push(fn),
    },
    document,
    localStorage,
    innerWidth: 1920,
    innerHeight: 1080,
    applyAppearance: (a) => hooks.appearance?.(a),
    onTick() {},
  };
  new Function(...Object.keys(page), script)(...Object.values(page));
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
    hooks,
    press: (id) => byId.get(id).click(),
  };
}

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
    ["meter", "target", "stagger", "death-popup"],
    ["player", "vitals", "cast-bar", "cooldowns"],
    ["combat-text", "combat-text-taken", "combat-text-healed", "combat-text-heals"],
    ["action-bar", "action-bar-2", "action-bar-3", "action-bar-4", "action-bar-5", "action-bar-6"],
    ["party", "party-cooldowns"],
    ["boss-warnings", "boss-timers"],
    ["timers", "timer-pins", "cubes", "pets", "farm", "market-pins"],
  ]);
  assert.deepEqual(listed.flat().sort(), [...ALL].sort(), "each once, and none left out");
  assert.deepEqual(p.group("combat text").rows.map((r) => r.name), ["damage dealt", "damage taken", "healing received", "healing done"]);
  assert.deepEqual(p.group("meter and fight").rows.map((r) => r.name), ["meter", "target frame", "stagger bar", "death popup"]);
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
  assert.deepEqual(counts(), { "meter and fight": "1 of 4 on", "your character": "none on", "combat text": "2 of 4 on", "action bars": "1 of 2 on", party: "none on", bosses: "none on", world: "none on" });
  assert.deepEqual(p.groups().filter((g) => g.dim).map((g) => g.name), ["your character", "party", "bosses", "world"]);
  p.show(["meter", "target", "party"]);
  assert.equal(p.group("meter and fight").count, "2 of 4 on");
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
