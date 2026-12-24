// A widget's icons over its redraws (ui/panel.js's iconFor and morph): node
// crates/glass-cannon/ui-tests/icons.test.mjs (exits non-zero on a failure).
//
// An icon is a long data URL, and giving one to an <img> has the browser take it in again.
// What this holds the page to: once a list has been drawn twice, drawing it again gives no
// <img> its picture, whether the list is morphed or put in the old one's place; the icons
// shown stay the same elements; and one element is never wanted in two places at once.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const panel = readFileSync(new URL("../ui/panel.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cut = (from, to) => {
  const a = panel.indexOf(from);
  const b = panel.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `panel.js has ${from}`);
  return panel.slice(a, b);
};
const code = cut("function el(tag,", "\nfunction fmt(") + cut("// Skill icons by key", '\ninvoke("appearance")');

// Just enough of a page: elements with attributes, children and a place in it. Every
// picture given to an <img> is counted, and every time one is read.
const count = { set: 0, read: 0 };
class Node_ {
  constructor(tag) {
    this.nodeType = 1;
    this.nodeName = tag.toUpperCase();
    this.attrs = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.textContent = "";
    this.style = { cssText: "" };
  }
  get className() { return this.getAttribute("class") || ""; }
  set className(v) { this.setAttribute("class", v); }
  set src(v) { this.setAttribute("src", v); }
  set alt(v) { this.setAttribute("alt", v); }
  get attributes() {
    const self = this;
    return [...this.attrs.keys()].map((name) => ({ name, get value() { return self.getAttribute(name); } }));
  }
  hasAttribute(n) { return this.attrs.has(n); }
  getAttribute(n) {
    if (n === "src") count.read += 1;
    return this.attrs.get(n) ?? null;
  }
  setAttribute(n, v) {
    if (n === "src") count.set += 1;
    this.attrs.set(n, v);
  }
  removeAttribute(n) { this.attrs.delete(n); }
  get isConnected() { return this === body || (!!this.parentNode && this.parentNode.isConnected); }
  remove() {
    if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((k) => k !== this);
    this.parentNode = null;
  }
  append(...kids) {
    for (const k of kids) {
      k.remove();
      k.parentNode = this;
      this.childNodes.push(k);
    }
  }
  replaceChildren(...kids) {
    for (const k of [...this.childNodes]) k.remove();
    this.append(...kids);
  }
  replaceWith(k) {
    k.remove();
    const at = this.parentNode;
    at.childNodes[at.childNodes.indexOf(this)] = k;
    k.parentNode = at;
    this.parentNode = null;
  }
}
const body = new Node_("body");

const asked = [];
const { morph, iconFor, el } = new Function("document", "invoke", "lastSeen", `${code}; return { morph, iconFor, el };`)(
  { createElement: (tag) => new Node_(tag) },
  async (cmd, { skill }) => {
    assert.equal(cmd, "skill_icon");
    asked.push(skill);
    return skill === 404 ? null : `data:image/png;base64,${skill}`;
  },
  new Map(),
);
const turn = () => new Promise((ok) => setImmediate(ok));

// A list as a widget builds it: a row each, with its icon and a time.
const rows = (keys, time = "") =>
  keys.map((key) => {
    const li = el("li", "cd");
    li.append(iconFor(key, `Skill ${key}`), el("span", "time", time));
    return li;
  });
const images = (list) => list.childNodes.map((li) => li.childNodes[0]);
const shows = (list) => images(list).map((i) => i.attrs.get("src") ?? null);
const url = (key) => `data:image/png;base64,${key}`;

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${name}`);
}

await test("until an icon has come there's a letter, and it's asked for once", async () => {
  const list = new Node_("ol");
  body.append(list);
  let came = 0;
  const [a, b] = [iconFor(1, "Jab", () => (came += 1)), iconFor(1, "Jab")];
  assert.deepEqual([a.nodeName, b.nodeName], ["SPAN", "SPAN"]);
  iconFor(2, "Slam");
  iconFor(3, "Kick");
  iconFor(404, "None");
  await turn();
  assert.deepEqual(asked, [1, 2, 3, 404]);
  assert.equal(came, 1);
  assert.equal(iconFor(404, "None").nodeName, "SPAN");
  await turn();
});

for (const [how, draw] of [
  ["morphed", (list, kids) => morph(list, kids)],
  ["replaced", (list, kids) => list.replaceChildren(...kids)],
]) {
  await test(`a list ${how} again and again gives no <img> its picture again`, async () => {
    const list = new Node_("ol");
    body.append(list);
    const keys = [1, 2, 3, 2];
    for (const t of ["3", "2"]) {
      draw(list, rows(keys, t));
      await turn();
    }
    const first = images(list);
    Object.assign(count, { set: 0, read: 0 });
    for (let i = 0; i < 50; i += 1) {
      draw(list, rows(keys, String(i)));
      await turn();
      assert.deepEqual(shows(list), keys.map(url));
      assert.equal(new Set(images(list)).size, keys.length);
    }
    assert.deepEqual(count, { set: 0, read: 0 });
    if (how === "morphed") assert.ok(images(list).every((img, i) => img === first[i]), "the icons shown stay where they are");
    list.remove();
  });
}

await test("a row whose icon changes shows the new one, and the old one's is right elsewhere", async () => {
  const list = new Node_("ol");
  body.append(list);
  for (const keys of [[1, 2, 3], [2, 1, 3], [3, 3, 1], [1], [404, 2], [2, 404], [1, 2, 3]]) {
    morph(list, rows(keys));
    await turn();
    assert.deepEqual(shows(list), keys.map((k) => (k === 404 ? null : url(k))));
  }
  list.remove();
});

await test("two lists built in one turn don't take each other's icons", async () => {
  const [a, b] = [new Node_("ol"), new Node_("ol")];
  body.append(a, b);
  for (let i = 0; i < 4; i += 1) {
    const [ra, rb] = [rows([1, 2]), rows([2, 1])];
    morph(a, ra);
    b.replaceChildren(...rb);
    assert.deepEqual(shows(a), [url(1), url(2)]);
    assert.deepEqual(shows(b), [url(2), url(1)]);
    await turn();
  }
});

await test("a morph still changes what's not an icon", async () => {
  const list = new Node_("ol");
  body.append(list);
  morph(list, rows([1], "9"));
  await turn();
  const li = el("li", "cd soon");
  li.append(iconFor(1, "Jab"), el("span", "time late", "8"));
  morph(list, [li]);
  assert.equal(list.childNodes[0].className, "cd soon");
  assert.equal(list.childNodes[0].childNodes[1].className, "time late");
});

console.log(`${passed} passed`);
