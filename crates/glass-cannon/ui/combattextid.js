// Which area of the combat text this page is (combattext.html?area=…, and its settings
// panel's): its widget's name, for the overlay ("dealt" is "combat-text", the others
// "combat-text-<area>"). Loaded before panel.js.
const AREAS = ["dealt", "taken", "healed", "heals"];
const AREA = AREAS.includes(new URLSearchParams(location.search).get("area")) ? new URLSearchParams(location.search).get("area") : "dealt";
const AREA_WIDGET = AREA === "dealt" ? "combat-text" : `combat-text-${AREA}`;
if (document.body.dataset.panel === "combat-text") document.body.dataset.panel = AREA_WIDGET;
// What each area is, in words.
const AREA_LABELS = { dealt: "damage dealt", taken: "damage taken", healed: "healing received", heals: "healing done" };
// The page is bigger than the widget's box by its bleed all round (?bleed=, from the
// overlay), so a number's arc and a crit's pop can pass the box's edge.
document.documentElement.style.setProperty("--bleed", `${Math.max(0, Number(new URLSearchParams(location.search).get("bleed")) || 0)}px`);
