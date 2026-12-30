// No label of the app's own stands in square brackets: every text, title, aria-label,
// placeholder and css `content` of ui/, and every text src/ hands a page. And the controls the
// overlay's widgets have instead (panel.css's .w-switch and button.link, on the pet tracker and
// the world timers). node brackets.test.mjs (exits non-zero on a failure).
//
// It reads the sources, not a drawn page. What isn't a label is told by where it stands: a
// selector by what it's given to, or by an attribute in it; what's looked for in another text
// (the game's own names have brackets, "Time [Siel]", and pages take them off); an empty list;
// a shader; a regular expression, which is no text; a type in the script that makes shortcuts.

import { readdirSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { Node, flush, parse, read, run } from "./shellpage.mjs";

const uiFiles = readdirSync(new URL("../ui/", import.meta.url)).filter((f) => /\.(html|js|css)$/.test(f)).sort();
const rustFiles = readdirSync(new URL("../src/", import.meta.url)).filter((f) => f.endsWith(".rs")).sort();
const rust = (name) => read(`../src/${name}`);

// ---------------------------------------------------------------- the scan

// What a text is as it's shown: a bracket can be written in other ways than as itself.
const NAMED = { lsqb: "[", lbrack: "[", rsqb: "]", rbrack: "]" };
const code = (n) => (n <= 0x10ffff ? String.fromCodePoint(n) : "\uFFFD");
const fromHtml = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));?/gi, (all, x, d, name) => (x ? code(parseInt(x, 16)) : d ? code(Number(d)) : NAMED[name] || all));
const fromCss = (s) => s.replace(/\\([\da-f]{1,6})\s?/gi, (_, x) => code(parseInt(x, 16)));
const fromJs = (s) => s.replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|([^]))/gi, (_, a, b, c, d) => (d === undefined ? code(parseInt(a || b || c, 16)) : d === "\n" ? "" : /[nrt]/.test(d) ? " " : d));

// Something filled in as the page runs (`${…}`, {} in Rust).
const FILLED = "\uE000";
// Whether a text has a bracket that's a label's, or one half of it: [on], [ done ], [+ line],
// [←], `[${name}]`, "[" alone to be put before a word. Not "[]", an empty list.
const bracketed = (text) => /[[\]]/.test(text.replace(/\[\]/g, ""));

