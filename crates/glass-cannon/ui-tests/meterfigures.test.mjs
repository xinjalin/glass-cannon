// No figure of the meter runs over its neighbour, whatever it is: how long the amounts can get
// (ui/app.js, ui/rowstyles.js), and that each cell is cut at its own column (ui/style.css,
// ui/rowstyles.css): node crates/glass-cannon/ui-tests/meterfigures.test.mjs (exits non-zero when
// something's wrong).
//
// It was a biggest hit of 18,446,744,073,709,551,584 (a heal of -32 read as unsigned; the meter
// drops those now), written "18446744073710M" over the dps beside it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (f) => readFileSync(new URL(`../ui/${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = read("app.js");
const css = read("style.css");
const rowCss = read("rowstyles.css");

const from = app.indexOf("\n// An amount in seven characters at most"), to = app.indexOf("\nfunction clock(");
assert.ok(from > 0 && to > from, "app.js has no formatters where they were");
const { fmt, fmtCell, fmtRate, fmtCount, fmtPart } = new Function(`${app.slice(from, to)}\nreturn { fmt, fmtCell, fmtRate, fmtCount, fmtPart };`)();

const MINUS_ONE = 18446744073709551615;
// Every size there is, and just under and over each step.
const SIZES = [0, 1, MINUS_ONE, MINUS_ONE - 5000, 1e21, 1e300];
for (let e = 0; e < 21; e++) for (const m of [1, 1.2345, 5, 9.94999, 9.95, 9.99499, 9.995, 9.99949, 9.9995, 9.99994, 9.99995, 9.99999]) SIZES.push(m * 10 ** e);
const NOT = [-1, -5e6, NaN, Infinity, -Infinity, undefined];

// The ledger's rows run with stand-ins (as in ledger.test.mjs), and the tower's.
const element = () => {
  const props = {};
  return { dataset: {}, props, style: { setProperty: (k, v) => (props[k] = v), removeProperty: (k) => delete props[k] } };
};
function drawn(rowStyle, rows, ledger) {
  const errors = [];
  const context = vm.createContext({
    window: { matchMedia: () => ({ matches: false }) },
    document: { documentElement: { dataset: { rowStyle }, classList: { contains: () => false } }, hidden: false },
    performance: { now: () => 0 },
    console: { error: (...a) => errors.push(a.join(" ")) },
  });
  vm.runInContext(`${read("rowstyles.js")}\nthis.styles = RowStyles;`, context);
  const cache = new Map(rows.map((p) => [p.id, { row: element(), dps: element(), share: element(), segs: Array.from({ length: 12 }, element), shown: {} }]));
  const update = (r, key, value, apply) => {
    if (r.shown[key] === value) return;
    r.shown[key] = value;
    apply(value);
  };
  const token = context.styles.before({ children: [] }, cache, rows, "x");
  context.styles.after(token, { enc: { start_us: 1 }, rows, view: "damage", live: true, clock: 60, SEGMENTS: 12, row: (id) => cache.get(id), update, ledger });
  assert.deepEqual(errors, []);
  return rows.map((p) => cache.get(p.id));
}
const outcomes = { casts: 30, crits: 20, back: 25, front: 10, perfect: 5, double: 4, multi: 15, multi_hits: 120, missed: 0 };

