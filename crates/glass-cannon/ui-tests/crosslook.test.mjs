// What only shows with the launcher's pages beside each other: one word and one way for the same
// thing on all of them, and what a sheet has to say so that nothing's cut (a column, or the
// keyboard's ring in a box that clips). node crosslook.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const UI = join(import.meta.dirname, "../ui");
const read = (f) => readFileSync(join(UI, f), "utf8").replaceAll("\r\n", "\n");
const css = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, "");
// The body of the rule with this selector, anywhere in the sheet.
const rule = (f, selector) => {
  const at = css(f).indexOf(`${selector} {`);
  assert.ok(at >= 0, `${f} has no rule ${selector}`);
  return css(f).slice(at + selector.length + 2).split("}")[0].trim();
};

let failed = 0;
const tests = {
  "whether the overlay warns of a cast is On or Off on both pages that set it"() {
    assert.match(read("analysis.js"), /const ALERTS = \[\["auto", null, "Auto"\], \["always", true, "On"\], \["never", false, "Off"\]\];/);
    assert.match(read("bosscasts.js"), /\[\[null, "Auto"\], \[true, "On"\], \[false, "Off"\]\]/);
  },

  "when the widgets and the meter go: the same words in Settings as on the Widgets page"() {
    const settings = read("settings.html");
    for (const which of ["fade-choice", "meter-fade"]) assert.match(settings, new RegExp(`data-${which}="0"[^>]*>Never</button>`));
    assert.match(read("shell.html"), />Never</);
  },

  "a site's sign stands before its name"() {
    for (const f of readdirSync(UI).filter((f) => f.endsWith(".html"))) for (const [tag] of read(f).matchAll(/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*i-out(?:(?!<\/button>)[\s\S])*<\/button>/g)) assert.match(tag, /^<button\b[^>]*>\s*<span class="gk-i i-out/, `${f}: ${tag}`);
  },

  "a class has one name: a site's own word for it is turned in one place"() {
    assert.match(read("panel.js"), /const CLASS_WORDS = \{ Spiritmaster: "Elementalist", Fighter: "Brawler" \};/);
    for (const f of readdirSync(UI).filter((f) => f.endsWith(".js") && f !== "panel.js")) assert.ok(!/Spiritmaster|"Fighter"/.test(read(f)), f);
  },

  "a page that waits for the app has its title from the start"() {
    for (const [f, name] of Object.entries({ "analysis.html": "Analysis", "history.html": "History", "attempts.html": "Attempts", "battles.html": "Battles", "legions.html": "Legions", "market.html": "Market", "collection.html": "Collection", "checklist.html": "Checklist", "arcana.html": "Arcana", "settings.html": "Settings" })) assert.match(read(f), new RegExp(`<h[12][^>]*class="gk-title"[^>]*>${name}</h[12]>`), f);
  },

  "in a box that clips, the keyboard's ring is inside what has it"() {
    for (const [f, selector] of [
      ["analysis.css", "html.in-shell .an-players > .gk-cell:focus-visible"],
      ["checklist.css", "html.in-shell .cq-character:focus-visible"],
      ["inspect.css", "html.in-shell :is(.in-fav-list, .cmp-chips, .in-sub) :focus-visible"],
      ["barsettings.css", "html.kit.in-shell #bs :is(button, summary, [tabindex]):not(.gk-swatch):focus-visible"],
    ]) assert.equal(rule(f, selector), "outline-offset: -2px;", f);
    assert.match(rule("market.css", "html.in-shell .mk-chart svg:focus-visible"), /^outline: 2px solid var\(--acc2\)/, "and the chart's is as strong as any other");
  },

  "Analysis: the players' table is narrow before it's wider than its panel, and two stand beside each other only with room"() {
    const sheet = css("analysis.css");
    assert.match(sheet, /@container view \(max-width: 73rem\) \{\s*html\.in-shell \.an-t-players/);
    assert.ok(!/@container view \((?:min|max)-width: 64rem\)/.test(sheet));
    assert.equal(sheet.match(/@container view \(max-width: 66rem\)/g).length, 2);
    assert.equal(sheet.match(/@container view \(min-width: 66rem\)/g).length, 2);
    assert.match(sheet, /\.an-t-players \.an-bar \{ display: none; \}/);
  },

  "a link's own padding leaves no gap before a full stop"() {
    assert.match(rule("pagekit.css", "html.kit .gk-link"), /^margin: 0 -2px; padding: 0 2px;/);
    assert.match(rule("shellpages.css", ".link"), /^margin: 0 -2px; padding: 0 2px;/);
  },
};
for (const [name, fn] of Object.entries(tests)) {
  try {
    fn();
    console.log(`ok ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}\n${e.message}`);
  }
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
