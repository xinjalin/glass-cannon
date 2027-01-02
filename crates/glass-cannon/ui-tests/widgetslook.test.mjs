// The widgets' own sheet (ui/widgets.css) against the pages it dresses: node ui-tests/widgetslook.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (f) => readFileSync(new URL(`../ui/${f}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const sheet = read("widgets.css").replace(/\/\*[^]*?\*\//g, "").replace(/url\("[^"]*"\)/g, "url()");
const PAGES = ["hud", "index", "target", "stagger", "player", "vitals", "castbar", "cooldowns", "party-cooldowns", "party", "actionbar", "timers", "timerpins", "pets", "farm", "marketpins", "deathpopup", "attackdirection", "combattext", "statuseffects", "characternotice"].map((p) => `${p}.html`);
const htmls = PAGES.map((p) => [p, read(p)]);
const scripts = [...new Set(htmls.flatMap(([, h]) => [...h.matchAll(/<script src="([\w-]+\.js)"/g)].map((m) => m[1])))].map((f) => [f, read(f)]);
const all = [...htmls, ...scripts].map(([, t]) => t).join("\n");
const selectors = [...sheet.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith("@") && !/^(from|to|[\d.]+%)/.test(s));

test("every widget's page has the sheet, once", () => {
  for (const [p, h] of htmls) assert.equal(h.split('href="widgets.css"').length, 2, p);
});

