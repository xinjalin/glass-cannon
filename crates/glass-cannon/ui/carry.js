// Where a page is, carried from the launcher to a window of the page's own (popout.html) and
// back: which tab, whose character, what was searched for. The pages keep that in their
// window's sessionStorage, for when the launcher lets their frame go and makes it anew. But
// that's one window's: another has its own, so what's a page's goes along when it moves.
//
//   GCCarry.KEYS               each page's keys. One left out here is a place that's lost as
//                              the page moves (carry.test.mjs goes through the pages for them)
//   GCCarry.take(page)         those that are there now, { key: value }
//   GCCarry.put(page, carried) in this window's, before the page is made. The page's other keys
//                              are taken out: it isn't to find an older place of its own. With
//                              nothing given, nothing is changed
//
// What's in localStorage is every window's already, and what the app keeps (which fight, which
// character an Inspect is on) it carries by itself. Loaded by shell.html and popout.html.

const GCCarry = (() => {
  const KEYS = {
    analysis: ["analysis-tab", "analysis-skill-columns", "analysis-crit-columns", "analysis-buffs", "analysis-boss"],
    history: ["history-tab", "history-compared", "history-picked"],
    attempts: ["attempts-character"],
    bosscasts: ["boss-casts-search"],
    inspect: ["inspect-kept", "inspect-beside", "inspect-given", "inspect-compare-view"],
    arcana: ["arcana-class"],
    collection: ["collection-search"],
    checklist: ["checklist-character"],
    petmap: ["map.picked"],
    legions: ["legions-at"],
    battles: ["battles-at"],
    market: ["market-kept"],
    blackmarket: ["black-market-character"],
    settings: [],
  };
  return {
    KEYS,
    take(page) {
      const out = {};
      for (const key of KEYS[page] || []) {
        try {
          const value = sessionStorage.getItem(key);
          if (value !== null) out[key] = value;
        } catch {
          // It stays behind, then.
        }
      }
      return out;
    },
    put(page, carried) {
      if (!carried || !Object.keys(carried).length) return;
      for (const key of KEYS[page] || []) {
        try {
          if (typeof carried[key] === "string") sessionStorage.setItem(key, carried[key]);
          else sessionStorage.removeItem(key);
        } catch {
          // The page opens as it would for the first time, then.
        }
      }
    },
  };
})();
if (typeof module === "object" && module.exports) module.exports = GCCarry;