const tests = {
  "an amount has seven characters at most, one in a row's cells six, a count five, a part of a whole four"() {
    for (const n of SIZES) {
      for (const [f, most, x = n] of [[fmt, 7], [fmtCell, 6], [fmtRate, 6], [fmtCount, 5, Math.round(n)], [fmtPart, 4]]) assert.ok(f(x).length <= most, `${x}: "${f(x)}" is over ${most}`);
      assert.ok(!/^\d{4,}\.|^\d{4,}[KMBT]/.test(fmt(n)), `${n}: "${fmt(n)}" should be in the next step`);
    }
    assert.deepEqual([999_949, 999_950, 999_994_999, 1e9, 5_432_198_765_432, 999e12].map(fmt), ["999.9K", "1.00M", "999.99M", "1.00B", "5.43T", "999.00T"]);
    assert.deepEqual([318_000, 432_198_765, 999_994_999].map(fmtCell), ["318.0K", "432.2M", "999.9M"]);
  },

  "what no one can have dealt shows as not known, not as a number"() {
    for (const n of [...NOT, 1e15, MINUS_ONE]) for (const f of [fmt, fmtCell, fmtRate, fmtCount]) assert.equal(f(n), "–", `${f.name}(${n})`);
    for (const x of [...NOT, 10, MINUS_ONE]) assert.equal(fmtPart(x), "–", `fmtPart(${x})`);
  },

  "the widgets, the launcher and the analysis write an amount as the meter does"() {
    for (const file of ["panel.js", "shell.js", "analysis.js"]) {
      const [its] = read(file).match(/^function fmt\(n\) \{[\s\S]*?^\}$/m);
      const theirs = new Function(`${its}\nreturn fmt;`)();
      for (const n of [...SIZES, ...NOT]) assert.equal(theirs(n), fmt(n), `${file}: ${n}`);
    }
    // (On the analysis' axes, without a figure's empty places.)
    const page = read("analysis.js");
    const axis = new Function(`${page.match(/^function fmt\(n\) \{[\s\S]*?^\}$/m)[0]}\n${page.match(/^const fmtAxis = .*$/m)[0]}\nreturn fmtAxis;`)();
    assert.deepEqual([0, 50_000, 12_500, 2e6, 3e9, 4e12, 1_250_000].map(axis), ["0", "50K", "12.5K", "2M", "3B", "4T", "1.25M"]);
  },

  "amounts there are read as they always did"() {
    const was = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e4 ? (n / 1e3).toFixed(1) + "K" : Math.round(n).toLocaleString("en-US"));
    for (let n = 0; n < 999_900; n += 37) assert.equal(fmt(n), was(n));
    for (let n = 1e6; n < 999e6; n += 123_457) assert.equal(fmt(n), was(n));
    for (let n = 0; n < 99e6; n += 12_347) assert.equal(fmtCell(n), was(n) === "1000.0K" ? "1.00M" : was(n));
    for (let i = 0; i <= 1000; i++) assert.equal(fmtPart(i / 1000), `${((i / 1000) * 100).toFixed(0)}%`);
    assert.deepEqual([0.5, 9.94, 0].map(fmtRate), ["0.5", "9.9", "0"]);
  },

  "the row's cells are written with them"() {
    const rows = app.slice(app.indexOf("\nfunction drawRows("), app.indexOf("\nfunction toggleRow("));
    assert.match(rows, /update\(r, "cp", p\.combat_power \? fmtCell\(/);
    assert.match(rows, /update\(r, "dps", fmtRate\(/);
    assert.match(rows, /update\(r, "share", fmtPart\(/);
    // (An open row's too: seven characters there touch the column before.)
    for (const [id, of] of [["avg", "s\\.damage / s\\.hits"], ["max", "s\\.max"], ["min", "s\\.min"]]) assert.match(app, new RegExp(`^  ${id}: \\["${id}", \\(s\\) => \\(.* \\? fmtCell\\(${of}\\) : "–"\\), 4\\.4\\],\\r?$`, "m"));
    assert.ok(!/toFixed\(0\)\}%|String\(s\.hits\)/.test(app), "a share or a count written past them");
  },

  "the ledger's figures fit their cells, however large; and a broken one is left out of its column"() {
    const COLUMNS = [["max", 5], ["damage", 5], ["avg", 5], ["hits", 4], ["casts", 4], ["cpm", 4], ["crit", 4], ["landed", 4]];
    const ledger = { look: "bars", columns: COLUMNS.map(([id]) => id) };
    for (const n of SIZES.map(Math.round)) {
      const [r] = drawn("ledger", [{ id: 1, hits: n, damage: n, max_hit: n, outcomes: { ...outcomes, casts: n, crits: n } }], ledger);
      COLUMNS.forEach(([id, most], i) => assert.ok(r.segs[i].dataset.v.length <= most, `${id} of ${n}: "${r.segs[i].dataset.v}"`));
    }
    const [one, broken, two] = drawn("ledger", [150_400, MINUS_ONE, 99_000].map((max_hit, i) => ({ id: i, hits: 50, damage: 1e6, max_hit, outcomes })), ledger);
    assert.deepEqual([one, broken, two].map((r) => [r.segs[0].dataset.v, "best" in r.segs[0].dataset, r.segs[0].props["--v"]]), [["150K", true, "1"], ["", false, "0"], ["99.0K", false, "0.66"]]);
  },

  "the tower's gap has five characters at most"() {
    for (const lead of SIZES) {
      const [, r] = drawn("tower", [{ id: 1, dps: lead }, { id: 2, dps: 0 }]);
      assert.ok((r.share.dataset.towerGap || "").length <= 5, `${lead}: "${r.share.dataset.towerGap}"`);
    }
  },

  "and each cell is cut at its own column, in every row style, so nothing can stand on the next"() {
    const cut = (sheet, selector) => {
      const at = sheet.indexOf(`\n${selector} {`);
      assert.ok(at >= 0, `no rule for ${selector}`);
      assert.match(sheet.slice(at, sheet.indexOf("}", at)), /clip-path: inset\(/, selector);
    };
    cut(css, ".line > :is(.dps, .share)");
    cut(css, ".skill > span:not(:first-child, .skill-figures)");
    cut(rowCss, '[data-row-style="ledger"] :is(.cp, .seg)');
    // (Where one has no clip-path, it's cut another way.)
    for (const m of rowCss.matchAll(/\{[^{}]*clip-path: none;[^{}]*\}/g)) assert.match(m[0], /overflow: clip;/);
    // Combat power beside a name goes out of sight whole, in the two styles with no rule of their
    // own (bars only on a narrow meter).
    const wraps = /\[data-row-style="(blocks|fill)"\] \.who-text \{ flex-wrap: wrap;[^}]*overflow: clip;/g;
    assert.deepEqual([...css.matchAll(wraps)].map((m) => m[1]), ["blocks", "fill"]);
  },
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  try {
    test();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${e.stack}`);
  }
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exitCode = failed ? 1 : 0;
