// What a launcher look comes to: the scene chosen in the Themes page and the colours you
// changed in it, as the scene's engine takes them (scene.js), and as the launcher's pages
// do (theme.js's applyAppearance). No page, no app, nothing drawn: skin.js and themes.js
// use it, and ui-tests/looks.test.mjs runs it without a browser. Loaded after theme.js,
// whose isHexColor, readable and inkOn it uses.
//
// A look, as it's saved (settings.json's launcher_look, src/launcherlook.rs, whose first
// values are DEFAULT's):
//   { scene, presets: { scene: the preset it has, or had last }, styles: { artwork, colour,
//     pond }, scale, motion, crest, emblem (a guild's preset's: house() below), colours: {
//     preset: [a colour of yours or null, one for each of its palette] } }
// (with presets["<scene>-before"] while the scene has a preset with a tile of its own: APART)
// and a change to one: any of { scene, preset (the scene's), style (of the scene's own
// kind), scale, motion, crest, emblem, colours (the preset's; null: its own again) }.
// `scenes` is GCScene.list() throughout.

const GCLooks = (() => {
  // The scene that isn't the engine's: still, drawn by the page, in the overlay's colours.
  const MATCH = "overlay";
  const DEFAULT = Object.freeze({
    scene: "flare",
    presets: {},
    // (The pond's is its own: its scales and fins are finer than Dither's cells. A look from
    // before it had one has none, and settle gives it this.)
    styles: { artwork: "clean", colour: "dither", pond: "clean" },
    scale: "fine",
    motion: "full",
    // (A guild's crest on Home, and its emblem by the app's name.)
    crest: true,
    emblem: true,
    colours: {},
  });
  const STYLES = ["dither", "clean"];
  const SCALES = ["fine", "medium", "chunky"];
  const MOTIONS = ["full", "subtle", "still"];

  const parts = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const hexOf = (rgb) => "#" + rgb.map((v) => Math.min(255, Math.max(0, Math.round(v))).toString(16).padStart(2, "0")).join("");
  const toLinear = (v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const fromLinear = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  // How light a colour is, 0 to 1 (WCAG's relative luminance), and the contrast of two.
  const luminance = (hex) => {
    const [r, g, b] = parts(hex).map(toLinear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };

  // The ground of the pages and most of what's behind the text: never lighter than this
  // (about #1c1c1c), or white text on it wouldn't read. The darkest colour of every palette
  // as it comes is well under it. Darkened in its own hue.
  const GROUND_MOST = 0.0116;
  function ground(hex) {
    const l = luminance(hex);
    if (l <= GROUND_MOST) return hex.toLowerCase();
    // (A hair under, so that rounding to whole steps never leaves it over.)
    return hexOf(parts(hex).map((v) => fromLinear((toLinear(v) * GROUND_MOST * 0.97) / l)));
  }

  // A colour taken towards white until it's this light: `least` as luminance.
  function lifted(hex, least) {
    let c = parts(hex);
    for (let i = 0; i < 40 && luminance(hexOf(c)) < least; i++) c = c.map((v) => v + (255 - v) * 0.06);
    return hexOf(c);
  }

  // A fill made to carry small text: the mid tones between what dark and light ink read on
  // are taken a little lighter (Cinder's, as the engine gives it, came to 4.2 to 1).
  function fillable(hex) {
    let c = hex;
    for (let i = 0; i < 12 && contrast(c, inkOn(c)) < 4.6; i++) c = hexOf(parts(c).map((v) => v + (255 - v) * 0.05));
    return c;
  }

  // Which of the three styles kept a scene goes by.
  const styleKind = (scene) => (scene && scene.kind === "artwork" ? "artwork" : scene && scene.id === "pond" ? "pond" : "colour");
  const sceneOf = (look, scenes) => scenes.find((s) => s.id === look.scene) || null;
  // The preset a scene has in this look, or would: the one it had last, else its first.
  function presetOf(look, scene) {
    if (!scene || !scene.presets || !scene.presets.length) return null;
    return scene.presets.find((p) => p.id === look.presets[scene.id]) || scene.presets[0];
  }
  // The presets with a tile of their own in the Themes page, and each one's scene. The one the
  // scene had before is kept beside it, so that the scene's own tile goes back to that, in another
  // day's launcher too.
  const APART = { tier1: "horizon" };
  const beforeOf = (scene) => `${scene.id}-before`;
  // The scene's preset from before the one with a tile of its own, or nothing.
  const presetBefore = (look, scene) => scene.presets.find((p) => p.id === look.presets[beforeOf(scene)] && APART[p.id] !== scene.id);

  // A saved look made whole for the scenes there are: what isn't there, or isn't a choice,
  // is as at first.
  function settle(saved, scenes) {
    const l = saved && typeof saved === "object" ? saved : {};
    const one = (v, of, or) => (of.includes(v) ? v : or);
    const styles = l.styles || {};
    const presets = {};
    const colours = {};
    for (const s of scenes) {
      const p = l.presets && l.presets[s.id];
      if (s.presets && s.presets.some((q) => q.id === p)) presets[s.id] = p;
      for (const q of s.presets || []) {
        const own = l.colours && l.colours[q.id];
        if (!Array.isArray(own)) continue;
        const kept = q.colours.map((c, i) => (isHexColor(own[i]) && own[i].toLowerCase() !== c ? own[i].toLowerCase() : null));
        if (kept.some(Boolean)) colours[q.id] = kept;
      }
      // Colours of yours in a preset and no word of which was chosen: saved when the scene had
      // only that one (the pond's "koi"), so it's still that one, whatever comes first now.
      const [first] = s.presets || [];
      const mine = first && !presets[s.id] && !colours[first.id] && s.presets.find((q) => colours[q.id]);
      if (mine) presets[s.id] = mine.id;
      const was = APART[presets[s.id]] === s.id && presetBefore({ presets: l.presets || {} }, s);
      if (was) presets[beforeOf(s)] = was.id;
    }
    return {
      scene: l.scene === MATCH ? MATCH : [l.scene, DEFAULT.scene].find((id) => scenes.some((s) => s.id === id)) || MATCH,
      presets,
      styles: Object.fromEntries(Object.entries(DEFAULT.styles).map(([kind, first]) => [kind, one(styles[kind], STYLES, first)])),
      scale: one(l.scale, SCALES, DEFAULT.scale),
      motion: one(l.motion, MOTIONS, DEFAULT.motion),
      crest: one(l.crest, [true, false], DEFAULT.crest),
      emblem: one(l.emblem, [true, false], DEFAULT.emblem),
      colours,
    };
  }

  // The look after a change.
  function changed(look, change, scenes) {
    const l = { ...look, presets: { ...look.presets }, styles: { ...look.styles }, colours: { ...look.colours } };
    if (change.scene !== undefined) l.scene = change.scene;
    const scene = sceneOf(l, scenes);
    if (change.preset !== undefined && scene) {
      const was = presetOf(l, scene);
      if (was && APART[was.id] !== scene.id) l.presets[beforeOf(scene)] = was.id;
      l.presets[scene.id] = change.preset;
    }
    if (change.style !== undefined) l.styles[styleKind(scene)] = change.style;
    if (change.scale !== undefined) l.scale = change.scale;
    if (change.motion !== undefined) l.motion = change.motion;
    if (change.crest !== undefined) l.crest = change.crest;
    if (change.emblem !== undefined) l.emblem = change.emblem;
    const preset = presetOf(l, scene);
    if (change.colours !== undefined && preset) l.colours[preset.id] = change.colours;
    return settle(l, scenes);
  }

  // The look to save, over the one last saved (`kept`): what a newer version put there and
  // this one has no such scene or preset for stays in it, so opening an older version, or
  // changing something in it, loses nothing.
  function saving(kept, look, scenes) {
    const k = kept && typeof kept === "object" ? kept : {};
    const known = (id) => id === MATCH || scenes.some((s) => s.id === id);
    const mine = new Set(scenes.flatMap((s) => (s.presets || []).map((p) => p.id)));
    const others = (o, own) => Object.fromEntries(Object.entries(o || {}).filter(([id]) => !own(id)));
    return {
      ...look,
      scene: typeof k.scene === "string" && !known(k.scene) && look.scene === settle(k, scenes).scene ? k.scene : look.scene,
      presets: { ...others(k.presets, (id) => known(id.replace(/-before$/, ""))), ...look.presets },
      colours: { ...others(k.colours, (id) => mine.has(id)), ...look.colours },
    };
  }

  // A preset's palette with your colours in it: as picked (the pickers show these), and as
  // drawn (the ground darkened where it has to be; `held` says that it was).
  function palette(look, preset) {
    const own = look.colours[preset.id] || [];
    const picked = preset.colours.map((c, i) => own[i] || c);
    const drawn = [...picked];
    drawn[4] = ground(picked[4]);
    return { picked, drawn, held: drawn[4] !== picked[4], changed: own.some(Boolean) };
  }
  // The house whose ornaments the launcher wears in this look (themes/<house>-launcher.css), or
  // null: a preset that's a guild's own, or one of Atreia's three. Its crest on Home and its emblem by the app's
  // name can each be left out (the look's crest and emblem, kept whatever scene is on).
  const HOUSES = new Set(["tier1", "elyos", "asmodian", "daeva"]);
  function house(look, scenes) {
    const preset = presetOf(look, sceneOf(look, scenes));
    return preset && HOUSES.has(preset.id) ? preset.id : null;
  }
  // The preset's colours with one of them picked.
  const picking = (look, preset, index, hex) => preset.colours.map((_, i) => (i === index ? hex : (look.colours[preset.id] || [])[i] || null));

  // The look as the engine's options. `still`: the PC asks for no motion.
  function engineOptions(look, scenes, still) {
    const scene = sceneOf(look, scenes);
    // (Its own flat scene, which lets go of what the last one held: the page draws.)
    if (!scene) return { scene: "none", motion: "still" };
    const preset = presetOf(look, scene);
    const out = { scene: scene.id, style: look.styles[styleKind(scene)], scale: look.scale, motion: still ? "still" : look.motion };
    if (preset) {
      out.preset = preset.id;
      const { drawn } = palette(look, preset);
      out.colours = { [preset.id]: drawn.map((c, i) => (c === preset.colours[i] ? null : c)) };
    }
    return out;
  }

  // Whether what's behind the text is light enough for the stronger scrims and glass of every
  // page but Home (shell.css's .bright; Home's one glass does for all). By measuring: these are
  // the scenes where the small text over the plain scrims came under 4.7 to 1.
  // (Atreia's sky is all but white in the middle, for all its presets: like any artwork, it goes by
  // this list and not by a palette.)
  const BRIGHT = new Set(["cranes", "deer", "koilotus", "tiger", "wisteria", "atreia", "flare", "maelstrom", "prism"]);
  // The scenes whose palette fills the window; in the others its two lightest colours are
  // only a band across the upper middle.
  const FILLS = new Set(["current", "pond"]);
  function bright(look, scenes) {
    const scene = sceneOf(look, scenes);
    if (!scene) return false;
    const preset = presetOf(look, scene);
    if (!preset || scene.kind === "artwork") return BRIGHT.has(scene.id);
    const l = palette(look, preset).drawn.map(luminance);
    return l[0] > (FILLS.has(scene.id) ? 0.3 : 0.62) || l[2] > 0.3 || l[3] > 0.12;
  }

  // ---- the overlay's colours, for the scene that matches it

  // The ground under the pages of a scene without a palette.
  const NIGHT = "#07080f";
  // What theme.css and window.css make of each theme: its accent, its numbers, its fills
  // and its windows' ground. (The test holds them to those files.) A light theme lends its
  // dark sister's: the launcher's text is always light.
  const THEMES = {
    night: ["#c397d8", "#fcb2b4", "#c397d8", "#101317"],
    rose: ["#f2a8a4", "#f7cdbb", "#f2a8a4", "#101317"],
    lavender: ["#c8b4f7", "#e4d9ff", "#c8b4f7", "#101317"],
    mint: ["#94dcb9", "#cff2e0", "#94dcb9", "#101317"],
    sky: ["#95caf3", "#d1e7fb", "#95caf3", "#101317"],
    amber: ["#f1c073", "#f8ddb1", "#f1c073", "#101317"],
    mono: ["#dcdcdc", "#ffffff", "#dcdcdc", "#101317"],
    seafoam: ["#aee7d2", "#9fc3dd", "#aee7d2", "#0c1821"],
    scarlet: ["#ff4d3d", "#ecded5", "#ff311f", "#191716"],
    teal: ["#aec3b0", "#8fbccb", "#124559", "#01161e"],
    indigo: ["#e4d9ff", "#fafaff", "#e4d9ff", "#1e2749"],
    tier1: ["#e9bf55", "#7fc4ff", "#e0b043", "#070b18"],
    elyos: ["#f0dca6", "#86e6ea", "#eedba8", "#061b24"],
    asmodian: ["#bda9ff", "#ffa0e6", "#6f42dc", "#0b0616"],
    daeva: ["#f3d8e0", "#b3cfff", "#d6def5", "#0d1122"],
  };
  // Tier 1 is two hues, gold and blue: its labels are its numbers' crystal blue, the light on its
  // ground a deeper one (gold thinned over midnight goes brown), and the text on its gold is its
  // own midnight (theme.css's --ink). So are Atreia's factions: pearl and the sky's teal, enamel and
  // magenta; and Daeva, neither's or both's: pearl and dawn blue.
  const TWO_HUES = {
    tier1: { label: THEMES.tier1[1], glow: "#2f7fe0", ink: "#0a1022" },
    elyos: { label: THEMES.elyos[1], glow: "#3a8aa6", ink: "#0b2a34" },
    asmodian: { label: THEMES.asmodian[1], glow: "#6f42dc", ink: "#ffffff" },
    daeva: { label: THEMES.daeva[1], glow: "#5f6fb4", ink: "#171b2e" },
  };
  const DARK_SISTER = { "seafoam-light": "seafoam" };

  // The overlay's appearance as the matching scene has it: a dark theme, whatever was
  // chosen, and a ground that light text reads on.
  function matching(saved) {
    const own = (c) => (isHexColor(c) ? c : null);
    const theme = DARK_SISTER[saved.theme] || (isHexColor(saved.theme) || THEMES[saved.theme] ? saved.theme : "night");
    return {
      ...saved,
      theme,
      backdrop: "tinted",
      background_color: ground(own(saved.background_color) || (isHexColor(theme) ? THEMES.night[3] : THEMES[theme][3])),
      text_color: own(saved.text_color) ? readable(saved.text_color) : "theme",
    };
  }

  // A look's three colours: acc (fills, selected edges, the logo), acc2 (labels, focus) and
  // base (the ground), and `ink`, the text on acc. `accents`: the engine's own for its
  // scene ({ acc, acc2 }), not used by the scene that matches the overlay. That one has `glow`
  // too, the light on its ground.
  function colours(look, scenes, accents, saved) {
    const scene = sceneOf(look, scenes);
    if (!scene) {
      const m = matching(saved);
      const t = isHexColor(m.theme) ? [readable(m.theme), null, m.theme] : THEMES[m.theme];
      // (A dark fill, as teal's, would leave the logo and the selected edges unseen.)
      const ownFill = isHexColor(m.fill_color);
      const fill = ownFill ? m.fill_color : t[2];
      const acc = fillable(luminance(fill) < 0.12 ? readable(fill) : fill);
      const two = TWO_HUES[m.theme] || {};
      const acc2 = readable(isHexColor(m.accent_color) ? m.accent_color : two.label || t[0]);
      // (On a fill of the player's own, what goes with the theme's gold doesn't.)
      return { acc, acc2, base: m.background_color, ink: (!ownFill && two.ink) || inkOn(acc), glow: (!ownFill && two.glow) || acc };
    }
    const preset = presetOf(look, scene);
    const acc = fillable(accents.acc);
    return { acc, acc2: accents.acc2, base: preset ? palette(look, preset).drawn[4] : NIGHT, ink: inkOn(acc) };
  }
  // The appearance the launcher's pages are given in place of the saved one: the saved one
  // with everything that's a colour or a glass from the scene. The player's font, its size
  // and the class colours stay, and so does all that only the meter goes by. White text,
  // which theme.js dims for hints by itself.
  // Headings and links are acc2; numbers are acc, light enough to be small text.
  const NUMBER_LEAST = 0.47;
  function pageAppearance(saved, look, scenes, c) {
    if (!sceneOf(look, scenes)) return matching(saved);
    return {
      ...saved,
      theme: "night",
      backdrop: "tinted",
      background_color: c.base,
      accent_color: c.acc2,
      number_color: lifted(c.acc, NUMBER_LEAST),
      line_color: "#ffffff",
      fill_color: c.acc,
      text_color: "#ffffff",
      text_opacity: 100,
      text_edge: "theme",
      edge_color: "#000000",
    };
  }

  // ---- the tiles

  // The pond's tile: a lily pad and the preset's first two fish seen from above, a bright one with
  // light along its back, a light one with bright patches. (What matters lies in the middle
  // band: the scene's own tile is wide and low.)
  function koiTile(c, [first = 1, second = 0] = []) {
    const koi = (bright, at) => {
      const own = bright ? c[1] : c[0];
      const skin = bright
        ? `<path d="M10-1C-2-2-10-1-22 0" fill="none" stroke="${c[0]}" stroke-width="2.4" stroke-linecap="round" opacity=".55"/>`
        : `<g fill="${c[1]}"><ellipse cx="19" cy="0" rx="6.5" ry="5.5"/><ellipse cx="0" cy="-2" rx="7.5" ry="6.5"/><ellipse cx="-15" cy="1" rx="4.5" ry="3"/></g>`;
      return `<g transform="${at}"><g fill="${own}"><path d="M13-7C9-17 1-20-4-18C0-14 1-10 3-7zM13 7C9 17 1 20-4 18C0 14 1 10 3 7zM-20-2C-28-5-34-11-42-12C-38-4-37 3-41 11C-33 9-27 5-20 2z" opacity=".72"/>`
        + `<path d="M30 0C29-7 20-10 8-10C-4-10-14-4-24-2V2C-14 4-4 10 8 10C20 10 29 7 30 0z"/></g>${skin}<g fill="${c[4]}"><circle cx="22" cy="-6.6" r="1.3"/><circle cx="22" cy="6.6" r="1.3"/></g></g>`;
    };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 84"><path d="M108 17L122 9A17 17 0 1 1 117 3z" fill="${c[2]}"/>${koi(first, "translate(42 38) rotate(14)")}${koi(second, "translate(86 53) rotate(158) scale(.8)")}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }
  // The tile of a pond's preset that has fish of its own, as the engine tells what's on it (its
  // `tile`): up to three koi, with long fins where theirs are, and one thing that floats. A colour
  // there is the number of one of the palette's, a fixed "#rrggbb", or [one, another, how far from
  // the one to the other].
  const mixedInk = (say, c) => {
    if (!Array.isArray(say)) return typeof say === "number" ? c[say] : say;
    const [a, b] = [mixedInk(say[0], c), mixedInk(say[1], c)].map(parts);
    return hexOf(a.map((v, i) => v + (b[i] - v) * say[2]));
  };
  const SIGNS = {
    pad: "M96 16L112 6A18 18 0 1 1 106 0z",
    moon: "M92 14a15 15 0 1 0 30 0a15 15 0 1 0-30 0z",
    ginkgo: "M94 30L100 19C93 16 90 8 93 2C99 0 104 4 105 9C107 4 113 3 117 7C117 14 111 19 102 20L96 31z",
    maple: "M104 30L103 22L93 25L96 19L87 14L95 12L93 5L100 9L105-3L109 9L117 6L114 13L122 16L113 20L115 26L106 22L106 30z",
    blossom: "M104 12C98 4 101-2 104 1C107-2 110 4 104 12C112 6 119 9 116 12C119 15 112 18 104 12C110 20 107 26 104 23C101 26 98 20 104 12C96 18 89 15 92 12C89 9 96 6 104 12z",
  };
  const PLACES = [["translate(72 40) rotate(-16) scale(1.12)"], ["translate(48 24) rotate(166) scale(.86)", "translate(74 60) rotate(-14) scale(.86)"], ["translate(62 16) rotate(-10) scale(.66)", "translate(72 42) rotate(-10) scale(.66)", "translate(62 68) rotate(-10) scale(.66)"]];
  function schoolTile(c, { fish, sign }) {
    const koi = ({ body, fin, mark, long }, at) => {
      const tail = long
        ? "M-20-3C-34-14-46-16-62-10C-52-6-42-3-22 1zM-20-2C-36 0-46 12-66 10C-52 20-34 16-20 3zM-20 0C-30 8-34 20-46 28C-30 26-22 14-18 2z"
        : "M-20-2C-28-5-34-11-42-12C-38-4-37 3-41 11C-33 9-27 5-20 2z";
      return `<g transform="${at}"><path d="M13-7C9-17 1-22-9-22C-3-15 1-10 3-7zM13 7C9 17 1 22-9 22C-3 15 1 10 3 7z${tail}" fill="${mixedInk(fin, c)}" opacity=".72"/>`
        + `<path d="M30 0C29-7 20-10 8-10C-4-10-14-4-26-2V2C-14 4-4 10 8 10C20 10 29 7 30 0z" fill="${mixedInk(body, c)}"/>`
        + (mark === null ? "" : `<g fill="${mixedInk(mark, c)}"><ellipse cx="17" cy="0" rx="6" ry="5.5"/><ellipse cx="0" cy="-2" rx="6.5" ry="6"/><ellipse cx="-14" cy="0" rx="4" ry="3"/></g>`) + "</g>";
    };
    const over = sign && SIGNS[sign[0]] ? `<path d="${SIGNS[sign[0]]}" fill="${mixedInk(sign[1], c)}"/>` : "";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 84">${over}${fish.map((one, i) => koi(one, PLACES[fish.length - 1][i])).join("")}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }
  // A small still picture of a palette, as a CSS background: what the preset's tile shows.
  function swatch(pattern, c, fish, tile) {
    if (pattern === "pond" && tile) return `${schoolTile(c, tile)} center / cover, radial-gradient(circle at 50% 50%, ${c[3]}, ${c[4]})`;
    if (pattern === "current") return `radial-gradient(circle at 62% 18%, ${c[0]} 0, transparent 20%), radial-gradient(circle at 24% 30%, ${c[1]} 0, transparent 58%), radial-gradient(circle at 80% 78%, ${c[2]} 0, transparent 60%), ${c[4]}`;
    if (pattern === "haze") return `radial-gradient(circle at 92% 28%, ${c[1]} 0, transparent 46%), radial-gradient(circle at 36% 52%, ${c[2]} 0, transparent 62%), ${c[4]}`;
    if (pattern === "pond") return `${koiTile(c, fish)} center / cover, radial-gradient(circle at 50% 50%, ${c[3]}, ${c[4]})`;
    return `linear-gradient(180deg, ${c[4]} 0%, ${c[3]} 22%, ${c[2]} 38%, ${c[1]} 52%, ${c[0]} 60%, ${c[4]} 82%)`;
  }
  const presetTile = (look, scene, preset) => swatch(preset.pattern || scene.id, palette(look, preset).drawn, preset.fish, preset.tile);
  const matchTile = (c) => `radial-gradient(circle at 70% 24%, ${c.glow} 0, transparent 46%), ${c.base}`;

  const RAMP_LABELS = ["Highlight", "Bright", "Mid", "Deep", "Base"];
  const labels = (preset) => preset.labels || preset.colours.map((_, i) => RAMP_LABELS[i] || `Colour ${i + 1}`);

  return {
    MATCH, DEFAULT, STYLES, SCALES, MOTIONS, THEMES, GROUND_MOST, APART,
    luminance, contrast, ground, lifted, fillable, styleKind, sceneOf, presetOf, presetBefore, house, settle, changed, saving, palette, picking,
    engineOptions, bright, matching, colours, pageAppearance, presetTile, matchTile, labels,
  };
})();
if (typeof module === "object" && module.exports) module.exports = GCLooks;
