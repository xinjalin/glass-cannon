// The ledger row style's figures and looks (ui/rowstyles.js), and the columns of an open
// row's skills (ui/app.js): node crates/glass-cannon/ui-tests/ledger.test.mjs (exits
// non-zero on a failure).
//
// The real rowstyles.js is run with stand-in rows, which keep what is written on them. How
// it all looks is for pictures; this holds which figures are written, where, and that the
// ledger as it was before there was a choice is written exactly as it was.

import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = read("../ui/app.js");
const css = read("../ui/rowstyles.css");
const store = read("../src/store.rs");
const listOf = (name) => {
  const m = store.match(new RegExp(`pub const ${name}: \\[&str; \\d+\\] = \\[([^\\]]*)\\]`));
  assert.ok(m, `store.rs has no ${name}`);
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
};
// (Arrays and objects made in another context aren't this one's: compared as text.)
const same = (a, b, why) => assert.equal(JSON.stringify(a), JSON.stringify(b), why);

// ---------------------------------------------------------------- the stand-ins

const element = () => {
  const props = {};
  return { dataset: {}, props, style: { setProperty: (k, v) => (props[k] = v), removeProperty: (k) => delete props[k] } };
};

function meter() {
  const root = { dataset: { rowStyle: "ledger" }, classList: { contains: () => false } };
  const errors = [];
  const context = vm.createContext({
    window: { matchMedia: () => ({ matches: false }) },
    document: { documentElement: root, hidden: false },
    performance: { now: () => 0 },
    console: { error: (...a) => errors.push(a.join(" ")) },
  });
  vm.runInContext(`${read("../ui/rowstyles.js")}\nthis.styles = RowStyles;`, context);
  const cache = new Map();
  const writes = { n: 0 };
  // (As app.js has it.)
  const update = (r, key, value, apply) => {
    if (r.shown[key] === value) return;
    r.shown[key] = value;
    writes.n += 1;
    apply(value);
  };
  const draw = (rows, { view = "damage", clock = 60, ledger } = {}) => {
    for (const p of rows) if (!cache.has(p.id)) cache.set(p.id, { row: element(), dps: element(), segs: Array.from({ length: 12 }, element), shown: {} });
    writes.n = 0;
    const token = context.styles.before({ children: [] }, cache, rows, view);
    assert.ok(token, "the ledger has no entry");
    context.styles.after(token, { rows, view, clock, SEGMENTS: 12, row: (id) => cache.get(id), update, ledger });
    assert.deepEqual(errors, []);
    return writes.n;
  };
  return { draw, row: (id) => cache.get(id) };
}

const outcomes = { casts: 30, crits: 20, back: 25, front: 10, perfect: 5, double: 4, multi: 15, multi_hits: 120, missed: 0 };
const PLAYERS = [
  { id: 1, hits: 50, damage: 2_500_000, max_hit: 150_400, outcomes },
  { id: 2, hits: 40, damage: 1_000_000, max_hit: 99_000, outcomes: { ...outcomes, crits: 20, back: 4, missed: 10 } },
];
const said = (r) => r.segs.map((c) => [c.dataset.k, c.dataset.v]).filter(([k]) => k !== undefined);
const values = (r) => said(r).map(([, v]) => v);
const heads = (r) => said(r).map(([k]) => k);
const USUAL = { look: "table", columns: ["crit", "back", "max"] };

// ---------------------------------------------------------------- the tests