test("each class and id it names is one a widget's page or script has", () => {
  const dead = new Set();
  for (const s of selectors) for (const [name] of s.replace(/"[^"]*"/g, "").matchAll(/[.#][a-zA-Z][\w-]*/g)) if (!name.startsWith(".i-") && !new RegExp(`(?<![\\w-])${name.slice(1)}(?![\\w-])`).test(all)) dead.add(name);
  assert.deepEqual([...dead], []);
});

test("each sign a script draws has its picture", () => {
  const drawn = new Set(selectors.flatMap((s) => [...s.matchAll(/\.w-i\.i-([\w-]+)/g)].map((m) => m[1])));
  // (hud.js has a sign of its own too, of the arrange menu's: its picture is arrange.css's.)
  const asked = scripts.filter(([f]) => f !== "hud.js").flatMap(([f, t]) => [...t.matchAll(/(?<![\w.])sign\("([\w-]+)"/g)].map((m) => [m[1], f]));
  assert.ok(asked.length > 10);
  for (const [name, f] of asked) assert.ok(drawn.has(name), `${name} (${f})`);
});

test("a rule never asks one element for what the page says on two", () => {
  // The theme, glass and font are on <html>, what a widget's own settings say is on <body>.
  const HTML = /^\[data-(theme|backdrop|font|own|row-style|highlight)/;
  const BODY = /\[data-(class-look|panel|layout)/;
  for (const s of selectors) for (const part of s.split(/[\s>+~,]+/)) assert.ok(!(HTML.test(part) && BODY.test(part)), s);
});

test("the class colours are darkened on a pale glass, the light theme's or the player's own, but not with the target's switched off", () => {
  // (By the text's where the browser can do no better; else in their own hue, so one picked by hand is still that one.)
  for (const by of ["color-mix\\(in srgb, var\\(--class, var\\(--text\\)\\) 25%", "oklch\\(from var\\(--class, var\\(--text\\)\\) min\\(l, 0\\.48\\) c h\\)"]) {
    const rule = sheet.match(new RegExp(`([^{}]*\\.tf-class,[^{}]*\\.tf-name) \\{ color: ${by}`))[1];
    assert.match(rule, /:is\(\[data-theme="seafoam-light"\], \[data-own~="turned"\]\) \[data-class-look\]:not\(\[data-class-look="off"\]\) \.tf-class/);
    assert.match(rule, /:is\(\[data-theme="seafoam-light"\], \[data-own~="turned"\]\) \[data-class-look="name"\] #panel\.has-class \.tf-name/);
  }
});

// A selector list's parts, and what's set by the rules one of whose parts passes.
const partsOf = (s) => s.split(/,(?![^()]*\))/).map((p) => p.trim());
const partsAndBodies = (css) => [...css.replace(/\/\*[^]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, s, b]) => [partsOf(s), b]);
const rules = partsAndBodies(sheet);
const said = (part) => rules.filter(([p]) => p.includes(part)).map(([, b]) => b).join(";");
// A line's share as it's made, without how strong the lines are chosen to be (1 for the usual).
const plain = (css) => css.replace(/calc\((\d+%) \* var\(--(?:line-by|ground-by|line-k|ground-k|hud-line|hud-ground)\)\)/g, "$1");

test("the meter's opened list is dressed by its own name: an action bar's skills have the class too", () => {
  assert.match(read("actionbar.js"), /`bar-line \$\{s\.kind\}/);
  const skill = rules.flatMap(([p]) => p).filter((p) => /\.skill(?![\w-])/.test(p));
  assert.ok(skill.length > 5);
  for (const p of skill) assert.match(p, /\.skills/, p);
  // And without weight where a row style says the same.
  assert.ok(skill.includes(":where(.skills) .skill"));
});

test("what a state says isn't lost under the sheet's own edges", () => {
  // On your own party frame, the boss's eye on you and a cleanse you need: panel.css.
  assert.ok(!said(".frame.self").includes("box-shadow"));
  assert.match(said(".frame.self:not(.targeted, .needs-cleanse)"), /box-shadow/);
  // A countdown keeps its red line as its end comes near.
  assert.match(said("#timers li.danger.near"), /inset 3px 0 0 var\(--bad\)/);
  // A pin's alert with less motion: there, round the whole tile.
  assert.match(sheet, /@media \(prefers-reduced-motion: reduce\) \{ \.pin\.alert \.pin-ring::after \{ content: ""; opacity: 1; animation: none; \} \}/);
});

test("the cards of the overlay's own three follow the tint, however light: no weaker than the ground of the others", () => {
  const cards = rules.filter(([p, b]) => p.some((x) => /data-widget=/.test(x)) && /--card:/.test(b)).flatMap(([p]) => p);
  assert.ok(cards.length >= 4);
  for (const p of cards) assert.match(p, /\[data-glass(="\w+")?\]$/, p);
});

test("the figures are the Numbers colour, the lines the Lines colour, the theme's or picked: neither the text's, nor waiting for a word that says it was picked", () => {
  const made = said(":root");
  assert.match(made, /--fig: var\(--accent-2\);/);
  assert.match(made, /--w: var\(--line-base\);/);
  // Every --w there is is the lines' colour (made light or dark enough to see), and every line, track
  // and ground is made of it. (Not of --t1 or --text: their colour and opacity are the words'.)
  for (const [, v] of sheet.matchAll(/--w: ([^;]+);/g)) assert.match(v, /^(var\(--line-base\)|oklch\(from var\(--line-base\) clamp\(var\(--w-lo\), l, var\(--w-hi\)\) c h\))$/);
  const LINES = ["edge", "rule", "edge-low", "edge-btn", "wash", "over", "chosen", "track"];
  for (const name of LINES) {
    const all = [...sheet.matchAll(new RegExp(`--${name}: ([^;]+);`, "g"))].map((m) => m[1]);
    assert.ok(all.length, name);
    // (Each times how strong the lines are chosen to be: the grounds by a measure of their own.)
    const by = ["wash", "over", "chosen", "track"].includes(name) ? "ground" : "line";
    for (const v of all) assert.match(v, new RegExp(`^color-mix\\(in srgb, var\\(--w\\) calc\\(\\d+% \\* var\\(--${by}-by\\)\\), (transparent|rgba\\(var\\(--card-rgb\\), 0\\.\\d\\))\\)$`), `--${name}: ${v}`);
  }
  // Seen, and quiet: a panel's edge and a rule are hairlines, not a box.
  const share = (name) => Number(plain(made).match(new RegExp(`--${name}: color-mix\\(in srgb, var\\(--w\\) (\\d+)%`))[1]);
  assert.ok(share("edge") >= 26 && share("edge") <= 40, `${share("edge")}`);
  assert.ok(share("rule") >= 20 && share("rule") < share("edge"), `${share("rule")}`);
  assert.ok(share("track") >= 20 && share("wash") < share("over") && share("over") < share("chosen"));
  // A picked colour is in the same variable as the theme's (theme.js), so no rule asks for those: but
  // where the colours are quiet, which leaves a theme's lines out and picked ones in.
  for (const f of ["widgets.css", "settings.css", "style.css", "panel.css", "hud.css", "rowstyles.css"]) {
    const css = read(f).replace(/\/\*[^]*?\*\//g, "");
    assert.doesNotMatch(css, /data-own~="?(fill|accent)|--(fig|w)-own/, f);
    for (const [, s] of css.matchAll(/([^{}]+)\{/g)) for (const p of partsOf(s)) if (p.includes('data-own~="lines"')) assert.match(p, /\[data-amount="quiet"\]/, `${f}: ${p}`);
  }
  // Nor does one theme have lines of its own here.
  assert.doesNotMatch(sheet, /data-theme="(?!seafoam-light")/);
});

test("the lines' strength: every line, track and ground by the two measures of theme.css, the grounds still seen when faint", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, "");
  const of = (css, at) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, s]) => s.trim() === at).map(([, , b]) => b).join(";");
  const measure = (at) => ["line-k", "ground-k"].map((v) => Number(of(theme, at).match(new RegExp(`--${v}: ([\\d.]+);`))[1]));
  assert.deepEqual(measure(":root"), [1, 1], "the usual is as each is made");
  const [faint, strong] = ["faint", "strong"].map((v) => measure(`[data-lines="${v}"]`));
  assert.ok(faint[0] >= 0.5 && faint[0] <= 0.6 && faint[1] > faint[0] && faint[1] <= 0.7, `${faint}`);
  assert.ok(strong[0] >= 1.4 && strong[0] <= 1.7 && strong[1] <= strong[0], `${strong}`);
  assert.ok(theme.indexOf("[data-lines=") > theme.lastIndexOf("--line-k: 1;"), "after :root's, whose weight they have");
  // Wider steps for dark lines on pale glass, and the others' again where a widget has no glass.
  const PALE = ':is([data-theme="seafoam-light"], [data-own~="turned"])';
  const [paleFaint, paleStrong] = ["faint", "strong"].map((v) => measure(`[data-lines="${v}"]${PALE}`));
  assert.ok(paleFaint[0] < faint[0] && paleFaint[1] < faint[1] && paleFaint[1] >= 0.5, `${paleFaint}`);
  assert.ok(paleStrong[0] > strong[0] && paleStrong[1] > strong[1] && paleStrong[0] <= 2, `${paleStrong}`);
  for (const [v, as] of [["faint", faint], ["strong", strong]]) {
    const at = `[data-lines="${v}"][data-backdrop="clear"], [data-lines="${v}"] .widget[data-glass="clear"]`;
    assert.deepEqual(measure(at), as, at);
    assert.ok(theme.indexOf(at) > theme.indexOf(`[data-lines="${v}"]${PALE}`), "after it, whose weight it has");
  }
  const made = said(":root");
  assert.match(made, /--line-by: var\(--line-k\);/);
  assert.match(made, /--ground-by: var\(--ground-k\);/);
  // (No share of a line is over the whole of its colour, however strong.)
  for (const [, share] of sheet.matchAll(/calc\((\d+)% \* var\(--line-by\)\)/g)) assert.ok(share * strong[0] <= 100, share);
  // theme.css's own two, which a few parts are still drawn with, go by it as well.
  for (const v of ["line", "line-faint"]) assert.match(of(theme, ":root"), new RegExp(`--${v}: color-mix\\(in srgb, var\\(--line-base\\) calc\\(\\d+% \\* var\\(--line-k\\)\\), transparent\\);`));
});

// Atreia's three themes; and whether a colour is another one made paler: no part of it less, one more.
const ATREIA = ['[data-theme="elyos"]', '[data-theme="asmodian"]', '[data-theme="daeva"]'];
const paler = (a, b) => { const [x, y] = [a, b].map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))); return x.every((v, i) => v >= y[i]) && a !== b; };

test("HP and MP bars have a colour of their own: each theme's danger colour said again, and one blue", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, "");
  const themes = [...theme.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, s, b]) => [s.trim(), b]);
  let said = 0;
  for (const [s, b] of themes) {
    const [bad, hp] = ["bad", "hp"].map((v) => (b.match(new RegExp(`--${v}: ([^;]+);`)) || [])[1]);
    if (bad) said += 1;
    // (Atreia's three: the words' red is a paler one of the bar's, to read over a bright game.)
    if (ATREIA.includes(s)) { assert.ok(paler(bad, hp), s); continue; }
    assert.equal(hp, bad, `${s}: --hp beside --bad, and the same`);
  }
  assert.equal(said, 6, "for all, Night, Seafoam light and Atreia's three");
  assert.deepEqual(themes.filter(([, b]) => /--mp:/.test(b)).map(([s, b]) => [s, b.match(/--mp: ([^;]+);/)[1]]), [[":root", "#5b8def"], ['[data-theme="seafoam-light"]', "#3f6fd6"]]);
  // Said there alone: a second one here would win over a picked one.
  assert.doesNotMatch(sheet, /--(hp|mp):/);
});

test("a star, a guide and a cube have the theme's gold and red, whatever's picked for a warning and danger", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, "");
  for (const css of [theme, sheet]) for (const [, s, b] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // (Under the player's own on the light theme's clear glass: the theme's is what's in its place.)
    const of = (v) => (b.match(new RegExp(`--${v}: (?:var\\(--${v}-own, (#[0-9a-f]{6})\\)|([^;]+));`)) || []).slice(1).find(Boolean);
    // (Atreia's three: the cube's red is the HP bar's, and the star a gold of its own by the amber.)
    if (ATREIA.includes(s.trim())) { assert.deepEqual([of("cube-red"), /^#ff[c-d]/.test(of("star"))], [b.match(/--hp: ([^;]+);/)[1], true], s.trim()); continue; }
    assert.deepEqual([of("star"), of("cube-red")], [of("warn"), of("bad")], s.trim());
  }
  assert.equal([...theme.matchAll(/--star: /g)].length, 6, "for all, Night, Seafoam light and Atreia's three");
  for (const [f, r] of [["widgets.css", ".star.on { color: var(--star); }"], ["panel.css", ".star.on { color: var(--star); }"], ["style.css", ".leader-mark { flex: none; color: var(--star); }"], ["hud.css", "--cube: var(--star);"], ["hud.css", ".cube.red { --cube: var(--cube-red); }"]]) assert.ok(read(f).includes(r), `${f}: ${r}`);
  assert.match(said(".fr-name .w-i"), /color: var\(--star\)/);
  for (const [, s, b] of read("hud.css").matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/\.(guide|own-line|cube)\b/.test(s)) assert.doesNotMatch(b, /var\(--(warn|bad)\)/, s.trim());
});

test("quiet: the figures, lines and heads are the words' colour, but not one picked by hand; bold: names, a line on top and thicker bars; and nothing of either for the usual", () => {
  const [Q, B] = ['[data-amount="quiet"]', '[data-amount="bold"]'];
  // On a page's root, and again on each widget of the overlay's own page, whose words can be its own.
  const both = (p, what) => { for (const at of [p, `${p} .widget[data-glass]`]) assert.ok(said(at).split(";").some((x) => x.trim() === what), `${at}: ${what}`); };
  both(Q, "--head: var(--t3)");
  both(Q, "--named: var(--t1)");
  both(`${Q}:not([data-own~="numbers"])`, "--accent-2: var(--t1)");
  both(`${Q}:not([data-own~="lines"])`, "--line-base: var(--t1)");
  both(`${Q}:not([data-own~="lines"])`, "--line-base: rgb(from var(--t1) r g b / 1)");
  assert.match(said(".boss"), /background: var\(--acc\)/);
  assert.match(said(`${Q} .boss`), /background: none; box-shadow: inset 0 0 0 1px [^;]+; color: var\(--t1\)/);
  // The tag's edge is as strong as the lines are chosen to be, but not fainter for being quiet.
  assert.match(said(`${Q} .boss`), /color-mix\(in srgb, var\(--w\) calc\(45% \* var\(--line-k\)\), transparent\)/);
  both(B, "--title: var(--mark)");
  // Among dark words the plain accent is the weaker one: a deeper one for a name.
  assert.match(said(`${B}:is([data-theme="seafoam-light"], [data-own~="turned"])`), /--title: color-mix\(in srgb, var\(--mark\) \d+%, var\(--pole\)\);/);
  // The line along the top is whole on every card that has one: before the card's edge, and after its state's.
  const effects = partsAndBodies(read("statuseffects.css")).filter(([p]) => p.includes(`${B} .se-row.large`)).map(([, b]) => b).join(";");
  for (const [at, b] of [[".pin", said(`${B} .pin`)], [".dp-card", said(`${B} .dp-card`)], ["#warning", said(`${B} #warning`)], [".cube", said(`${B} .cube`)], [".se-row.large", effects]]) {
    const shadow = b.match(/box-shadow: ([^;]+);/)[1];
    const [top, edge] = [/var\((--top|--card-top)\)/, /var\((--edge|--card-edge)\)/].map((r) => shadow.search(r));
    assert.ok(top > 0 && edge > top, `${at}: ${shadow}`);
    if (at !== ".pin") assert.match(shadow, /^inset [34]px 0 0 var\(--(bad|warn-c|cube|tone)\)/, at);
  }
  both(B, "--top: var(--mark)");
  both(B, "--thicker: calc(2 * var(--u))");
  // The usual: heads and accented names the accent, a widget's own name a word, bars as they're made.
  const made = said(":root");
  for (const what of ["--head: var(--mark)", "--named: var(--mark)", "--title: var(--t0)", "--thicker: 0px"]) assert.ok(made.includes(`${what};`), what);
  assert.doesNotMatch(sheet, /data-amount="themed"|data-lines=/);
  // Quiet's figures are said after the light theme's three on clear glass have theirs: they've its weight.
  assert.ok(sheet.indexOf(`${Q}:not([data-own~="numbers"]) .widget[data-glass]`) > sheet.indexOf('[data-own~="numbers"]) .widget[data-glass="clear"] { --accent-2'));
});

test("on clear glass, and on a glass as pale as the words, the tracks and grounds are a card's with the lines' colour in them", () => {
  for (const p of ['html.widget[data-backdrop="clear"]', '.widget[data-glass="clear"]', '[data-own~="close"]', '[data-own~="close"] .widget[data-glass]'])
    for (const name of ["track", "wash", "over", "chosen"]) assert.match(plain(said(p)), new RegExp(`--${name}: color-mix\\(in srgb, var\\(--w\\) \\d+%, rgba\\(var\\(--card-rgb\\)`), `${p} --${name}`);
  // Every card, halo and sign's edge goes by those two, which theme.js darkens on such a glass; the
  // glass's own colour is asked for nowhere else.
  const made = said(":root");
  assert.match(made, /--card-rgb: var\(--card-own, var\(--tint-rgb\)\);/);
  assert.match(made, /--halo-rgb: var\(--halo-own, var\(--tint-rgb\)\);/);
  assert.match(made, /--card: rgba\(var\(--card-rgb\), max\(var\(--alpha\), 0\.62\)\);/);
  assert.match(made, /--halo: 0 0 2px rgb\(var\(--halo-rgb\)\)/);
  assert.equal([...sheet.matchAll(/var\(--tint-rgb\)/g)].length, 2);
  assert.match(sheet, /:is\(\[data-own~="close"\], [^{}]*\) \.w-i \{ filter: drop-shadow\(0 0 1px rgb\(var\(--halo-rgb\)\)\)/);
});

test("the light theme's three on clear glass have its dark side's figures too, but not over a picked colour", () => {
  const seafoam = read("theme.css").match(/\[data-theme="seafoam"\] \{[^}]*--accent-2: (#[0-9a-f]{6})/)[1];
  assert.equal(said(`[data-theme="seafoam-light"]:not([data-own~="dark"], [data-own~="ground"], [data-own~="numbers"]) .widget[data-glass="clear"]`).trim(), `--accent-2: ${seafoam};`);
});

test("the boss tag is filled, its words in the fill's ink; and the Settings preview draws it and its lines by the same sums", () => {
  assert.match(said(".boss"), /background: var\(--acc\); color: var\(--ink\);/);
  assert.match(said(".boss"), /text-shadow: none/);
  assert.doesNotMatch(said(".boss"), /box-shadow/);
  const preview = plain(read("settings.css"));
  // (Its usual look: the quiet and the bold one are rules of their own, by data-amount.)
  const of = (cls) => [...preview.matchAll(new RegExp(`([^{}]*)\\.${cls} \\{([^}]*)\\}`, "g"))].filter(([, s]) => !s.includes("data-amount")).map((m) => m[2]).join(";");
  assert.match(of("st-hud-boss"), /background: var\(--accent-fill\); color: var\(--ink\);/);
  assert.doesNotMatch(of("st-hud-boss"), /box-shadow/);
  const made = plain(said(":root"));
  for (const name of ["edge", "track"]) assert.ok(of("st-hud").includes(`color-mix(in srgb, var(--hud-w) ${made.match(new RegExp(`--${name}: color-mix\\(in srgb, var\\(--w\\) (\\d+)%`))[1]}%, transparent)`), name);
  // (On clear glass, and on one as pale as the words, the track is a card's.)
  const card = plain(sheet).match(/--track: color-mix\(in srgb, var\(--w\) (\d+%), rgba\(var\(--card-rgb\), ([\d.]+)\)\)/);
  assert.ok(preview.includes(`--hud-track: color-mix(in srgb, var(--hud-w) ${card[1]}, rgba(var(--hud-card), ${card[2]}))`));
  const [lo, hi] = [sheet.match(/:root \{ --w-lo: ([\d.]+);/)[1], sheet.match(/\[data-own~="turned"\]\) \{ --w-lo: 0; --w-hi: ([\d.]+);/)[1]];
  assert.ok(preview.includes(`max(l, ${lo})`) && preview.includes(`min(l, ${hi})`));
});

test("the Settings preview draws the meter's mode buttons and its cast's bar by the same sums, and a narrow one says only auto", () => {
  const preview = read("settings.css");
  const of = (cls) => [...preview.matchAll(new RegExp(`\\.${cls} \\{([^}]*)\\}`, "g"))].map((m) => m[1]).join(";");
  const same = { "--acc": "var(--accent-fill)", "--mark": "var(--accent)", "--card": said(":root").match(/--card: (rgba\([^;]+\));/)[1].replace("--card-rgb", "--hud-card") };
  for (const what of ["background", "box-shadow"]) {
    const sum = said("#float :is(.scope-switch, .view-switch)").match(new RegExp(`[; ]${what}: ([^;]+);`))[1].replace(/var\((--acc|--mark|--card)\)/g, (_, v) => same[v]);
    assert.ok(of("st-hud-mode").includes(`${what}: ${sum};`), `${what}: ${sum}`);
  }
  assert.match(of("st-hud-track"), /linear-gradient\(var\(--accent\) 0 0\)[^;]*, var\(--hud-track\);/);
  const narrow = sheet.match(/@container meter \((max-width: [\d.]+em)\) \{[^@]*?#scope-now \{ display: none; \}/)[1];
  assert.match(preview.split(`@container hud (${narrow}) {`)[1], /^[^@]*?\.st-hud-now \{ display: none; \}/);
});

test("a colour or an edge of the player's own reaches what had it", () => {
  for (const p of [".stats", "#boss-hp-text", "#boss-stagger", "#info-odyle .charged", "#info-ping"]) assert.match(said(p), /(^|[; ])color: var\(--fig\)/, p);
  assert.match(said('[data-own~="edge"] :is(.fr-name, .fr-value, .fr-incoming)'), /text-shadow: var\(--shadow\)/);
});

test("the meter: each colour of the player's own on what it's for, round the rows and in them", () => {
  const has = (p, what) => assert.ok(said(p).split(";").some((x) => x.trim() === what), `${p}: ${what}`);
  // Accent: the two thin bars (never the rows' bar colour, nor a fill that may be too dark), the small heads.
  for (const p of ["#bc-fill", "#dm-fill"]) assert.equal(said(p).trim(), "background: var(--mark);", p);
  // (The heads by --head, the accent but with Quiet: then the words' colour.)
  has("#notice .w-i", "color: var(--mark)");
  for (const p of [":where(.skills) .skill.head", ".party-head-name"]) has(p, "color: var(--head)");
  // Numbers: a notice as well; an alert's words are words.
  has("#notice", "color: var(--fig)");
  has("#notice.alert", "color: var(--t1)");
  // Lines: the opened list's edge at a button's strength, one line there in every row style.
  assert.match(said(".skills"), /box-shadow: inset 2px 0 0 var\(--edge-btn\);/);
  const rowstyles = read("rowstyles.css").replace(/\/\*[^]*?\*\//g, "");
  const lined = new Set([...rowstyles.matchAll(/\[data-row-style="(\w+)"\][^{}]*\.skills \{[^}]*border-left:/g)].map((m) => m[1]));
  assert.deepEqual([...lined].sort(), ["ledger", "terminal", "tower"]);
  has(':is([data-row-style="tower"], [data-row-style="ledger"], [data-row-style="terminal"]) .skills', "box-shadow: none");
  // The rows' own lines are as light or dark as shows on the glass.
  assert.match(plain(said("#rows")), /--line: color-mix\(in srgb, var\(--w\) 50%, transparent\); --line-faint: color-mix\(in srgb, var\(--w\) 20%, transparent\);/);
  has(".seg", "background: var(--track)");
  // Bars and fills: the lit blocks in the row's colour, held to what shows on dark glass and on pale.
  const style = read("style.css").replace(/\/\*[^]*?\*\//g, "");
  assert.match(style, /\.seg\.on \{ background: var\(--lit\); \}/);
  assert.match(style, /\.row \{ --lit: oklch\(from var\(--row\) clamp\(var\(--lit-lo\), l, var\(--lit-hi\)\) c h\); \}/);
  // (Pale words on no glass have a dark ground, whatever glass colour is picked: light blocks there.)
  assert.ok(style.includes('#rows { --lit-lo: 0.55; --lit-hi: 1; }'));
  assert.ok(style.includes(':is([data-theme="seafoam-light"], [data-own~="close"]:not([data-backdrop="clear"]), [data-own~="turned"]) #rows { --lit-lo: 0; --lit-hi: 0.62; }'));
  // The boss's cast in the colours the target frame has it in: its name the accent, its time the
  // numbers; quiet while it's only next, but for the last seconds before it.
  has("#bc-name", "color: var(--named)");
  has("#bc-time", "color: var(--fig)");
  has("#boss-cast.next:not(.soon) #bc-time", "color: var(--t2)");
  // Pale words on pale glass: the rows' fainter ones at nearly full strength.
  has('[data-own~="close"] #rows', "--faint: var(--t2)");
});

test("the meter: a state's colour is one of the three wherever it's drawn, and the boss's HP has the HP bars' own", () => {
  const css = `${read("style.css")}\n${read("rowstyles.css")}`.replace(/\/\*[^]*?\*\//g, "");
  const has = (p, what) => assert.ok(`${partsAndBodies(css).filter(([s]) => s.includes(p)).map(([, b]) => b).join(";")};${said(p)}`.split(";").some((x) => x.trim() === what), `${p}: ${what}`);
  has("#boss-hp-fill", "background: var(--hp)");
  const STATES = {
    ok: ["#info-ping.good", "#best.beating", "#dm-pace.ahead", "#dummy-bar.done #dm-time", ".end-tag.kill", ".ready-mark.ready", "#notice.soul .w-i"],
    warn: ["#info-ping.high", "#enrage", "#boss-stagger.broken", "#boss-cast.landing #bc-name", "#dummy-bar.cancelled #dm-time", "#notice.alert .w-i", "#status"],
    bad: ["#info-ping.bad", "#enrage.soon", "#enrage.late", "#enrage.enraged", "#boss-cast.soon #bc-time", "#dm-pace.behind", "#pvp-kd", ".end-tag.wipe", ".name[data-deaths]::after", "#status.error"],
  };
  for (const [v, parts] of Object.entries(STATES)) for (const p of parts) has(p, `color: var(--${v})`);
  has("#boss-cast.landing #bc-fill", "background: var(--warn)");
  for (const [end, v] of [["kill", "ok"], ["wipe", "bad"]]) has(`.end-tag.${end}`, `background: color-mix(in srgb, var(--${v}) 17%, transparent)`);
  // None written out: no theme's own green, amber or red in the meter's two sheets or its script.
  const own = new Set([...read("theme.css").matchAll(/--(?:ok|warn|bad): (#[0-9a-f]{6})/g)].map((m) => m[1]));
  assert.ok(own.size >= 6);
  for (const f of ["style.css", "rowstyles.css", "rowstyles.js", "app.js", "enrage.js", "index.html"]) for (const c of own) assert.ok(!read(f).toLowerCase().includes(c), `${f}: ${c}`);
});

test("the meter, quiet and bold: the boss's name, its cast's bar, the mode buttons; and the Settings preview's by the same sums", () => {
  const has = (p, what) => assert.ok(said(p).split(";").some((x) => x.trim() === what), `${p}: ${what}`);
  has(".target-name", "color: var(--title)");
  has('[data-amount="bold"] #boss-name', "color: var(--title)");
  // The cast's bar alone: the boss's HP and a dummy's run stay as they are.
  has("#boss-cast .cast-track", "height: calc(5 * var(--u) + var(--thicker))");
  assert.doesNotMatch(said(".hp-track"), /--thicker/);
  // Quiet's figures are the text's colour on a filled row too.
  const softened = [...read("style.css").replace(/\/\*[^]*?\*\//g, "").matchAll(/([^{}]+)\{ --accent-2: color-mix/g)].flatMap(([, s]) => partsOf(s));
  assert.equal(softened.length, 8);
  for (const s of softened) assert.match(s, /:not\(\[data-own~="numbers"\], \[data-amount="quiet"\]\)/);
  const at = (amount, p = "") => said(`[data-amount="${amount}"] #float :is(.scope-switch, .view-switch)${p}`);
  assert.match(at("quiet"), /background: linear-gradient\(var\(--chosen\) 0 0\), var\(--card\); box-shadow: inset 0 -2px 0 var\(--mark\);/);
  assert.match(at("bold"), /background: var\(--acc\); box-shadow: none; color: var\(--ink\); text-shadow: none;/);
  // (Under the pointer too: the usual one's words are made for its darker ground.)
  assert.match(at("bold", ":hover"), /background: [^;]*var\(--acc\)[^;]*; color: var\(--ink\);/);
  assert.match(at("quiet", ":hover"), /var\(--chosen\)[^;]*var\(--over\)/);
  has('[data-amount="bold"] #scope-now', "color: inherit");
  const preview = read("settings.css");
  const shown = (amount, cls) => preview.match(new RegExp(`\\.st-preview\\[data-amount="${amount}"\\] \\.${cls} \\{([^}]*)\\}`))[1];
  const same = { "--acc": "var(--accent-fill)", "--mark": "var(--accent)", "--chosen": "var(--hud-chosen)", "--card": said(":root").match(/--card: (rgba\([^;]+\));/)[1].replace("--card-rgb", "--hud-card") };
  for (const amount of ["quiet", "bold"]) for (const [, name, sum] of at(amount).matchAll(/([\w-]+): ([^;]+);/g)) {
    const its = `${name}: ${sum.replace(/var\((--acc|--mark|--chosen|--card)\)/g, (_, v) => same[v])};`;
    assert.ok(shown(amount, "st-hud-mode").includes(its), `${amount}: ${its}`);
  }
  assert.match(shown("bold", "st-hud-now"), /color: inherit/);
});

test("the Settings preview's blocks are the meter's: held to the same lightness, on the same track, in every look", () => {
  const style = read("style.css").replace(/\/\*[^]*?\*\//g, ""), preview = read("settings.css");
  const P = "html.in-shell:not(.framed) ";
  const [, lo, hi] = style.match(/\n#rows \{ --lit-lo: ([\d.]+); --lit-hi: ([\d.]+); \}/);
  const [, pale, lo2, hi2] = style.match(/\n(:is\([^{}]*\)) #rows \{ --lit-lo: ([\d.]+); --lit-hi: ([\d.]+); \}/);
  assert.ok(preview.includes(`${P}.st-hud-row { --lit: oklch(from var(--row) clamp(${lo}, l, ${hi}) c h); }`));
  assert.ok(preview.includes(`${P}.st-preview${pale} .st-hud-row { --lit: oklch(from var(--row) clamp(${lo2}, l, ${hi2}) c h); }`));
  assert.match(preview, /\.st-hud-row \{[^}]*--lit: var\(--row\); --on: var\(--lit\); --unlit: var\(--hud-track\);/);
  // The Asmodians' paler violet for them on dark glass, by the same rule.
  const [, dark] = style.match(/\[data-theme="asmodian"\]\[data-bars="theme"\]:not\(\[data-row-style="tiles"\], (.*?)\) #rows \.row \{ --lit: oklch\(from var\(--fill-lit\) max\(l, var\(--lit-lo\)\) c h\); \}/);
  assert.ok(preview.includes(`${P}.st-preview[data-theme="asmodian"][data-bars="theme"]:not(${dark}) .st-hud-row { --lit: oklch(from var(--fill-lit) max(l, ${lo}) c h); }`));
  // A see-through highlighted row's as well, and the mark of yours with none highlighted.
  assert.match(style, /\.thin-fill\[data-highlight="all"\] \.row \.seg\.on \{ background: var\(--lit\); \}/);
  assert.match(preview, /\.thin-fill\[data-highlight="all"\] \.st-hud-row\) \{ --on: var\(--lit\);/);
  assert.match(preview, /\[data-highlight="off"\] \.self > \.st-hud-rank \{ color: var\(--lit\); \}/);
  // And its cast.
  assert.match(preview, /\.st-hud-cast-name \{ color: var\(--accent\);/);
  assert.match(preview, /\.st-hud-time \{ color: var\(--accent-2\);/);
});

test("the text's colour and how opaque it is are no bar's and no ground's", () => {
  const rowstyles = read("rowstyles.css").replace(/\/\*[^]*?\*\//g, "");
  assert.match(rowstyles, /\n#rows \{ --veil: #[0-9a-f]{6}; \}/);
  // A faint ground is the text's in no row style, nor is a stone or a wave.
  for (const [, s, b] of (rowstyles + read("style.css").replace(/\/\*[^]*?\*\//g, "")).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    assert.doesNotMatch(b, /var\(--text\) \d+%, transparent/, s);
    for (const [, name, v] of b.matchAll(/(background(?:-color)?|--(?:gem[\w-]*|rim|socket|pulse-col|plate|lg-plate|tw-ground|rv|rv-fill)): ([^;]*)/g)) assert.doesNotMatch(v, /var\(--(text|muted|faint)\)/, `${s}${name}`);
  }
  // The stagger bar's fill at rest and locked.
  for (const [, state, b] of read("panel.css").matchAll(/\.stagger-bar\.(idle|locked) \.sg-fill \{([^}]*)\}/g)) assert.match(b, /rgba\(var\(--sg-rest\)/, state);
});

test("in the Bars rows a bar stands off the rest of its row in every theme", () => {
  const style = read("style.css").replace(/\/\*[^]*?\*\//g, "");
  // Lightened where it's too dark for dark glass (Teal), and the rest fainter than any bar.
  assert.match(style, /--bar-fill: oklch\(from var\(--row\) max\(var\(--lit-lo\), l\) c h\);/);
  assert.match(style, /var\(--bar-fill\) var\(--fill\), transparent\) var\(--pct, 0%\), var\(--bar-rest\) var\(--pct, 0%\)\)/);
  assert.match(style, /--bar-rest: var\(--wash\);/);
  // Figures as pale as the fill under them are most of the way to the text's colour, but one picked.
  for (const theme of ["tier1", "seafoam", "elyos", "asmodian", "daeva"]) for (const [, s] of (style + read("theme.css").replace(/\/\*[^]*?\*\//g, "").replace(/\[data-theme="[^{}]*data-backdrop="(clear|frosted)"\] \{[^}]*\}/g, "")).matchAll(new RegExp(`([^{}]*data-theme="${theme}"[^{}]*)\\{ --accent-2:`, "g"))) assert.match(s, /:not\(\[data-own~="numbers"\][,)]/);
  assert.match(style, /\[data-theme="seafoam"\]\[data-highlight="self"\]:is\([^{}]*\) #rows \.row\.self,/);
  // The Elyos' pearl and the Daevas' are a deeper one wherever pale words lie on them: in those rows, on a cast's
  // bar and on a boss's timers, the same one; but not on a bar colour that was picked, nor under dark words.
  // (By :root, so with more weight than whatever the meter's own sheet says of a row's colour.)
  const deeper = [...read("theme.css").replace(/\/\*[^]*?\*\//g, "").matchAll(/([^{}]+)\{ --(row|acc-bar): var\(--fill-deep\); \}/g)].flatMap(([, s, v]) => partsOf(s).map((p) => [p, v]));
  assert.deepEqual(deeper.map(([, v]) => v), ["acc-bar", "acc-bar", "row", "row"]);
  for (const [s] of deeper) assert.match(s, /^:root:is\(\[data-theme="elyos"\], \[data-theme="daeva"\]\).*:not\(\[data-own~="turned"\]\)/, s);
  for (const [s] of deeper) if (!s.includes(".castbar")) assert.ok(s.includes('[data-bars="theme"]'), s);
});

test("the deeper fill of the Elyos and the Daevas is never pink where a grey or a silver was picked", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, "");
  const part = (v) => `calc(${v} * var(--deep-by) * clamp(0, (hypot(a, b) * var(--deep-by) - 0.021) * 9999, 1))`;
  assert.ok(theme.includes(`{ --fill-deep: oklab(from var(--accent-fill) clamp(var(--deep-lo), l, var(--deep-hi)) ${part("a")} ${part("b")}); }`));
  // The same sums here: a colour's lightness and its a and b, and how much of a and b is left.
  const lab = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const [l, m, s] = [[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]].map(([x, y, z]) => Math.cbrt(x * r + y * g + z * b));
    return [1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  for (const f of ["elyos", "daeva"]) {
    const [, lo, hi, by] = theme.match(new RegExp(`\\n\\[data-theme="${f}"\\] \\{[^}]*--deep-lo: ([\\d.]+); --deep-hi: ([\\d.]+); --deep-by: ([\\d.]+);`)).map(Number);
    assert.ok(lo < hi && hi <= 0.62 && by >= 1);
    const left = (hex) => { const [a, b] = lab(hex), c = Math.hypot(a, b) * by; return c * Math.min(1, Math.max(0, (c - 0.021) * 9999)); };
    // (Under 0.02 the browser says a colour has no hue, and the sheets that work one out of this by its hue draw it red:
    // so there's none left in it, or enough.)
    for (const grey of ["#c0c0c0", "#c8ccd0", "#808890", "#ffffff", "#b8bcc8", "#d0d4e0", "#cbd5e1", "#94a3b8"]) assert.ok(left(grey) === 0 || left(grey) > 0.0205, `${f}, ${grey}: ${left(grey)}`);
    for (const none of ["#c0c0c0", "#ffffff"]) assert.equal(left(none), 0);
    const own = theme.match(new RegExp(`\\n\\[data-theme="${f}"\\] \\{[^}]*--accent-fill: ([^;]+);`))[1];
    assert.ok(left(own) > 0.04, `${f}: its own keeps its colour`);
  }
});

test("with no glass, what's lit of the Elyos' and the Daevas' bars lies in a dark slot with the rest, so the bright part is the full one", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, "");
  const partsOf = (s) => { const out = [""]; let deep = 0; for (const c of s) { if (c === "(") deep++; if (c === ")") deep--; if (c === "," && !deep) out.push(""); else out[out.length - 1] += c; } return out.map((x) => x.trim()); };
  const CLEAR = ':root:is([data-theme="elyos"], [data-theme="daeva"])[data-backdrop="clear"]';
  assert.ok(theme.includes(`${CLEAR} { --slot: rgba(var(--card-rgb), 0.72); }`));
  const slots = [...theme.matchAll(/([^{}]+)\{([^{}]*var\(--slot\)[^{}]*)\}/g)].map(([, s, b]) => [partsOf(s), b.trim()]);
  assert.equal(slots.length, 3);
  for (const [s] of slots) for (const one of s) assert.ok(one.startsWith(CLEAR), one);
  // The blocks, stones, waves and rungs, but not on a row that's filled, which is their ground: yours when it's
  // highlighted, or all of them.
  const [gauges, hairline] = slots.filter(([, b]) => b.includes("background: var(--slot);")).map(([s]) => s.map((one) => one.slice(CLEAR.length)));
  const three = ':is([data-row-style="blocks"], [data-row-style="stigma"], [data-row-style="pulse"])';
  assert.deepEqual(gauges, ['[data-row-style="ladder"] #rows .meter', `${three}:is([data-highlight="off"], .thin-fill) #rows .meter`, `${three}[data-highlight="self"] #rows .row:not(.self) .meter`]);
  // And Hairline's thin line, with the weight to stay so under the pointer, where rowstyles.css has a see-through one.
  assert.deepEqual(hairline, ['[data-row-style="hairline"] #rows .row .meter']);
  assert.match(read("rowstyles.css"), /\[data-row-style="hairline"\]\[data-highlight\] #rows \.row:hover \.meter \{ background: var\(--line\); \}/);
  // So every style that draws a bar on the glass is one of them: those left have none there, or a ground of their own.
  const drawn = new Set([...theme.matchAll(/([^{}]+)\{[^{}]*(?:var\(--slot\)|background-color: rgba\(var\(--card-rgb\), 0\.5\))/g)].flatMap(([, s]) => [...s.matchAll(/data-row-style="(\w+)"/g)].map((m) => m[1])));
  assert.deepEqual([...drawn].sort(), ["blocks", "fill", "hairline", "ladder", "pulse", "rival", "stigma"]);
  // (A ring takes no room: nothing in a row has another size for it.)
  for (const [, b] of slots) for (const [, name] of b.matchAll(/([\w-]+):/g)) assert.ok(["border-radius", "background", "box-shadow"].includes(name), name);
  // In Bars and Rival the row is the bar: all of it on one ground.
  assert.ok(partsOf(theme.match(/([^{}]+)\{ background-color: rgba\(var\(--card-rgb\), 0\.5\); \}/)[1]).every((s) => s.startsWith(CLEAR) && /\[data-row-style="(fill|rival)"\] #rows \.line/.test(s)));
});

// A colour's lightness by the usual sum, a colour written out, one laid over another, and two against each other.
const lum = (c) => c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), over = (a, b, k) => a.map((v, i) => v * k + b[i] * (1 - k));
const against = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const BRIGHT = [205, 210, 208];

test("the Daevas' numbers are paler on frosted and on clear glass, where the usual blue is the weakest of the words over a bright game", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, "");
  const block = theme.match(/\n\[data-theme="daeva"\] \{([^}]*--accent:[^}]*)\}/)[1], usual = block.match(/--accent-2: ([^;]+);/)[1];
  const on = (glass) => (theme.match(new RegExp(`\\n\\[data-theme="daeva"\\]\\[data-backdrop="${glass}"\\] \\{ --accent-2: (#[0-9a-f]{6}); \\}`)) || [])[1];
  const [frosted, clear] = ["frosted", "clear"].map(on);
  assert.ok(frosted && paler(frosted, usual), `${frosted}`);
  assert.ok(clear && paler(clear, frosted), `${clear}`);
  // (Told by the ground each stands on: the frosted glass over a bright scene; and on clear glass the grey its shadow makes there.)
  const tint = block.match(/--tint-rgb: ([^;]+);/)[1].split(",").map(Number), alpha = Number(theme.match(/--alpha: ([\d.]+);/)[1]);
  const glass = over(tint, BRIGHT, alpha * 0.55), shade = over([0, 0, 0], BRIGHT, 0.45);
  for (const [c, ground, least] of [[frosted, glass, 1.05], [clear, shade, 1.1]]) assert.ok(against(hex(c), ground) >= least * against(hex(usual), ground), c);
  // Still blue: no word's white, nor a numbers colour of the player's own (theme.js sets that on the page itself).
  for (const c of [frosted, clear]) assert.ok(hex(c)[2] - hex(c)[0] >= 40, c);
});

test("the Daevas' Ledger strip is of the fill by a and b, so a picked silver isn't pink; and Tower's wash of the pearl is thin", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, "");
  const strips = [...theme.matchAll(/([^{}]+)\{ --lg-spine: ([^{}]+); \}/g)];
  assert.equal(strips.length, 1);
  assert.equal(strips[0][2], "oklab(from var(--fill-lit) clamp(0.62, l, 1) a b)");
  // The strip and your mark, on the glass; not on a pale one.
  const parts = strips[0][1].trim().split(/,\s*\n/).map((s) => s.trim());
  assert.deepEqual(parts.map((s) => s.match(/#rows (.*)$/)[1]), [".row::before", ":is(.rank, .class-icon.blank)"]);
  for (const s of parts) assert.ok(s.startsWith('[data-theme="daeva"][data-bars="theme"][data-row-style="ledger"]:not([data-own~="close"]:not([data-backdrop="clear"]), [data-own~="turned"]) '), s);
  // No rule of the Daevas' own works a colour out by its hue.
  for (const [, s, b] of theme.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (s.includes('data-theme="daeva"')) assert.doesNotMatch(b, /oklch\(from/, s.trim());
  const full = (css, at) => Number(css.match(at)[1]);
  const own = full(theme, /\n\[data-theme="daeva"\]\[data-bars="theme"\]\[data-row-style="tower"\]:not\(\[data-own~="turned"\]\) #rows \.row \{ --tw-full: (\d+)%; \}/);
  assert.ok(own < full(read("rowstyles.css"), /--tw-full: (\d+)%;/), `${own}%`);
});

test("in the Daevas' Bars a fill's end is told over a bright game, where the deeper blue is as light as the glass", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, ""), style = read("style.css");
  const [, at, share, stops] = theme.match(/\n([^{}\n]+) \{\s*--bar-end: color-mix\(in srgb, var\(--fill-lit\) (\d+)%, transparent\);\s*--bar-rest: ([^;]+);\s*\}/);
  assert.equal(at, '[data-theme="daeva"][data-bars="theme"][data-row-style="fill"]:not([data-own~="close"]:not([data-backdrop="clear"]), [data-own~="turned"]) #rows .row');
  // The first stops of what's left of the row, as wide as the gap between two; none at nothing. style.css has the last one's place.
  assert.equal(stops, "var(--bar-end) var(--pct, 0%), var(--bar-end) calc(var(--pct, 0%) + min(var(--row-gap, 2px), var(--pct, 0%))), var(--wash)");
  assert.match(style, /background: linear-gradient\(to right, color-mix\([^;]*, transparent\) var\(--pct, 0%\), var\(--bar-rest\) var\(--pct, 0%\)\);/);
  const block = theme.match(/\n\[data-theme="daeva"\] \{([^}]*--accent:[^}]*)\}/)[1], of = (v) => block.match(new RegExp(`--${v}: ([^;]+);`))[1];
  const alpha = Number(theme.match(/--alpha: ([\d.]+);/)[1]), glass = over(of("tint-rgb").split(",").map(Number), BRIGHT, alpha);
  const end = over(hex(of("fill-lit")), glass, share / 100), rest = over(hex(of("line-base")), glass, 0.08);
  assert.ok(against(end, rest) >= 1.5, against(end, rest).toFixed(2));
  // (Quiet all the same: figures and names pass over it.)
  assert.ok(against(hex(of("text")), end) >= 3, against(hex(of("text")), end).toFixed(2));
});

test("the Daevas' HP is told from a bar's empty part over a bright game, on every glass", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, "");
  const lum = (c) => c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), over = (a, b, k) => a.map((v, i) => v * k + b[i] * (1 - k));
  const block = theme.match(/\n\[data-theme="daeva"\] \{([^}]*--accent:[^}]*)\}/)[1], of = (v) => block.match(new RegExp(`--${v}: ([^;]+);`))[1];
  const [, share, k] = theme.match(/--track: color-mix\(in srgb, var\(--w\) calc\((\d+)% \* var\(--ground-by\)\), rgba\(var\(--card-rgb\), var\(--empty, ([\d.]+)\)\)\);/);
  const [frosted, clear] = [...theme.matchAll(/\{ --empty: ([\d.]+); \}/g)].map((m) => m[1]), tint = of("tint-rgb").split(",").map(Number), alpha = Number(theme.match(/--alpha: ([\d.]+);/)[1]);
  // (hud.css and theme.css: the tint of each glass; and a ground as bright as a pale sky with cloud in it.)
  for (const [glass, by, empty] of [["tinted", alpha, k], ["frosted", alpha * 0.55, frosted], ["clear", 0, clear]]) {
    const track = over(hex(of("line-base")), over(tint, over(tint, [205, 210, 208], by), empty), share / 100);
    const [a, b] = [lum(hex(of("hp"))), lum(track)];
    assert.ok((a + 0.05) / (b + 0.05) >= 3, `${glass}: ${((a + 0.05) / (b + 0.05)).toFixed(2)}`);
  }
});

test("Atreia's bars on the glass itself are told from their empty part over a bright game too, and a picked fill is that there as well", () => {
  const theme = read("theme.css").replace(/\/\*[^]*?\*\//g, ""), style = read("style.css").replace(/\/\*[^]*?\*\//g, "").replaceAll("\r\n", "\n");
  const lum = (c) => c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const con = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), over = (a, b, k) => a.map((v, i) => v * k + b[i] * (1 - k));
  for (const f of ["elyos", "asmodian", "daeva"]) {
    const block = theme.match(new RegExp(`\\n\\[data-theme="${f}"\\] \\{([^}]*--accent:[^}]*)\\}`))[1], of = (v) => block.match(new RegExp(`--${v}: ([^;]+);`))[1];
    // The usual tint over a bright scene, and a bar's empty part on that (widgets.css, --track).
    const glass = over(of("tint-rgb").split(",").map(Number), [205, 210, 208], 0.62), track = over(hex(of("line-base")), glass, 0.2);
    assert.ok(con(hex(of("fill-lit")), track) >= 3, `${f}: ${con(hex(of("fill-lit")), track).toFixed(2)}`);
    // (Why there's one: the Asmodians' fill itself is lost there.)
    if (f === "asmodian") assert.ok(con(hex(of("accent-fill")), track) < 1.5);
    else assert.equal(of("fill-lit"), of("accent-fill"));
  }
  // Theirs alone, for the bars of the theme's own colour, and not on a pale glass.
  // (Split at the commas that are in no brackets, in however many.)
  const split = (s) => { const out = [""]; let deep = 0; for (const c of s) { if (c === "(") deep++; if (c === ")") deep--; if (c === "," && !deep) out.push(""); else out[out.length - 1] += c; } return out.map((x) => x.trim()); };
  const rules = [...style.matchAll(/([^{}]+)\{([^{}]*var\(--fill-lit\)[^{}]*)\}/g)].flatMap(([, s, b]) => split(s).map((p) => [p, b.trim()]));
  for (const [s] of rules) { assert.match(s, /^(:is\(\[data-theme="elyos"\], )?\[data-theme="asmodian"\]\)?\[data-bars="theme"\]/, s); assert.ok(/:not\((\[data-row-style="tiles"\], )?\[data-own~="close"\]:not\(\[data-backdrop="clear"\]\), \[data-own~="turned"\]\)/.test(s), s); }
  // The blocks' colour; a row's, never where it's filled (yours, highlighted) nor in a style that lays it under
  // words; and the Ledger's strip and mark, whose plate keeps the deeper one.
  const with_ = (what) => rules.filter(([, b]) => b.startsWith(what)).map(([s]) => s);
  assert.equal(with_("--lit:").length, 1);
  const rows = with_("--row:");
  assert.equal(rows.length, 2);
  for (const s of rows) { assert.doesNotMatch(s, /"(fill|cards|podium|tiles|rival|tower)"|highlight="all"/, s); if (/highlight="self"/.test(s)) assert.match(s, /\.row:not\(\.self\)$/, s); }
  const ledger = with_("--lg-spine:");
  assert.deepEqual(ledger.map((s) => s.match(/#rows (.*)$/)[1]), [".row::before", ":is(.rank, .class-icon.blank)"]);
  // A picked fill is worn in both, and both are taken off with it.
  const js = read("theme.js");
  assert.match(js, /setProperty\("--fill-lit", a\.fill_color\)/);
  assert.match(js, /const PART_VARS = \[[^\]]*"--accent-fill", "--fill-lit"/);
});

test("the silver class icons have a dark edge on pale glass, in the rows and in the party cooldowns", () => {
  const pale = ':is([data-theme="seafoam-light"], [data-own~="turned"])';
  const edge = "{ filter: drop-shadow(0 0 1px var(--muted)); }";
  assert.ok(read("style.css").includes(`${pale}[data-highlight] #rows .row .class-icon:not(.blank) ${edge}`));
  assert.ok(read("partycooldowns.css").includes(`${pale} .pc-class ${edge}`));
});

test("a text edge of the player's own is round every drawn sign, over the sheet's own, on every page", () => {
  const own = sheet.indexOf(':is(html, html.widget)[data-own~="edge"] .w-i { filter: var(--sign-edge); }');
  assert.ok(own > sheet.indexOf('.widget[data-glass="clear"]) .w-i { filter'), "after the clear glass's, whose weight it has");
  assert.doesNotMatch(read("style.css").replace(/\/\*[^]*?\*\//g, ""), /(ready|leader)-mark\)? \{[^}]*drop-shadow\(var\(--shadow\)\)/);
});

test("a text edge of the player's own wins in the row styles that have a firm one or a halo of their own", () => {
  const style = read("style.css").replace(/\/\*[^]*?\*\//g, ""), rowstyles = read("rowstyles.css").replace(/\/\*[^]*?\*\//g, "");
  const bars = style.match(/([^{}]*\[data-own~="edge"\]\)\[data-row-style="fill"\]\[data-highlight\] \.row \.line) \{ text-shadow: var\(--shadow\); \}/);
  assert.ok(bars && style.indexOf(bars[0]) > style.indexOf("--line-faint) var(--pct, 0%)"), "after the bars' own");
  // (Dark words on pale glass have that glass's halo there as well.)
  assert.match(style, /\[data-own~="edge"\]\)\.thin-fill\[data-highlight="self"\] \.row\.self \.line,\s*:is\(\[data-theme="seafoam-light"\], \[data-own~="turned"\], \[data-own~="edge"\]\)\.thin-fill\[data-highlight="all"\] \.row \.line \{ text-shadow: var\(--shadow\); \}/);
  assert.match(rowstyles, /\[data-row-style="rival"\]\[data-own~="edge"\] \.row \{ --rv-halo: var\(--shadow\); \}/);
  assert.match(rowstyles, /\[data-row-style="podium"\]\[data-own~="edge"\]\[data-highlight\] #rows \.row \.line \{ text-shadow: var\(--shadow\); \}/);
  // (Cards and tiles have theirs only where none is picked.)
  for (const [, s] of rowstyles.matchAll(/([^{}]+)\{ (?:text-shadow|--tile-shadow): 0 1px 2px rgba\(0, 0, 0, 0\.85\); \}/g)) if (/"(cards|tiles)"/.test(s)) for (const p of partsOf(s)) assert.match(p, /:not\([^)]*\[data-own~="edge"\]\)/, p);
  // The halo, and the grounds on clear glass, are the darkened copy of a pale glass; only what's under
  // a row as it moves over a panel is the glass's own colour.
  assert.match(rowstyles, /--rv-halo: 0 1px 2px rgba\(var\(--halo-rgb\), 0\.9\)/);
  for (const [, s] of rowstyles.matchAll(/([^{}]+)\{[^{}]*var\(--tint-rgb\)[^{}]*\}/g)) assert.match(s, /\[data-move="up"\] $|"cards"\] #rows \.row::after $/, s);
  // And what a row style does for the light theme it does for a pale glass with dark words of the player's own.
  for (const [, s] of rowstyles.matchAll(/([^{}]+)\{/g)) for (const p of partsOf(s)) if (p.includes("seafoam-light")) assert.match(p, /(:is|:not)\(\[data-theme="seafoam-light"\], \[data-own~="turned"\]/, p);
});

test("the party's and the world's widgets: each colour of the player's own on what it's for", () => {
  const has = (p, what) => assert.ok(said(p).split(";").some((x) => x.trim() === what), `${p}: ${what}`);
  // Numbers: each one's main figures, and what marks a skill as the party's.
  for (const p of [".pc-time", ".pc-mark", ".timer-when", ".pet-souls", ".farm-rate", ".mp-fig", ".pin-time"]) has(p, "color: var(--fig)");
  has(".pc-chip.party::after", "box-shadow: inset 0 0 0 1px var(--fig)");
  has(".pc-chip.party::after", "box-shadow: inset 0 0 0 1px oklch(from var(--fig) max(l, 0.75) c h)");
  assert.match(said(".pc-chip:not(.unseen) > .pc-on"), /color: oklch\(from var\(--fig\) max\(l, 0\.88\) c h\)/);
  // A state's colour wins over it. (On an icon the later rule, as weighty as the one before it.)
  assert.match(read("widgets.css"), /\[data-own~="numbers"\] \.pc-chip:not\(\.unseen\) > \.pc-on \{[^}]*\}\s*(\/\*[^*]*\*\/\s*)?\.pc-chip\.charged:not\(\.unseen\) > \.pc-on \{ color: oklch\(from var\(--ok\)/);
  for (const p of [".timer.soon .timer-when", ".pin.soon .pin-time"]) assert.match(said(p), /color: var\(--(warn|pin-soon)\)/, p);
  assert.match(read("panel.css"), /\.pin\.up \.pin-time, \.pin\.on \.pin-time \{ color: var\(--pin-on\); \}/);
  // What isn't known any more is muted; a frame's danger figure isn't the text's colour, whatever that is.
  for (const p of [".timer.stale .timer-when", ".pin.stale .pin-time"]) has(p, "color: var(--t3)");
  assert.match(said(".fr-incoming"), /--lean: #fff; color: color-mix\(in srgb, var\(--bad\) \d+%, var\(--lean\)\);/);
  has(".farm-row.none .farm-rate", "color: var(--t3)");
  // The accent: heads, an alert of yours that's met, what's yours.
  has(".section", "color: var(--head)");
  has(".pets-head b", "color: var(--head)");
  has(".mp-world", "color: var(--named)");
  for (const p of [".mp-sub .met .w-i", ":is(.farm-reset, .mp-refresh):hover"]) has(p, "color: var(--mark)");
  // (The alert's words stand on a ground of the accent's own colour: they lean to the text's.)
  for (const p of [".mp-row.met-fig .mp-fig", ".mp-sub .met", ".mp-more.met"]) assert.match(said(p), /color: color-mix\(in srgb, var\(--mark\) \d+%, var\(--t0\)\)/, p);
  // Fills: the question a reset asks.
  has(".farm-reset.asking", "background: var(--acc)");
  has(".farm-reset.asking", "color: var(--ink)");
  // A player's name in the party cooldowns: the class's colour, or the accent with those off, so none here.
  assert.doesNotMatch(said(".pc-who"), /(^|[; ])color:/);
  const pc = read("partycooldowns.css");
  assert.match(pc, /\n\.pc-who \{ color: var\(--named, var\(--accent\)\); \}\n\.class-colours \.pc-who \{ color: var\(--class, var\(--accent\)\); \}/);
  // On pale glass with dark words, a class's and a grade's colour are as they are but darker: a picked one too.
  const pale = ':is([data-theme="seafoam-light"], [data-own~="turned"])';
  assert.ok(pc.includes(`${pale} .class-colours .pc-who { color: oklch(from var(--class, var(--accent)) min(l, 0.45) c h); }`));
  // (Without weight: what you haven't pinned stays muted in the farming widget.)
  assert.ok(sheet.includes(`:where(${pale}:not([data-backdrop="clear"])) :is(.farm-name, .mp-name)[class*="grade-"] { color: oklch(from var(--grade) min(l, 0.45) c h); }`));
});

test("a party frame is filled in its member's class's colour, and in the accent only where that's not known", () => {
  const theme = read("theme.css");
  const panel = read("panel.css").replace(/\/\*[^]*?\*\//g, "");
  const html = read("party.html");
  assert.ok(html.indexOf("theme.css") < html.indexOf("panel.css") && html.indexOf("panel.css") < html.indexOf("widgets.css"));
  for (let c = 11; c <= 19; c++) assert.match(theme, new RegExp(`\\n\\.c${c} \\{ --class: var\\(--class-${c}, `));
  // The sheets after theme.css that say a tile's --class: all without weight, or they'd win over its; but
  // for the one colour for all that's set up, which is to.
  const says = [...(panel + sheet).matchAll(/([^{}]*)\{[^{}]*--class: ([^;]+);/g)].map(([, s, v]) => [s.trim(), v]);
  assert.deepEqual(says, [[":where(.frame)", "var(--accent)"], [':where([data-theme="tier1"] .frame)', "#2f7fe0"], [':where([data-theme="elyos"] .frame)', "#37a3b8"], [':where([data-theme="daeva"] .frame)', "#7f92d6"], ['.frames[data-fill="hp"] .frame', "var(--hp)"], ['.frames[data-fill="accent"] .frame', "var(--accent)"]]);
  assert.match(panel, /\.fr-hp \{[^}]*background: color-mix\(in srgb, var\(--class\) 55%, transparent\)/);
});

test("the party's and the world's widgets have no state's colour written out: all follow the player's", () => {
  // party.js alone names two, under the player's own (which are there only when picked).
  const party = read("party.js");
  assert.deepEqual([...party.matchAll(/#[0-9a-f]{6}/gi)].map(([c]) => c), ["#e5383b", "#f5c542"]);
  assert.ok(party.includes('"var(--bad-own, #e5383b)"') && party.includes('"var(--warn-own, #f5c542)"'));
  for (const f of ["party-cooldowns.js", "farm.js", "marketpins.js", "timerpins.js", "timers.js", "pets.js", "timericons.js"]) assert.doesNotMatch(read(f), /["'`]#[0-9a-f]{3,8}["'`]|rgba?\(/i, f);
  const mine = [...partsAndBodies(read("panel.css")), ...partsAndBodies(read("partycooldowns.css")), ...partsAndBodies(read("marketpins.css")), ...rules].filter(([p]) => p.some((s) => /\.(fr-|frames?\b|pc-|mp-|pin\b|pin-|pins|timer\b|timer-|pet\b|pet-|farm-)/.test(s)));
  assert.ok(mine.length > 150);
  // What's left in the sheets: greys and black for what lies on a picture or the game, Tier 1's crystal, the
  // Elyos' water, the Daevas' dusk, the cleanse's teal (no state of the three) and the near black a danger figure leans to on pale glass.
  const left = new Set();
  for (const [, b] of mine) for (const [c] of b.matchAll(/#[0-9a-f]{3,8}\b/gi)) left.add(c);
  assert.deepEqual([...left].sort(), ["#000", "#0a1330", "#2f7fe0", "#37a3b8", "#4fd1c5", "#7f92d6", "#fff"]);
  // Pins: Good's while on or up, Warning's when soon, in both sheets that say it.
  for (const css of [read("panel.css"), sheet]) assert.match(css, /\.pins-page #panel\.pins \{[^}]*--pin-on: var\(--ok\); --pin-soon: var\(--warn\); \}/);
  assert.match(read("panel.css"), /\.fr-mp \{[^}]*background: var\(--mp\)/);
  assert.match(said(".fr-mp"), /background: var\(--mp\)/);
  // (Every page has the states' from theme.css: a colour in their place would never show.)
  for (const [, b] of mine) assert.doesNotMatch(b, /var\(--(ok|warn|bad|hp),/);
});

test("the pets' levels: an empty mark is no stronger with strong lines, or it looks as full as the rest", () => {
  // An edge's colour, with what strong lines add to that taken off again (and faint ones left faint).
  assert.match(said(".pip"), /background: color-mix\(in srgb, var\(--edge-low\) calc\(100% \/ max\(var\(--line-by\), 1\)\), transparent\)/);
  assert.match(said(".pip.on"), /background: var\(--mark\)/);
});

test("party frames in one colour for all: a tile under half or a fifth says so beside its fill", () => {
  const all = '.frames:not([data-fill="class"])';
  assert.match(said(`${all} .frame.half`), /--warns: var\(--warn\)/);
  assert.match(said(`${all} .frame.low`), /--warns: var\(--bad\)/);
  assert.match(said(`${all} .frame:is(.half, .low)`), /background: color-mix\(in srgb, var\(--warns\) \d+%, var\(--wash\)\)/);
  assert.match(said(`${all} .frame:is(.half, .low) .fr-value`), /color: var\(--warns\)/);
  // (Its edge only where it says nothing else: yours, the boss on you, a cleanse needed.)
  assert.match(said(`${all} .frame:is(.half, .low):not(.self, .targeted, .needs-cleanse)`), /box-shadow: inset 0 0 0 1px var\(--warns\)/);
  // In the class's colours, the default, nothing is said of it but the fill (party.js).
  for (const s of selectors) if (/\.(half|low)\b/.test(s)) assert.ok(s.includes(all), s);
});

test("the party's and the world's widgets in Bold: a thicker bar, and the accent's line on a pin of any state", () => {
  assert.match(said(".pc-bar"), /height: calc\(max\(2px, 0\.14em\) \+ var\(--thicker\) \/ 2\)/);
  for (const [s, side, state] of [[":is(.pin.up, .pin.on):not(.pin-row)", "0 -2px 0", "on"], [".pin.soon:not(.pin-row)", "0 -2px 0", "soon"], [".pin-row:is(.up, .on)", "3px 0 0", "on"], [".pin-row.soon", "3px 0 0", "soon"]]) assert.ok(said(`[data-amount="bold"] ${s}`).includes(`box-shadow: inset ${side} var(--pin-${state}), inset 0 2px 0 var(--top), inset 0 0 0 1px var(--edge)`), s);
});

test("your own bars, arcs, casts, cooldowns, effects and action bars: the times in the Numbers colour, a state's and a word's in theirs", () => {
  // (The rules in an @supports too: `said` reads those as any other.)
  for (const p of [".cd-time", ".pb-time", ".bar-left"]) assert.match(said(p), /(^|[; ])color: var\(--fig\)/, p);
  assert.match(said(".cb-time"), /fill: var\(--fig\)/);
  // Over an icon it's made light in every theme, and white where the browser can't.
  for (const p of [".tl-time", ".bar-time"]) assert.match(said(p), /color: oklch\(from var\(--fig\) max\(l, 0\.88\) c h\)/, p);
  assert.match(said(".tl-time"), /^ ?color: #fff;/);
  const effects = read("statuseffects.css").replace(/\/\*[^]*?\*\//g, "");
  assert.match(effects, /\.se-time \{[^}]*color: var\(--fig\)/);
  assert.match(effects, /\.se-row\.icons \.se-time \{ color: oklch\(from var\(--fig\) max\(l, 0\.88\) c h\); \}/);
  // The last seconds and what's nearly ready keep their colours over one picked by hand, and "ready" is a word.
  const picked = selectors.filter((s) => s.includes('data-own~="numbers"') && /tl-time|bar-time|bar-left/.test(s));
  assert.deepEqual(picked, ['[data-own~="numbers"] :is(.tl-mark:not(.soon) .tl-time, .bar-time:not(.soon, .urgent))']);
  assert.match(said(".bar-line.ready .bar-left"), /color: var\(--t0\)/);
  // HP and MP stand on a full bar: words' colour there, but with Numbers of the player's own, and then lighter.
  assert.match(said(".pb-text"), /color: var\(--t0\)/);
  assert.match(said('[data-own~="numbers"] :is(.pb.hp, .pb.mp) .pb-text'), /color: color-mix\(in srgb, var\(--fig\) \d+%, var\(--t0\)\)/);
});

test("a dark fill is made light enough to see how far a cast or a timer is, wherever its bar stands on dark glass", () => {
  // (Not where the track is pale: the light theme's, and a pale glass with dark words. The arcs' track is always dark.)
  const dark = ':root:not([data-theme="seafoam-light"], [data-own~="turned"])';
  const lifted = (of) => `--acc-bar: oklch(from ${of} max(l, 0.55) c h);`;
  assert.ok(said(`${dark} :is(.pb.cast, .castbar)`).includes(lifted("var(--acc)")));
  assert.ok(said(`${dark} #timers`).includes(lifted("var(--bar, var(--acc))")));
  assert.ok(said("#vitals .arcs").includes(lifted("var(--acc)")));
  assert.match(said(":is(.pb.cast, .arcs)"), /--acc-bar: var\(--acc\);/);
  assert.match(said("#timers"), /--acc-bar: var\(--bar, var\(--acc\)\);/);
  // And they're drawn with it, the cast bar's effect too.
  for (const p of [".pb.cast .pb-fill", "#timers li:not(.danger) .fill"]) assert.match(said(p), /background: var\(--acc-bar\);/, p);
  const panel = read("panel.css");
  assert.match(panel, /\n\.arc-fill\.cast \{ stroke: var\(--arc-cast, var\(--acc-bar\)\);/);
  assert.match(panel, /\n\.arc-grad\.cast \{ --arc-c: var\(--arc-cast, var\(--acc-bar\)\); \}/);
  assert.match(read("castbar.js"), /setProperty\("--arc-cast", isHexColor\(cb\.colour\) \? cb\.colour : "var\(--acc-bar\)"\)/);
  // (Which is no "#rrggbb" then, so the effect reads its colour off a pixel.)
  assert.match(read("arcfx.js"), /fx\.paint\(\[\.\.\.probe\.getImageData\(0, 0, 1, 1\)\.data\]\.slice\(0, 3\)\)/);
  // A tag stays as picked.
  assert.match(said(".boss"), /background: var\(--acc\);/);
});

test("their lines and grounds: an icon's rim, the arcs' frames, hairlines, tracks and plates", () => {
  assert.match(said(".bar-slot::after"), /inset 0 0 0 1px var\(--edge-low\)/);
  assert.match(said(".castbar .arc-frame"), /stroke: var\(--edge-btn\)/);
  assert.match(said("#vitals .arcs"), /--arc-ground: var\(--card-rgb\);/);
  assert.match(said(".arcs"), /--arc-line: var\(--line-base\);[^]*--arc-line: oklch\(from var\(--line-base\)/);
  assert.match(said(".castbar.look-thin .arc-track"), /var\(--arc-line\)/);
  const panel = read("panel.css");
  for (const cls of ["arc-track", "look-framed .arc-track", "arc-plate"]) assert.ok(panel.match(new RegExp(`\\n\\.${cls} \\{ (stroke|fill): rgba\\(var\\(--arc-ground\\), 0\\.\\d+\\); \\}`)), cls);
  // (By how strong the lines are, as every other: a frame is a line, a hairline's track the empty part of a bar.)
  for (const [cls, by] of [["arc-frame", "arc-by"], ["look-thin .arc-track", "ground-by"]]) assert.ok(panel.match(new RegExp(`\\n\\.${cls} \\{[^}]*stroke: color-mix\\(in srgb, var\\(--arc-line\\) calc\\(\\d+% \\* var\\(--${by}, 1\\)\\), transparent\\)`)), cls);
  assert.match(said(".castbar.look-thin .arc-track"), /calc\(\d+% \* var\(--ground-by\)\)/);
  assert.match(said(".bar-line .icon.blank"), /calc\(\d+% \* var\(--ground-by\)\), var\(--card\)/);
  assert.match(said(".arcs"), /--arc-by: var\(--line-k\);/);
  // Quiet, a frame in the words' colour is a smaller share, but not one in Lines of the player's own.
  assert.match(said('[data-amount="quiet"]:not([data-own~="lines"]) .arcs'), /--arc-by: calc\(var\(--line-k\) \* 0\.\d+\);/);
});

test("your own bars, arcs, casts, cooldowns, effects and action bars: a state's colour is always the player's, once picked", () => {
  const panel = read("panel.css").replace(/\/\*[^]*?\*\//g, "");
  // On an icon, or something dark in every theme: their own colours, till one's picked.
  for (const r of [".bar-time.soon, .bar-left.soon { color: var(--warn-own, #f1c073); }", ".bar-time.urgent, .bar-left.urgent { color: var(--bad-own, #f87070); }"]) assert.ok(panel.includes(r), r);
  const pale = ':is([data-theme="seafoam-light"], [data-own~="turned"])';
  assert.match(said(`${pale} .tl-mark.soon .tl-time`), /^ ?color: var\(--ok-own, #a8e6bd\); ?$/);
  // On a pale track: the theme's, or the player's made to read there.
  assert.match(said(`${pale} .bar-left.soon`), /color: var\(--warn\)/);
  assert.match(said(`${pale} .bar-left.urgent`), /color: var\(--bad\)/);
  // The HP arc's warnings, whose effect reads the colour it comes to off the arcs.
  assert.match(read("vitals.js"), /const HP_WARN = \[\n  \[0\.2, "var\(--bad-own, #e5383b\)"\],\n  \[0\.5, "var\(--warn-own, #f5c542\)"\],\n\];/);
  assert.match(read("vitals.js"), /if \(colour\) svg\.style\.setProperty\("--arc-hp", colour\);/);
  // And none of a theme's, nor of those, is written out but in the place of one that can be picked.
  const states = [...new Set([...read("theme.css").matchAll(/--(?:ok|warn|bad): (#[0-9a-f]{6});/g)].map((m) => m[1]).concat("#f1c073", "#e5383b", "#f5c542"))];
  assert.equal(states.length, 21);
  // (An action bar's three, for ready, running and cooling, are settings of its own; a star's gold and a
  // cube's red are the theme's whatever is picked.)
  const mine = [panel.replace(/--ab-(ready|running|cooling): #[0-9a-f]{6};/g, ""), sheet.replace(/--(star|cube-red): #[0-9a-f]{6};/g, ""), ...["statuseffects.css", "vitals.js", "castbar.js", "cooldowns.js", "player.js", "statuseffects.js", "actionbar.js"].map(read)].join("\n");
  const bare = mine.replace(/var\(--(ok|warn|bad)(-own)?, #[0-9a-f]{6}\)/g, "");
  for (const c of states) assert.ok(!bare.includes(c), c);
  // What an effect is by, whole.
  const effects = read("statuseffects.css");
  for (const r of [".se-row { --tone: var(--warn);", ".se-row.serious { --tone: var(--bad); }", ".se-row.helpful { --tone: var(--ok); }"]) assert.ok(effects.includes(r), r);
});

test("your HP and MP bars are filled with their own two colours, and the figures read on a picked one, however pale or dark", () => {
  assert.match(said(".pb.hp .pb-fill"), /background: color-mix\(in srgb, var\(--hp\) var\(--strong\), transparent\)/);
  assert.match(said(".pb.mp .pb-fill"), /background: color-mix\(in srgb, var\(--mp\) var\(--strong\), transparent\)/);
  // The theme's red alone is made a light one again on pale glass.
  assert.match(said('[data-own~="turned"]:not([data-own~="hp"]) .pb.hp .pb-fill'), /var\(--hp\) 28%[^]*oklch\(from var\(--hp\) 0\.68 c h\)/);
  assert.equal(said('[data-own~="turned"] .pb.hp .pb-fill'), "");
  const panel = read("panel.css");
  for (const v of ["hp", "mp"]) assert.match(panel, new RegExp(`\\n\\.pb\\.${v} \\.pb-fill \\{ background: color-mix\\(in srgb, var\\(--${v}\\) \\d+%, transparent\\); \\}`));
  // The figures: the edge a cast's name has, on a picked bar only, and none of it under an edge of the player's own.
  const firm = ':is([data-own~="hp"] .pb.hp, [data-own~="mp"] .pb.mp) .pb-text', own = '[data-own~="edge"] :is(.pb.hp, .pb.mp) .pb-text';
  assert.match(said(firm), /-webkit-text-stroke: 3px rgba\(var\(--halo-rgb\), 0\.85\); paint-order: stroke fill;/);
  assert.match(said(own), /-webkit-text-stroke: 0;/);
  assert.ok(sheet.indexOf(own) > sheet.indexOf(firm), "after it, whose weight it has");
});

test("a cooldown's thin bar is a step thicker with Bold, its row no taller", () => {
  assert.match(said(".cd-bar"), /height: calc\(3 \* var\(--u\) \+ var\(--thicker\)\); margin-block: calc\(var\(--thicker\) \/ -2\);/);
});

test("an edge of the player's own is the edge of their words that stand alone, in place of the widget's", () => {
  const EDGE = /text-shadow: var\(--shadow-clear, var\(--shadow\)\)/;
  assert.match(said('[data-own~="edge"] :is(.cb-text, .arc-text)'), /stroke: none; filter: none;/);
  for (const p of [":is(.cb-text, .arc-text)", ".tl-time", ":is(.bar-time, .bar-count, .bar-name, .bar-left)"]) assert.match(said(`[data-own~="edge"] ${p}`), EDGE, p);
  // A cast's name has the cast bar's firm edge on its fill, and none of it under the player's own.
  assert.match(said(".pb.cast .pb-text"), /-webkit-text-stroke: 3px rgba\(var\(--halo-rgb\), 0\.85\); paint-order: stroke fill;/);
  assert.match(said('[data-own~="edge"] :is(.pb.cast .pb-text, .pb-time)'), /-webkit-text-stroke: 0; text-shadow: var\(--shadow\)/);
  assert.match(said('[data-own~="edge"] :is(.fr-effect-time, .fr-effect-stacks)'), EDGE);
  assert.match(read("statuseffects.css"), /\[data-own~="edge"\] \.se-row\.icons :is\(\.se-time, \.se-stacks, \.se-who\) \{ text-shadow: var\(--shadow-clear/);
});

test("the fight's widgets: each colour of the player's own on what it's for", () => {
  const has = (p, what) => assert.ok(said(p).split(";").some((x) => x.trim() === what), `${p}: ${what}`);
  // Numbers: each one's main figures.
  for (const p of [".tf-pct", "#tf-cast-time", ".sg-text", ".dp-hit-amount"]) has(p, "color: var(--fig)");
  has("#timers .left b", "color: var(--fig-ink)");
  // But a countdown's are red, as its line and edge are, and amber in its last seconds, as what's ready is.
  has("#timers li.danger .left b", "color: var(--bad)");
  has("#timers li.danger.near .left b", "color: var(--warn-ink)");
  has("#timers li.any .left", "color: var(--warn-ink)");
  // (Those two as they're picked, but nearer the words' colour where they'd be lost: amber on pale glass, the
  // figures on none, if their colour isn't the player's own. And the HP colour no darker than can be seen.)
  for (const [ink, of] of [["hp-lit", "hp"], ["warn-ink", "warn"], ["fig-ink", "fig"]]) assert.match(said("#timers"), new RegExp(`--${ink}: var\\(--${of}\\);`));
  for (const p of ['[data-own~="turned"] #timers', '[data-theme="seafoam-light"] .widget:not([data-glass="clear"]) #timers']) has(p, "--warn-ink: color-mix(in srgb, var(--warn) 50%, var(--t0))");
  has(':root:not([data-own~="numbers"]) .widget[data-glass="clear"] > #timers', "--fig-ink: color-mix(in srgb, var(--fig) 50%, var(--t0))");
  has(':root:not([data-theme="seafoam-light"], [data-own~="turned"]) #timers', "--hp-lit: oklch(from var(--hp) max(l, 0.55) c h)");
  // Held, a row is dimmed: no faint word and no figure's colour with that on top. On its red a tag is the words'.
  has("#timers.held[data-look] li:not(.down, .line) :is(.tag, .left, .left b)", "color: var(--t1)");
  has("#timers.held[data-look] li.learnt :is(.tag, .name, .left small)", "color: var(--t2)");
  has('#timers[data-look="tags"] li.danger .tag', "color: var(--t0)");
  has("#timers li.danger", "box-shadow: inset 3px 0 0 var(--bad), inset 0 0 0 1px var(--bad)");
  // Its bar is fainter under dark words: on pale glass, the light theme's too, but not where that has none.
  for (const p of ['[data-own~="turned"] #timers li.danger .fill', '[data-theme="seafoam-light"] .widget:not([data-glass="clear"]) #timers li.danger .fill']) has(p, "opacity: 0.25");
  // The accent: what's cast, your own death, the boss staggered. Not the bars' colour, which is the rows'.
  // (Two of them are names, --named: the accent, but with Quiet the words' colour.)
  has("#tf-cast-name .tf-cut", "color: var(--named)");
  has("#tf-cast-fill", "background: var(--mark)");
  has(".dp-death.you .dp-name", "color: var(--named)");
  has(".stagger-bar.broken .sg-fill", "background: var(--mark)");
  has(".stagger-bar.broken .sg-text", "color: var(--mark)");
  // Lines: a timer's edge, on clear glass too, where it still has a ground; and the locked gauge's.
  has('[data-widget="boss-timers"][data-glass="clear"]', "--card-edge: inset 0 0 0 1px var(--edge)");
  assert.doesNotMatch(said(".stagger-bar.locked .sg-bar"), /--t\d/);
  // A timer's seconds stand on the card's colour, however far the bar is under them.
  assert.match(said("#timers li:is(.danger, .cool, .about, .down) .left"), /background: linear-gradient\(90deg, rgba\(var\(--card-rgb\), 0\), rgba\(var\(--card-rgb\), 0\.\d+\)/);
  // The words with nothing under them take an edge of the player's own, over every edge of the widget's.
  for (const p of [".sg-line", ".ad-word"]) {
    const own = sheet.indexOf(`[data-own~="edge"] ${p} {`);
    assert.match(said(`[data-own~="edge"] ${p}`), /text-shadow: var\(--shadow-clear, var\(--shadow\)\)/);
    assert.ok(own > sheet.indexOf(':is([data-theme="seafoam-light"], [data-own~="turned"]) :is(.sg-line, .ad-word) {') && own > sheet.indexOf(`\n${p} {`), p);
  }
  // (The word's own sheet says one for all: anything heavier there would win over this one's.)
  assert.deepEqual([...read("attackdirection.css").replace(/\/\*[^]*?\*\//g, "").matchAll(/([^{}]+)\{[^{}]*text-shadow/g)].map((m) => m[1].trim()), [".ad-word"]);
});

test("a boss's timers: a red bar is a real countdown's alone, in every look and under every theme's own sheet", () => {
  const themes = ["elyos", "asmodian", "daeva", "tier1"].map((t) => `themes/${t}.css`);
  const timers = ["hud.css", "widgets.css", "theme.css", ...themes].flatMap((f) => partsAndBodies(read(f)).map(([p, b]) => [f, p.filter((x) => x.includes("#timers")), b])).filter(([, p]) => p.length);
  assert.ok(timers.length > 40);
  for (const [f, parts, body] of timers) {
    const grounds = body.split(";").filter((d) => /^\s*(background|--acc-bar|--mark)/.test(d)).join(";");
    if (/--bad/.test(grounds)) for (const p of parts) assert.match(p, /li\.danger(?![^ ]*\.down)/, `${f}: ${p}`);
    // (The boss's health is its HP bar's red: the line and the rail, and none of them a bar over a row.)
    if (/--hp/.test(grounds)) for (const p of parts) assert.match(p, /\.track i|\.now span|\.rail i::after|li\.hp::after/, `${f}: ${p}`);
  }
  // The red line down the left is on every cast, and the ring round it is red on a countdown alone.
  assert.match(said("#timers li"), /box-shadow: inset 3px 0 0 var\(--bad\), var\(--card-edge\)/);
  assert.deepEqual(rules.filter(([p, b]) => p.some((x) => x.includes("#timers")) && /inset 0 0 0 1px var\(--bad\)/.test(b)).flatMap(([p]) => p), ["#timers li.danger"]);
  // An accent or a fill as red as that is grey there: theme.js has a word for it on the root.
  const [bars, mark] = [':root[data-theme][data-bars][data-red][data-red~="bars"] #timers', ':root[data-red~="accent"] #timers li.down'];
  const has = (p, what) => assert.ok(partsAndBodies(read("theme.css")).some(([parts, b]) => parts.includes(p) && b.includes(what)), `${p}: ${what}`);
  has(bars, "--acc-bar: var(--t2);");
  has(mark, "--mark: var(--t2);");
  // (Over every other rule for the same, which all have one id. Of a list only its heaviest counts: here one each.)
  const classes = (p) => (p.replace(/"[^"]*"/g, "").replace(/:(?:is|not)\(([^,()]*)[^)]*\)/g, "$1").match(/:root|\.[a-z][\w-]*|\[[^\]]*\]/g) || []).length;
  for (const f of ["hud.css", "widgets.css", "theme.css", ...themes]) {
    for (const [p, b] of partsAndBodies(read(f))) for (const s of p) if (s !== bars && /#timers$/.test(s) && b.includes("--acc-bar:")) assert.ok(classes(s) < classes(bars), s);
  }
});

test("a boss's timers: which accents and fills are a countdown's red, in every theme and of the player's own", () => {
  const js = read("theme.js"), css = partsAndBodies(read("theme.css"));
  const part = (from, to) => js.slice(js.indexOf(from), js.indexOf(to, js.indexOf(from)) + to.length);
  const code = `${js.match(/^const isHexColor = .*$/m)[0]}${js.match(/^const rgbOf = .*$/m)[0]}${part("function hexIn(", "\n}\n")}${part("const SAME_HUE", "function wearReds(")}root) {\n${part("  delete root.dataset.red;", "\n}\n")}return wearReds;`;
  // The root as theme.css dresses it, with what the player picked on it. `here`: the timers are on this page.
  const worn = (theme, bar = "theme", picked = {}, here = true) => {
    const vars = {};
    for (const p of [":root", `[data-theme="${theme}"]`, `[data-bars="${bar}"]`]) for (const [parts, b] of css) if (parts.includes(p)) for (const [, k, v] of b.matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[k] = v;
    Object.assign(vars, picked);
    const value = (k) => { const v = (vars[k] || "").trim(), to = v.match(/^var\((--[\w-]+)\)$/); return to ? value(to[1]) : v; };
    const root = { dataset: { red: "of before" } };
    new Function("document", "window", code)({ getElementById: (id) => (here && id === "timers" ? {} : null) }, { getComputedStyle: () => ({ getPropertyValue: value }) })(root);
    return root.dataset.red;
  };
  const all = [...new Set(css.flatMap(([p]) => p).map((p) => p.match(/^\[data-theme="([\w-]+)"\]$/)?.[1]).filter(Boolean))];
  assert.ok(all.length >= 16, all.join());
  assert.deepEqual(all.filter((t) => worn(t)), ["rose", "scarlet"]);
  assert.deepEqual([worn("rose"), worn("scarlet")], ["accent bars", "accent bars"]);
  // The bar colour by itself: Rose's in any theme, and none of Rose's own with another picked.
  const presets = css.flatMap(([p]) => p).map((p) => p.match(/^\[data-bars="([\w-]+)"\]$/)?.[1]).filter(Boolean);
  assert.deepEqual(presets.filter((b) => worn("night", b)), ["rose"]);
  assert.deepEqual([worn("night", "rose"), worn("rose", "sky")], ["bars", "accent"]);
  // The player's own: a red, a dark one, one that's orange, one nearly grey; and against a danger colour of their own.
  for (const [bar, is] of [["#d03030", "bars"], ["#5a1414", "bars"], ["#f08c28", undefined], ["#a89a9a", undefined], ["#2040d0", undefined]]) assert.equal(worn("night", "custom", { "--bar": bar }), is, bar);
  assert.equal(worn("night", "theme", { "--accent": "#e04040", "--accent-fill": "#e04040" }), "accent bars");
  assert.equal(worn("scarlet", "theme", { "--accent": "#40a0e0", "--accent-fill": "#40a0e0" }), undefined);
  assert.equal(worn("night", "custom", { "--bar": "#3050e0", "--bad": "#4060ff" }), "bars");
  assert.equal(worn("scarlet", "theme", { "--bad": "#4060ff" }), undefined);
  // No other page asks for it.
  assert.equal(worn("scarlet", "theme", {}, false), undefined);
});

test("a boss's timers: the bars are scaled, no row moves by itself, and a theme's sheet doesn't undo a look", () => {
  const css = ["hud.css", "widgets.css", "theme.css"].flatMap((f) => partsAndBodies(read(f))).filter(([p]) => p.some((x) => x.includes("#timers")));
  for (const [p, b] of css) assert.doesNotMatch(b, /transition|animation|will-change/, p.join());
  assert.match(css.filter(([p]) => p.includes("#timers .fill")).map(([, b]) => b).join(";"), /inset: 0; transform-origin: 0 50%/);
  // More weight than the heaviest rule a theme's sheet has for the same: classes, attributes and what :not() holds.
  const weight = (p) => (p.replace(/"[^"]*"/g, "").match(/\.[a-z][\w-]*|\[[^\]]*\]|:root|:first-child|:last-child/g) || []).length;
  const themes = ["elyos", "asmodian", "daeva", "tier1"].flatMap((t) => partsAndBodies(read(`themes/${t}.css`)).flatMap(([p]) => p)).flatMap((p) => (p.startsWith(":root[data-ornaments") && p.includes(":is(#timers") ? [p.replace(/:is\((#timers[^,]*),.*$/, "$1")] : p.includes("#timers") ? [p] : []));
  assert.ok(themes.length >= 8, themes.join("\n"));
  const most = (of) => Math.max(...themes.filter(of).map(weight));
  const fill = '.widget[data-widget] > #timers[data-look] li.about .fill', card = '.widget[data-widget] > #timers[data-look="ladder"] li';
  assert.match(said(fill), /background: linear-gradient\(90deg, var\(--acc-bar\) 30%, transparent\)/);
  assert.ok(weight(fill) > most((p) => p.includes(".fill")), `${weight(fill)} ${most((p) => p.includes(".fill"))}`);
  assert.match(said(card), /background: none; box-shadow: none/);
  assert.ok(weight(card) > most((p) => !p.includes(".fill")), `${weight(card)} ${most((p) => !p.includes(".fill"))}`);
  // Tier 1's slanted end isn't on a bar that's scaled.
  assert.ok(partsAndBodies(read("themes/tier1.css")).every(([p, b]) => !p.some((x) => x.includes("#timers")) || !b.includes("105deg")));
  // Too narrow for the whole stagger row, neither what it is nor its time is cut.
  for (const [p, what] of [['#timers:not([data-look="tags"]) li.down .name', "flex: none"], ["#timers li.down .left b", "flex: none"], ["#timers li.down .words", "text-overflow: ellipsis"]]) assert.ok(said(p).includes(what), p);
  // The rows' looks are the three hud.js draws.
  const looks = new Set(selectors.flatMap((s) => [...s.matchAll(/#timers\[data-look="(\w+)"\]/g)].map((m) => m[1])));
  assert.deepEqual([...looks].sort(), JSON.parse(read("hud.js").match(/const TIMER_LOOKS = (\[[^\]]*\]);/)[1]).sort());
});

test("the fight's widgets, quiet and bold: whose they are in the accent with Bold, the cast's bar thicker in a frame no taller, and in a quiet death which is you still told", () => {
  const has = (p, what) => assert.ok(said(p).split(";").some((x) => x.trim() === what), `${p}: ${what}`);
  for (const p of [".tf-name", ".dp-title"]) has(p, "color: var(--title)");
  // (What's read at a glance is the words' colour in all three.)
  for (const p of ["#warning-name", "#warning.you #warning-name", "#timers .name", ".cube .what"]) has(p, "color: var(--t0)");
  has(".sg-name", "color: var(--t1)");
  has(".tf-cast", "height: calc(4 * var(--u) + var(--thicker))");
  has(".tf-cast", "margin-block: calc(var(--thicker) / -2)");
  // (After the rule for both thin bars, which has the stagger's as it is.)
  assert.ok(sheet.indexOf(".tf-cast, .tf-stagger {") < sheet.indexOf("\n.tf-cast {"));
  assert.doesNotMatch(said(".tf-stagger"), /--thicker/);
  has('[data-amount="quiet"] .dp-death.you .dp-name', "box-shadow: inset 0 -2px 0 var(--mark)");
});

test("the fight's widgets: every state in the three colours a player can pick, none written out; the target's HP in the HP bars'", () => {
  const bare = (text) => text.replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const part = (f, from, to) => {
    const css = read(f);
    const at = css.indexOf(from);
    const end = to ? css.indexOf(to, at) : css.length;
    assert.ok(at >= 0 && end > at, `${f}: ${from}`);
    return bare(css.slice(css.lastIndexOf("\n", at) + 1, end));
  };
  const theirs = {
    "widgets.css, target frame": part("widgets.css", "- target frame */", "- bars that say how far it is */"),
    "widgets.css, death popup": part("widgets.css", "- the death popup */", "- bare words and numbers */"),
    "widgets.css, the overlay's own": part("widgets.css", "- on the overlay's own page */"),
    "panel.css, target frame": part("panel.css", "- target frame */", "- party cooldowns */"),
    "panel.css, stagger bar": part("panel.css", "/* The stagger bar:", "/* The player bars:"),
    "hud.css": part("hud.css", "- boss warnings */", "- arranging */"),
    ...Object.fromEntries(["deathpopup.css", "attackdirection.css", "target.js", "stagger.js", "enrage.js", "deathpopup.js", "attackdirection.js"].map((f) => [f, bare(read(f))])),
  };
  for (const [where, text] of Object.entries(theirs)) {
    // Dark, pale and grey ones are edges, shadows and glints; one with a hue would be a state's.
    const colours = [
      ...[...text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)].map(([m, h]) => [m, h.length === 3 ? [...h].map((x) => parseInt(x + x, 16)) : [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))]),
      ...[...text.matchAll(/rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/g)].map(([m, ...c]) => [m, c.map(Number)]),
    ];
    for (const [m, c] of colours) assert.ok(Math.max(...c) - Math.min(...c) < 12, `${where}: ${m}`);
    // (@supports asks by a red that's never drawn.)
    assert.doesNotMatch(text.replaceAll("oklch(from red l c h)", ""), /[:, ](red|orange|gold|yellow|green|lime|crimson|tomato)[;, )]/, where);
    // (Every page has them from theme.css: a colour in their place would never show.)
    assert.doesNotMatch(text, /var\(--(ok|warn|bad|hp),/, where);
  }
  const says = (where, rule) => assert.ok(theirs[where].includes(rule), `${where}: ${rule}`);
  says("panel.css, target frame", "#tf-hp-fill { display: block; height: 100%; background: var(--hp); }");
  for (const r of ["#tf-enrage { color: var(--warn); }", "#tf-enrage.soon { color: var(--bad);", "#tf-attacking.you { color: var(--warn);", "#tf-stagger-fill { display: block; height: 100%; background: var(--warn); }", "#tf-stagger-fill.broken { background: var(--ok); }"]) says("panel.css, target frame", r);
  says("panel.css, stagger bar", ".stagger-bar.close .sg-fill { background: var(--bad); }");
  for (const r of ["--warn-c: var(--bad);", "#warning.soon { --warn-c: var(--warn); }", "#warning.you { --warn-c: var(--warn); }", "--cube: var(--star);", ".cube.red { --cube: var(--cube-red); }"]) says("hud.css", r);
  // A warning's and a new cube's glow are made of the same.
  assert.match(theirs["hud.css"], /#warning\.now::after \{[^}]*box-shadow: [^;]*color-mix\(in srgb, var\(--warn-c\) \d+%, transparent\)/);
  assert.match(theirs["widgets.css, the overlay's own"], /\.cube\.new::after \{[^}]*color-mix\(in srgb, var\(--cube\) \d+%, transparent\)/);
  for (const [tone, v] of [["good", "ok"], ["warn", "warn"], ["bad", "bad"]]) says("attackdirection.css", `[data-tone="${tone}"] { --tone: var(--${v}); }`);
});

test("the meter's mode buttons: the fill as their ground and the accent as their line, picked or the theme's; what auto comes to goes on a narrow meter", () => {
  // (--acc is the fill and --mark the accent: theme.js puts a picked colour in either.)
  assert.match(said(":root"), /--acc: var\(--accent-fill\);\s*--mark: var\(--accent\);/);
  const both = said("#float :is(.scope-switch, .view-switch)");
  assert.match(both, /background: linear-gradient\(color-mix\(in srgb, var\(--acc\) \d+%, transparent\) 0 0\), var\(--card\)/);
  assert.match(both, /box-shadow: inset 0 -2px 0 var\(--mark\)/);
  assert.match(said("#float :is(.scope-switch, .view-switch):focus-visible"), /outline: 2px solid var\(--mark\)/);
  // No dot: auto says so.
  assert.doesNotMatch(sheet + read("style.css"), /\.scope-switch\.auto/);
  const narrow = sheet.match(/@container meter \(max-width: 19\.5em\) \{([^]*?)\n\}/)[1];
  assert.match(narrow, /#scope-now \{ display: none; \}/);
  // On a narrower one the clock is gone and not cut, where there's Odyle energy beside it.
  assert.match(sheet, /@container meter \(max-width: 14em\) \{[^@]*#info-time:has\(\+ #info-odyle:not\(\[hidden\], :empty\)\) \{ display: none; \}/);
});

test("in the launcher's fonts what's counted in characters is in the figures' font, and names keep their spaces", () => {
  assert.match(said('[data-font="launcher"][data-row-style="terminal"] .line'), /font-family: var\(--code\)/);
  assert.match(said('[data-font="launcher"][data-row-style="terminal"] .name'), /font-family: var\(--sans\)/);
  assert.match(said('[data-font="launcher"][data-row-style="ledger"] .seg'), /font-family: var\(--code\)/);
  for (const p of ["#boss-name", "#bc-name"]) assert.match(said(p), /word-spacing: normal/, p);
});

test("a sign's shadow isn't cut off by its own mask", () => {
  assert.doesNotMatch(said(".w-i"), /mask|background/);
  assert.match(said(".w-i::before"), /mask: var\(--i\)/);
  assert.match(sheet, /\.widget\[data-glass="clear"\]\) \.w-i \{ filter: drop-shadow/);
  // So a sign's own colour is its colour: a ground would be a square behind it.
  for (const [p, b] of rules) if (p.some((x) => /\.w-i$/.test(x))) assert.doesNotMatch(b, /background: (?!none)/, p.join());
});

test("what moves by itself is only transform and opacity, and nothing blurs what's behind it", () => {
  assert.doesNotMatch(sheet, /backdrop-filter/);
  for (const [, body] of sheet.matchAll(/@keyframes [\w-]+ \{((?:[^{}]*\{[^{}]*\})*)/g))
    for (const [, props] of body.matchAll(/\{([^{}]*)\}/g)) for (const p of props.split(";").map((x) => x.split(":")[0].trim()).filter(Boolean)) assert.ok(["opacity", "transform"].includes(p), p);
});