// An attribute in a selector, as only a selector has it: [data-key], [aria-checked="true"],
// [title], [type=text]. (Only the bare names that nobody would write on a button.)
const ATTRIBUTE = /\[(?:(?:data|aria)-[\w-]+|[\w-]+(?=[~|^$*]?=)|tabindex|src|href)(?:[~|^$*]?=(?:"[^"]*"|'[^']*'|[^\]"']*))?(?: i)?\]/g;
// What takes a selector, or a text to look for: the literal is the first thing it's given.
const NOT_SHOWN = /\.(?:querySelector(?:All)?|closest|matches|replace(?:All)?|split|includes|indexOf|startsWith|endsWith)\(\s*$/;

const SHADER = /\b(?:uniform|void main|const (?:vec|float)\d?|vec[234]\(|float\()/;

// Every literal of a script: { at, text, before }, its escapes as they come out, `${…}` as one
// sign (what's inside is read for literals of its own). Comments and regular expressions aren't.
function literalsOf(s) {
  const out = [];
  let i = 0;
  let last = ""; // The code just before ("x" for a literal).
  const regexMay = () => /(?:^|[=(,:;!&|?{}[>~+*%<-]|\b(?:return|typeof|case|of|in|await|else))$/.test(last.trimEnd());
  const walk = (inside) => {
    for (let depth = 0; i < s.length; ) {
      const [c, d] = [s[i], s[i + 1]];
      if (c === "/" && d === "/") i = s.indexOf("\n", i) < 0 ? s.length : s.indexOf("\n", i);
      else if (c === "/" && d === "*") i = s.indexOf("*/", i + 2) + 2;
      else if (c === '"' || c === "'") {
        const at = i++;
        while (s[i] !== c) i += s[i] === "\\" ? 2 : 1;
        out.push({ at, text: fromJs(s.slice(at + 1, i++)), before: s.slice(Math.max(0, at - 40), at) });
        last = "x";
      } else if (c === "`") {
        const at = i++;
        let text = "";
        let from = i;
        while (s[i] !== "`") {
          if (s[i] === "\\") i += 2;
          else if (s[i] === "$" && s[i + 1] === "{") {
            text += fromJs(s.slice(from, i)) + FILLED;
            i += 2;
            last = "(";
            walk(true);
            from = i;
          } else i += 1;
        }
        out.push({ at, text: text + fromJs(s.slice(from, i++)), before: s.slice(Math.max(0, at - 40), at) });
        last = "x";
      } else if (c === "/" && regexMay()) {
        for (let set = false; (i += 1) < s.length && (set || s[i] !== "/"); ) {
          if (s[i] === "\\") i += 1;
          else if (s[i] === "[") set = true;
          else if (s[i] === "]") set = false;
        }
        i += 1;
        last = "x";
      } else {
        if (c === "{") depth += 1;
        if (c === "}" && inside && !depth--) return void (i += 1);
        last = (last + c).slice(-40);
        i += 1;
      }
    }
  };
  walk(false);
  return out;
}

const lineOf = (s, at) => s.slice(0, at).split("\n").length;
const short = (t) => t.replaceAll(FILLED, "…").replace(/\s+/g, " ").trim().slice(0, 120);
const blank = (m) => m.replace(/[^\n]/g, " ");

function inScript(name, s) {
  return literalsOf(s)
    .filter(({ text, before }) => bracketed(text) && !NOT_SHOWN.test(before) && bracketed(text.replace(ATTRIBUTE, "")) && !SHADER.test(text))
    .map(({ at, text }) => `${name}:${lineOf(s, at)} ${short(text)}`);
}

function inPage(name, s) {
  const bare = s.replace(/<!--[^]*?-->/g, blank);
  const found = [];
  for (const m of bare.matchAll(/<\/?[a-z!][^\s>]*((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+/gi)) {
    if (m[1] === undefined) {
      if (bracketed(fromHtml(m[0]))) found.push(`${name}:${lineOf(s, m.index + m[0].search(/\S/))} ${short(m[0])}`);
    } else for (const [, attr, a, b, c] of m[1].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) if (bracketed(fromHtml(a ?? b ?? c))) found.push(`${name}:${lineOf(s, m.index)} ${attr}: ${short(a ?? b ?? c)}`);
  }
  return found;
}

// The texts in any declaration, as `content` can have its own from a variable or `quotes`. (A
// selector's are no declaration's: a { follows them.)
function inSheet(name, s) {
  const bare = s.replace(/\/\*[^]*?\*\//g, blank);
  const TEXT = /"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'/g;
  return [...bare.matchAll(/(?<=[\s;{])([\w-]+)\s*:((?:[^;{}"']|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*')*)(?=[;}]|$)/g)]
    .filter((m) => (m[2].match(TEXT) || []).some((t) => bracketed(fromCss(t))))
    .map((m) => `${name}:${lineOf(s, m.index)} ${m[1]}:${short(m[2])}`);
}

// Rust's texts, its tests aside: any bracket, one half of a pair too, but for a list of numbers,
// a type in the shortcuts' script ([Environment]::…) and what's looked for in another text.
const LOOKED_FOR = /\.(?:r?find|r?split(?:_once)?|contains|matches|starts_with|ends_with|strip_prefix|strip_suffix|trim_(?:start_|end_)?matches|replace)\(\s*$/;
function inRust(name, s) {
  const own = s.split("\n#[cfg(test)]\n")[0];
  const found = [];
  for (const m of own.matchAll(/\/\/[^\n]*|\/\*[^]*?\*\/|'(?:\\[^'\n]+|[^\\'\n])'|\br(#*)"([^]*?)"\1|"((?:\\[^]|[^"\\])*)"/g)) {
    // (A single sign too, as it can be pushed on to a text.)
    const text = m[2] ?? (m[3] !== undefined ? fromJs(m[3]) : /^'[[\]]'$/.test(m[0]) ? m[0][1] : undefined);
    if (text !== undefined && bracketed(text.replace(/\[\w+\]::|\[[\d, ]*\]/g, "")) && !LOOKED_FOR.test(own.slice(Math.max(0, m.index - 40), m.index))) found.push(`${name}:${lineOf(own, m.index)} ${short(text)}`);
  }
  return found;
}

const scan = (name, s) => (name.endsWith(".html") ? inPage : name.endsWith(".css") ? inSheet : name.endsWith(".rs") ? inRust : inScript)(name, s);

// ---------------------------------------------------------------- the widgets' controls

const bare = (css) => css.replace(/\/\*[^]*?\*\//g, "");
const rulesOf = (css) => [...bare(css).matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, s, b]) => [s.trim().replace(/\s+/g, " "), b.trim()]);
const panel = rulesOf(read("panel.css"));

const rule = (selector) => {
  const found = panel.filter(([s]) => s === selector);
  assert.equal(found.length, 1, `${found.length} rules for ${selector}`);
  return Object.fromEntries(found[0][1].split(";").map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")), d.slice(d.indexOf(":") + 1).trim()]));
};

// A widget's page, run in just enough of one, with the app's answers made up.
async function widget(html, scripts, answers) {
  const doc = { on: {}, hidden: false, activeElement: null };
  const root = parse(read(html), doc);
  const w = { calls: [], heard: {}, ticks: [], $: (id) => root.all().find((n) => n.id === id) || null, root };
  Object.assign(doc, { documentElement: root, getElementById: w.$, createElement: (t) => new Node(t, doc), addEventListener() {} });
  const el = (tag, cls, text) => {
    const n = new Node(tag, doc);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const invoke = async (cmd, args) => {
    w.calls.push([cmd, args]);
    const a = answers[cmd];
    return structuredClone((typeof a === "function" ? a(args || {}) : a) ?? null);
  };
  const context = vm.createContext({
    console, document: doc, structuredClone, el, invoke, $: w.$, fmt: String, clock: String, dayAndTime: () => "20:00", timeOfDay: () => "20:00",
    tauri: { event: { listen: async (name, fn) => void (w.heard[name] ||= []).push(fn) } },
    onTick: (ms, fn) => w.ticks.push([ms, fn]), setInterval: (fn, ms) => w.ticks.push([ms, fn]), setTimeout: () => 0,
  });
  context.window = context;
  // (A drawn sign, as theme.js makes it.)
  vm.runInContext(read("theme.js").match(/\nwindow\.sign = [^]*?\n\};\n/)[0], context);
  for (const f of scripts) vm.runInContext(read(f), context, { filename: f });
  await flush();
  w.sent = (cmd) => w.calls.filter(([c]) => c === cmd).map(([, a]) => structuredClone(a));
  return w;
}
const timers = (answers) => widget("timers.html", ["schedule.js", "timers.js"], { timer_settings: { region: "as", alerts: [], alert_lead_min: 5 }, field_bosses: [], timer_pins: { pins: [], world_events: [] }, ...answers });

await run({
  "the scan finds a label in brackets however it's written, and nothing else"() {
    const has = (name, s) => scan(name, s).length;
    // On a page.
    for (const s of ["<b>[on]</b>", "<b>[ done ]</b>", "<b>\n  [open all]\n</b>", '<b title="press [clear lines]">x</b>', "<b aria-label='[x]'>x</b>", '<input placeholder="[name]">', "<b>&#91;on&#93;</b>", "<b>&lsqb;on&rsqb;</b>", "<b title=[on]>x</b>"]) assert.equal(has("a.html", s), 1, s);
    for (const s of ["<b>on</b>", "<b title=on hidden>x</b>", "<!-- [on] -->", "<b>410 (+485)</b>", '<b title="a > b">on</b>']) assert.equal(has("a.html", s), 0, s);
    // In a script.
    for (const s of ['t = "[on]";', "t = '[off]';", "t = `[${g}]`;", 't = "[+ vertical line]";', 't = "[★ only]";', 't = "[←]";', 't = on ? "[" + x + "]" : "";', 't = "\\u005bon\\x5d";', "t = `a ${b ? `[${c}]` : 1}`;", 't = "or [nearest] for the pets";', "s = a / b; t = '[on]'; u = c / d;", 't = "[open]";', 't = "[title]";', "return /x/.test(a) ? '[on]' : 1;"]) assert.ok(has("a.js", s) >= 1, s);
    for (const s of ['t = "[]";', 'q("[data-tab]");', "q('.a[aria-checked=\"true\"] b');", "q(`[data-key=\"${k}\"]`);", 't = name.replaceAll("[", "(");', 'n.querySelector("[open]");', "n.closest('b[title]');", "// [on]", "/* [on] */", "r = /[on]/;", "r = s.replace(/\\[x\\]/g, 1);", "a = b[on]; c = `${d[0]}`;", "t = `x ${a[0]} y`;"]) assert.equal(has("a.js", s), 0, s);
    // In a sheet.
    for (const s of ['a::before { content: "["; }', "a::after{content:'on ]'}", 'a::after { content: "\\5B on"; }', 'a::before { color: red; content: "[" attr(data-x); }', 'a { --open: "["; } a::before { content: var(--open); }', 'a { quotes: "[" "]"; }', 'a:hover b { color: red; } @media (width < 9px) { a::after { content: "]" } }']) assert.equal(has("a.css", s), 1, s);
    for (const s of ['a:not([title="x"]) b { color: red; }', '@media (width > 9px) { a:is([data-x="1"], b) { color: red; } }', 'a[title]::before { content: "x"; }', "a { content: attr(data-x); }", '/* content: "[" */', "a { grid-template-columns: [x] 1fr; }"]) assert.equal(has("a.css", s), 0, s);
    // In Rust.
    for (const s of ['f("[on]");', 'f("press [clear lines] first");', 'format!("[{}]", x)', 'let c = \'"\'; f("[tab]");', 'f(r#"say "[on]""#);', 'format!("[{n} widgets]")', 'format!("[{:?}]", x)', 's.push_str("[");', "s.push('[');",'s.push_str("on]");', 'f("\\u{5b}on");', 's.replace("a", "[on]")']) assert.equal(has("a.rs", s), 1, s);
    for (const s of ['/// as [export] would', 'f("[]");', 'js.find("x = [")', 's.replace("[", "(")', "s.find('[')", "s.push('{');", 'f("[1,2]");', "let a: [u8; 4] = b[on];", 'f("$x = [Environment]::Exit(0)");', "x\n#[cfg(test)]\nmod tests { f(\"[on]\") }"]) assert.equal(has("a.rs", s), 0, s);
    assert.match(scan("a.js", "a;\nb;\nt = '[on]';")[0], /^a\.js:3 \[on\]$/, "and says where");
  },

  "the scan reads every file of the pages, to its end"() {
    assert.ok(uiFiles.length > 100 && rustFiles.length > 30, `${uiFiles.length} and ${rustFiles.length} files`);
    // (A quote or a slash taken wrongly would have it read the rest as something else.)
    for (const f of uiFiles.filter((f) => f.endsWith(".js"))) assert.ok(scan(f, `${read(f)}\n;t = "[to the end]";`).some((x) => x.endsWith("[to the end]")), f);
    for (const f of uiFiles.filter((f) => f.endsWith(".html"))) assert.ok(scan(f, `${read(f)}<p>[to the end]</p>`).some((x) => x.endsWith("[to the end]")), f);
    for (const f of uiFiles.filter((f) => f.endsWith(".css"))) assert.ok(scan(f, `${read(f)}\n.z::after { content: "[to the end]"; }`).some((x) => x.includes("[to the end]")), f);
    for (const f of rustFiles) assert.ok(scan(f, `${rust(f).split("\n#[cfg(test)]\n")[0]}\nf("[to the end]");`).some((x) => x.endsWith("[to the end]")), f);
  },

  "no page of the app has a label in square brackets"() {
    const found = uiFiles.flatMap((f) => scan(f, read(f)));
    assert.deepEqual(found, [], `${found.length} in brackets:\n  ${found.join("\n  ")}\n`);
  },

  "nor has a text the app hands them"() {
    const found = rustFiles.flatMap((f) => scan(f, rust(f)));
    assert.deepEqual(found, [], `${found.length} in brackets:\n  ${found.join("\n  ")}\n`);
  },

  async "the pet tracker's nearest is a switch, and says which way it is"() {
    let on = false;
    const pet = (id, name, in_view) => ({ id, name, genus: "Fera", level: 1, souls: 2, need: 5, in_view, tracked: false });
    const pets = [pet(1, "Made-up Fossa", 3), pet(2, "Made-up Klaw", 0)];
    const w = await widget("pets.html", ["pets.js"], { pet_tracker: () => ({ synced: true, character: "Player-A", nearest: on, pets }), set_pet_tracker_nearest: (a) => void (on = a.on) });
    const b = w.$("nearest");
    assert.deepEqual([b.tag, b.classList.contains("w-switch"), b.textContent, b.getAttribute("aria-pressed")], ["button", true, "nearest", "false"]);
    // With none tracked, the widget says what to press by the word that's on it.
    assert.match(w.$("empty").textContent, /“nearest”/);
    b.click();
    await flush();
    assert.deepEqual(w.sent("set_pet_tracker_nearest"), [{ on: true }]);
    assert.equal(b.getAttribute("aria-pressed"), "true");
    assert.equal(w.$("list").children.length, 1);
    b.click();
    await flush();
    assert.deepEqual([b.getAttribute("aria-pressed"), on], ["false", false]);
    // Nothing in it but its word: the switch is the sheet's.
    assert.equal(b.children.length, 0);
  },

  async "the world timers' ★ only is a switch, made again only when it's pressed or the settings change"() {
    const s = { region: "as", alerts: [], alert_lead_min: 5, favourites: ["spacetime-rift"], favourites_only: false };
    const w = await timers({ timer_settings: () => s, set_timer_favourites_only: (a) => void (s.favourites_only = a.on) });
    const only = () => w.$("regions").children.at(-1);
    const b = only();
    assert.deepEqual([b.tag, b.classList.contains("w-switch"), b.classList.contains("fav-filter"), b.textContent], ["button", true, true, "only"]);
    // (Pressed, not selected: it's no tab.)
    assert.deepEqual([b.getAttribute("aria-pressed"), b.getAttribute("aria-selected")], ["false", null]);
    // Nothing in it but its word and the star before it, which is drawn.
    assert.deepEqual(b.children.map((n) => n.className), ["w-i i-star"]);
    const all = w.$("list").children.length;
    assert.ok(all > 1);
    // A star's title names it by the word that's on it. The stars, bells and pins are drawn,
    // and each says whether it's on.
    const signOf = (n) => [n.children.map((s) => s.className).join(), n.textContent, n.getAttribute("aria-pressed")];
    const stars = w.$("list").querySelectorAll(".star");
    assert.deepEqual(stars.filter((x) => x.classList.contains("on")).map(signOf), [["w-i i-star", "", "true"]]);
    const star = stars.find((x) => !x.classList.contains("on"));
    assert.deepEqual(signOf(star), ["w-i i-star-empty", "", "false"]);
    assert.deepEqual(["bell", "pin-toggle"].map((c) => signOf(w.$("list").querySelector(`.${c}`))), [["w-i i-bell-off", "", "false"], ["w-i i-pin", "", "false"]]);
    assert.match(star.title, /“★ only”/);
    for (const [, tick] of w.ticks) tick();
    await flush();
    assert.equal(only(), b, "no tick makes it anew");
    b.click();
    await flush();
    assert.deepEqual(w.sent("set_timer_favourites_only"), [{ on: true }]);
    assert.equal(only().getAttribute("aria-pressed"), "true");
    assert.equal(w.$("list").children.length, 1);
    only().click();
    await flush();
    assert.equal(only().getAttribute("aria-pressed"), "false");
    assert.equal(w.$("list").children.length, all);
  },

  async "the tickets' button says what it does, in words alone"() {
    const w = await timers({ contents: { tickets_ms: 1, odyle: null, abyss: [], tickets: [{ id: 1, name: "Made-up ticket", count: 2 }, { id: 2, name: null, count: 1 }, { id: 3, name: null, count: 0 }] } });
    const more = w.$("all-tickets");
    assert.deepEqual([more.hidden, more.className, more.textContent], [false, "link", "show all 3 tickets to name them"]);
    assert.equal(w.$("tickets").children.length, 1);
    more.click();
    assert.equal(more.textContent, "hide unnamed tickets");
    assert.equal(w.$("tickets").children.length, 3);
    more.click();
    assert.equal(w.$("tickets").children.length, 1);
  },

  "both are drawn by the sheet in the overlay's own colours, still, and as cheap as a word"() {
    const own = panel.filter(([s]) => /\.w-switch|button\.link/.test(s));
    assert.ok(own.length >= 7, String(own.length));
    for (const [s, b] of own) {
      for (const [, name] of b.matchAll(/var\((--[\w-]+)/g)) assert.ok(["--text", "--muted", "--accent", "--accent-fill", "--ink", "--line-faint"].includes(name), `${s}: ${name}`);
      assert.doesNotMatch(b, /transition|animation|box-shadow|filter|url\(|font-family|#[\da-f]{3}/, s);
    }
    // Which way it is shows by the knob's side and by the fill, so in any theme.
    const track = (s) => rule(`${s}::before`).background;
    const [off, on] = [track(".w-switch"), track('.w-switch[aria-pressed="true"]')];
    assert.match(off, /^linear-gradient\(var\(--text\), var\(--text\)\) 0\.13em center/);
    assert.match(on, /^linear-gradient\(var\(--ink\), var\(--ink\)\) calc\(100% - 0\.13em\) center.*, var\(--accent-fill\)$/);
    // (The world timers' is in .tabs, whose buttons have the accent's colour and a ground on
    // them: its rules must outrank those.)
    for (const s of [".tabs button.w-switch, .w-switch", '.tabs button.w-switch[aria-pressed="true"], .w-switch[aria-pressed="true"]']) assert.equal(rule(s).background, "none", s);
    // No taller than a line of the text beside it, at any size.
    assert.ok(parseFloat(rule(".w-switch::before").height) <= 1.2);
    assert.match(rule("button.link")["font-size"], /^max\(9px, /);
  },

  "the terminal rows' gauge is its six characters, with nothing round them"() {
    const terminal = rulesOf(read("rowstyles.css")).filter(([s]) => s.includes('[data-row-style="terminal"]'));
    assert.deepEqual(terminal.filter(([s]) => /\.meter::/.test(s)), []);
    const signs = terminal.filter(([s, b]) => /\.seg\b[^,]*::before/.test(s) && /content/.test(b)).map(([, b]) => /content: "(.)"/.exec(b)[1]);
    assert.deepEqual(signs, [".", "=", "#"]);
  },

  "what an empty widget says while arranging names its settings, not the old sign"() {
    for (const f of ["actionbar.js", "timerpins.js"]) {
      const texts = literalsOf(read(f)).map((l) => l.text);
      assert.deepEqual(texts.filter((t) => t.includes("⚙")), [], f);
      assert.ok(texts.some((t) => /open its settings/.test(t)), f);
    }
    // (The world timers' top line names its settings in its title.)
    const where = literalsOf(read("timers.js")).map((l) => l.text).filter((t) => t.includes("own settings"));
    assert.equal(where.length, 1);
    assert.doesNotMatch(where[0], /gear|⚙/);
  },
});