const tests = {
  "the table with its usual three is written as it always was, and nothing more"() {
    for (const ledger of [undefined, USUAL]) {
      const m = meter();
      m.draw(PLAYERS, { ledger });
      same(said(m.row(1)), [["crit", "40%"], ["back", "50%"], ["max", "150K"]]);
      same(said(m.row(2)), [["crit", "50%"], ["back", "10%"], ["max", "99.0K"]]);
      same(m.row(1).segs.map((c) => "best" in c.dataset).slice(0, 3), [false, true, true]);
      same(m.row(2).segs.map((c) => "best" in c.dataset).slice(0, 3), [true, false, false]);
      assert.equal(m.row(1).dps.dataset.k, "dps");
      for (const id of [1, 2]) {
        same(m.row(id).row.dataset, {});
        for (const c of m.row(id).segs) {
          same(c.props, {});
          assert.ok(!("kind" in c.dataset));
        }
      }
      assert.equal(m.draw(PLAYERS, { ledger }), 0, "written again though nothing changed");
    }
  },

  "other figures: in the order chosen, each with its kind and how many there are up to it"() {
    const m = meter();
    m.draw(PLAYERS, { ledger: { look: "table", columns: ["max", "cpm", "landed", "avg"] } });
    same(said(m.row(1)), [["max", "150K"], ["cpm", "30"], ["land", "100%"], ["avg", "50.0K"]]);
    same(values(m.row(2)), ["99.0K", "30", "80%", "25.0K"]);
    assert.equal(m.row(1).row.dataset.figures, "4");
    same(m.row(1).segs.slice(0, 4).map((c) => [c.dataset.kind, c.props["--lg-n"], c.props["--lg-w"]]), [["wide", "0", "1"], ["count", "1", "1"], ["rate", "2", "1"], ["wide", "2", "2"]]);
    // The usual three in another order aren't the usual table.
    m.draw(PLAYERS, { ledger: { look: "table", columns: ["back", "crit", "max"] } });
    assert.equal(m.row(1).row.dataset.figures, "3");
  },

  "a change leaves nothing of the last one behind, whichever way it goes"() {
    const m = meter();
    const clean = meter();
    clean.draw(PLAYERS, { ledger: USUAL });
    const all = (x) => [1, 2].map((id) => [x.row(id).row.dataset, x.row(id).dps.dataset, x.row(id).segs.map((c) => [Object.entries(c.dataset).sort(), c.props])]);
    for (const [view, ledger] of [
      ["damage", { look: "bars", columns: listOf("LEDGER_COLUMNS").slice(0, 8) }],
      ["healing", { look: "sheet", columns: ["hits"] }],
      ["damage", { look: "lines", columns: [] }],
    ]) {
      m.draw(PLAYERS, { view, ledger });
      m.draw(PLAYERS, { ledger: USUAL });
      same(all(m), all(clean));
    }
  },

  "no figures at all is a choice too"() {
    const m = meter();
    m.draw(PLAYERS, { ledger: { look: "table", columns: [] } });
    same(said(m.row(1)), []);
    assert.equal(m.row(1).row.dataset.figures, "0");
  },

  "a fight that doesn't say has empty figures, not 0%"() {
    const m = meter();
    const old = [{ id: 1, hits: 50, damage: 1000, max_hit: 90 }, { id: 2, hits: 10, damage: 10, max_hit: 9, outcomes: { casts: 0, crits: 0, missed: 0 } }];
    m.draw(old, { ledger: { look: "table", columns: ["crit", "landed", "casts", "cpm", "hits"] } });
    same(values(m.row(1)), ["", "", "", "", "50"]);
    same(values(m.row(2)), ["", "", "", "", "10"]);
    assert.ok(!m.row(1).segs.slice(0, 4).some((c) => "best" in c.dataset));
    // Nor casts a minute out of a fight's first moments.
    m.draw(PLAYERS, { clock: 1, ledger: { look: "table", columns: ["cpm"] } });
    same(values(m.row(1)), [""]);
  },

  "healing and damage taken keep their own three, whatever is chosen"() {
    for (const [view, rate, last] of [["healing", "hps", "ticks"], ["taken", "dtps", "hits"]]) {
      for (const ledger of [USUAL, { look: "table", columns: ["perfect", "cpm"] }, { look: "sheet", columns: [] }]) {
        const m = meter();
        m.draw(PLAYERS, { view, ledger });
        same(said(m.row(1)), [["total", "2.50M"], ["max", "150K"], [last, "50"]]);
        assert.equal(m.row(1).dps.dataset.k, rate);
        // (In the table they are laid out as ever.)
        assert.equal(m.row(1).row.dataset.figures, ledger.look === "table" ? undefined : "3");
      }
    }
  },

  "one player alone has no highest"() {
    const m = meter();
    m.draw(PLAYERS.slice(0, 1), { ledger: USUAL });
    assert.ok(!m.row(1).segs.some((c) => "best" in c.dataset));
  },

  "bars: each as long as its figure against the column's highest"() {
    const m = meter();
    m.draw(PLAYERS, { ledger: { look: "bars", columns: ["damage", "back"] } });
    same([1, 2].map((id) => m.row(id).segs.slice(0, 2).map((c) => c.props["--v"])), [["1", "1"], ["0.4", "0.2"]]);
    m.draw(PLAYERS, { ledger: { look: "sheet", columns: ["damage", "back"] } });
    assert.ok(!m.row(1).segs.some((c) => "--v" in c.props));
  },

  "every column the settings offer is one the ledger knows, and no two have one heading"() {
    const ids = listOf("LEDGER_COLUMNS");
    const m = meter();
    m.draw(PLAYERS, { ledger: { look: "table", columns: ids.slice(0, 12) } });
    const first = heads(m.row(1));
    m.draw(PLAYERS, { ledger: { look: "table", columns: ids.slice(12) } });
    const all = [...first, ...heads(m.row(1))];
    assert.equal(all.length, ids.length);
    assert.equal(new Set(all).size, ids.length);
    assert.ok(all.every((h) => h.length <= 5), "a heading wider than its column");
    // An unknown one is passed over.
    m.draw(PLAYERS, { ledger: { look: "table", columns: ["nonsense", "toString", "hits"] } });
    same(heads(m.row(1)), ["hits"]);
  },

  "each look but the table has its rules, all of them for the ledger only"() {
    const [table, ...others] = listOf("LEDGER_LOOKS");
    assert.equal(table, "table");
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const look of others) assert.ok(bare.includes(`[data-ledger="${look}"]`), look);
    same([...new Set([...bare.matchAll(/\[data-ledger="(\w+)"\]/g)].map((x) => x[1]))].sort(), [...others].sort());
    for (const line of bare.split("\n")) if (/\[data-ledger/.test(line) || /\[data-figures/.test(line)) assert.ok(line.includes('[data-row-style="ledger"]'), line);
  },

  "lines: a figure's place is as wide whatever it says, so a row never grows by a line in a fight"() {
    // (The fitted height isn't measured again as the numbers tick: a row that wrapped onto one
    // more line would push the last players out of sight.)
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => l.includes('[data-ledger="lines"]') && l.includes(".seg"));
    const places = rules.filter((l) => /\.seg\[data-kind(="\w+")?\] \{/.test(l)).map((l) => l.match(/grid-template-columns: auto (calc\([^)]*\));/)?.[1]);
    assert.equal(places.length, 2);
    assert.ok(places.every(Boolean), "a place that isn't one width");
    assert.ok(!rules.some((l) => /min-width|max-content/.test(l)), "a place that grows with its figure");
    // Nor is the highest's wider for being bold: ch is of the cell's own weight.
    assert.ok(rules.some((l) => /\.seg\[data-best\] \{[^}]*font-weight: inherit;/.test(l)));
    assert.ok(rules.some((l) => /\.seg\[data-best\]::after \{ font-weight: 700; \}/.test(l)));
  },

  // ------------------------------------------------------------ app.js

  "the look is on the page only with the ledger, and only when it isn't the table"() {
    const cut = [/\nconst ledgerOf = [^\n]+\n/, /\nconst SKILL_FIGURES = [^\n]+\n/, /\nlet columnsShown = null;\nfunction restyle[\s\S]*?\n\}\n/].map((p) => {
      const m = app.match(p);
      assert.ok(m, `app.js has no ${p}`);
      return m[0];
    });
    const root = { dataset: {} };
    let cleared = 0;
    const restyle = new Function("document", "applyAppearance", "rowStyles", "$", "rowCache", `let editing = false;${cut.join("")}return restyle;`)(
      { documentElement: root },
      // (As theme.js has it: glass.test.mjs holds that.)
      (a) => {
        root.dataset.rowStyle = a.row_style;
        if (a.row_style === "ledger") root.dataset.ledger = a.ledger_look || "table";
        else delete root.dataset.ledger;
      },
      { switched: (a, b) => a === "ledger" || b === "ledger" },
      () => ({ replaceChildren: () => (cleared += 1) }),
      { clear: () => {} },
    );
    const usual = { ledger_look: "table", ledger_columns: ["crit", "back", "max"], skill_columns: ["damage", "share", "hits"] };
    assert.equal(restyle({ row_style: "blocks" }), false);
    // The app saying the defaults is no change, nor is a ledger look while blocks are on.
    assert.equal(restyle({ row_style: "blocks", ...usual }), false);
    assert.equal(restyle({ row_style: "blocks", ...usual, ledger_look: "bars", ledger_columns: [] }), false);
    assert.ok(!("ledger" in root.dataset));
    // To the ledger: its rows made again.
    assert.equal(restyle({ row_style: "ledger", ...usual }), true);
    assert.equal(cleared, 1);
    assert.ok(!("ledger" in root.dataset));
    // Another look, other columns, other skill columns: drawn again, the rows kept.
    assert.equal(restyle({ row_style: "ledger", ...usual, ledger_look: "lines" }), true);
    assert.equal(root.dataset.ledger, "lines");
    assert.equal(restyle({ row_style: "ledger", ...usual, ledger_look: "lines", ledger_columns: ["hits"] }), true);
    assert.equal(restyle({ row_style: "ledger", ...usual, ledger_look: "lines", ledger_columns: ["hits"] }), false);
    assert.equal(restyle({ row_style: "ledger", ...usual, ledger_look: "lines", ledger_columns: ["hits"], skill_columns: [] }), true);
    assert.equal(cleared, 1);
    // And away again.
    assert.equal(restyle({ row_style: "fill", ...usual, ledger_look: "lines" }), true);
    assert.ok(!("ledger" in root.dataset));
  },

  "an open row's columns: the usual three unless chosen, and no rates where there are none"() {
    const cut = app.match(/\nconst SKILL_FIGURES = [\s\S]*?\nfunction skillColumns\(\) \{[\s\S]*?\n\}\n/);
    assert.ok(cut, "app.js has no skillColumns");
    const make = (chosen, view) => new Function("lastView", "rowView", "fmt", "fmtCell", `${app.match(/\nconst fmtCount = [^\n]+\nconst fmtPart = [^\n]+\n/)[0]}${cut[0]}return { columns: skillColumns(), all: SKILL_COLUMNS };`)({ appearance: chosen === undefined ? {} : { skill_columns: chosen } }, () => view, String, String);
    const columns = (...a) => make(...a).columns;
    same(columns(undefined, "damage"), ["damage", "share", "hits"]);
    same(columns(["crit", "nonsense", "max"], "damage"), ["crit", "max"]);
    same(columns([], "damage"), []);
    same(columns(["crit", "max", "back"], "healing"), ["max"]);
    same(columns(["crit", "back"], "taken"), ["damage", "share", "hits"]);
    same(columns([], "taken"), []);
    const { all } = make(undefined, "damage");
    same(Object.keys(all).sort(), listOf("SKILL_COLUMNS").sort());
    // What each says, of a skill that has it all and of one from before it was kept.
    const s = { damage: 1000, share: 0.255, hits: 10, max: 300, min: 20, outcomes: { crits: 3, back: 5, front: 2, perfect: 1, double: 0 } };
    same(["damage", "share", "hits", "crit", "back", "front", "perfect", "double", "avg", "max", "min"].map((id) => all[id][1](s)), ["1000", "25.5", "10", "30%", "50%", "20%", "10%", "0%", "100", "300", "20"]);
    assert.equal(all.crit[1]({ hits: 10, outcomes: { crits: 0, back: 0, missed: 1 } }), "–");
    same(["crit", "avg", "min"].map((id) => all[id][1]({ damage: 0, share: 0, hits: 0 })), ["–", "–", "–"]);
  },

  "no look has figures in a font the player didn't choose"() {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+\{[^{}]*\}/g).filter((r) => r.includes('"ledger"') && r.includes("font-family"));
    assert.ok(rules.some((r) => r.includes('[data-ledger="sheet"]') && r.includes("tabular-nums")));
    for (const r of rules) assert.match(r, /font-family: var\(--code\);/);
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
