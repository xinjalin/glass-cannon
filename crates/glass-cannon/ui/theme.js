// Applies the saved appearance (theme, font, tint, row colouring) to a page.
// Loaded by every page: the overlay and its widgets, and the launcher's. (The launcher's own
// page, shell.html, only uses its sums on colours: its look is skin.js's.)

let appliedAppearance = "";

// Runs `fn` every `ms`, at the clock's own multiples of it rather than from whenever the
// page loaded. The overlay's widgets are pages in one page: with a timer each, they asked
// for their data and redrew at moments of their own, and the whole overlay was drawn again
// for each of them (some eighty times a second with a dozen widgets, standing still). On
// the same ticks, what they change lands in the same frame.
//
// A callback that returns its promise isn't run again until that has settled: with the
// page behind, every tick asked once more, and when the answers came each of them had the
// widget draw itself again, all for the same moment, which put the page further behind.
// Not waited for without end: an answer that never comes would stop the widget for good.
const TICK_GIVE_UP_MS = 5000;
// What the ticks cost, for the performance log: perf.js reads it from the overlay's page
// once a minute and sets it back to nothing. How many ran, how long they took in all and
// the longest (in milliseconds: what each did before it had to wait for an answer), how
// late they came in all, and how many were left out with an answer still on its way.
window.__gcPerf = { ticks: 0, ms: 0, late_ms: 0, worst_ms: 0, skipped: 0 };
function onTick(ms, fn) {
  // The promise being waited for, and since when.
  let waiting = null;
  let since = 0;
  const next = (now) => {
    let wait = ms - (Date.now() % ms);
    // (A timer a moment early: the tick after, not this one again.)
    if (wait < ms / 4) wait += ms;
    const due = now + wait;
    setTimeout(() => {
      const at = performance.now();
      next(at);
      const perf = window.__gcPerf;
      if (waiting && at - since < TICK_GIVE_UP_MS) {
        perf.skipped += 1;
        return;
      }
      waiting = null;
      perf.ticks += 1;
      perf.late_ms += Math.max(0, at - due);
      const answer = fn();
      const took = performance.now() - at;
      perf.ms += took;
      if (took > perf.worst_ms) perf.worst_ms = took;
      if (!answer || typeof answer.finally !== "function") return;
      waiting = answer;
      since = at;
      // (One given up on may still come: it doesn't end the wait for a later one.)
      answer.finally(() => {
        if (waiting === answer) waiting = null;
      });
    }, wait);
  };
  next(performance.now());
}

// Whether `value` is what `what` was the last time: a widget then leaves its page alone
// (the same text written again still has the page laid out and drawn again). Forgotten
// when an icon arrives, so what waited for it is drawn with it.
const lastSeen = new Map();
function unchanged(what, value) {
  const key = JSON.stringify(value);
  if (lastSeen.get(what) === key) return true;
  lastSeen.set(what, key);
  return false;
}

// A text set only when it changes.
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

// ---- sounds: each alert's chime, and a built-in sound or a file of your own in its place.
let audio = null;
// How loud everything plays (settings → sound), up to 1.
let soundVolume = 1;
// The chimes, a note after another: a boss warning's rising pair, the boss turning to
// you's lower pair, a hidden cube's falling one and a world timer's three; and an action
// bar's: a skill ready again, an effect coming on you, one about to end (the same note
// twice), one ending; a Brawler's Rage full (the vitals arcs); a death (the death popup's),
// falling low; and a price alert met (the market pins widget's), a quick rising three.
const CHIMES = {
  price: [784, 988, 1175],
  boss: [880, 1320],
  on_you: [587, 880],
  cube: [1568, 1175],
  timer: [1047, 1319, 1568],
  ready: [988, 1319],
  gained: [659, 988],
  ending: [1319, 1319],
  ended: [988, 659],
  rage: [784, 1175],
  death: [523, 392, 262],
};
function chime(notes = CHIMES.boss) {
  try {
    audio = audio || new AudioContext();
    const t = audio.currentTime;
    for (const [i, f] of notes.entries()) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.25 * soundVolume, t + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.11);
      o.connect(g).connect(audio.destination);
      o.start(t + i * 0.12);
      o.stop(t + i * 0.12 + 0.12);
    }
  } catch {
    // No sound, then.
  }
}

// A sound file's bytes (as the app gives them, or read from a file) made ready to play;
// null when they aren't a sound this can play.
async function decodeSound(bytes) {
  try {
    audio = audio || new AudioContext();
    // (Decoding takes the bytes for itself: a copy of them.)
    const copy = bytes instanceof ArrayBuffer ? bytes.slice(0) : new Uint8Array(bytes).buffer;
    return await audio.decodeAudioData(copy);
  } catch {
    return null;
  }
}

// How loud a built-in sound or one of your own plays at full volume, and the most of it: an
// alert's sound is short.
const OWN_SOUND_GAIN = 0.8;
const OWN_SOUND_MAX_S = 10;
// Plays a decoded sound; whether it could.
function playSound(sound) {
  try {
    audio = audio || new AudioContext();
    const from = audio.createBufferSource();
    from.buffer = sound;
    const g = audio.createGain();
    g.gain.value = OWN_SOUND_GAIN * soundVolume;
    from.connect(g).connect(audio.destination);
    from.start(0, 0, OWN_SOUND_MAX_S);
    return true;
  } catch {
    return false;
  }
}

// A sound choice played here (a window's ▶): nothing ("none"), the chime (`notes`), or a
// built-in sound or one of your files, fetched and decoded the first time. Whether it could.
const heardSounds = new Map();
async function hearChoice(choice, notes) {
  if (choice === "none") return true;
  if (!choice || choice === "chime") {
    chime(notes);
    return true;
  }
  let sound = heardSounds.get(choice);
  if (!sound) {
    sound = await window.__TAURI__.core.invoke("sound_bytes", { name: choice }).then(decodeSound).catch(() => null);
    if (sound) heardSounds.set(choice, sound);
  }
  return !!(sound && playSound(sound));
}

// A sound file picked in a window: checked that it's small enough and plays, then kept by
// the app (sounds.rs says the same of its size); its name there. Throws saying why not.
const MAX_SOUND_BYTES = 2 * 1024 * 1024;
async function addSoundFile(file) {
  if (file.size > MAX_SOUND_BYTES) throw new Error("that file is too big: 2 MB at most");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!(await decodeSound(bytes))) throw new Error("that isn't a sound file this can play (wav, mp3, ogg, flac or m4a)");
  try {
    return await window.__TAURI__.core.invoke("add_sound", { name: file.name, bytes: Array.from(bytes) });
  } catch (e) {
    throw new Error(String(e));
  }
}

// Fills a <select> with sound choices: `base` ([value, text] pairs: the chime, none…),
// then the built-in sounds (`builtIn`: { id, name }, as the app lists them: sounds.rs) and
// your sound files, a group each, then (with `add`) a last one that picks a file. A choice
// of a file that's gone shows as the first of `base`. (No sound's name can be a plus.)
const SOUND_ADD = "+";
function fillSounds(sel, current, base, builtIn, files, add) {
  const values = new Set();
  const option = ([value, text]) => {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = text;
    values.add(value);
    return o;
  };
  const group = (label, items) => {
    if (!items.length) return [];
    const g = document.createElement("optgroup");
    g.label = label;
    g.append(...items.map(option));
    return [g];
  };
  sel.replaceChildren(
    ...base.map(option),
    ...group("Built in", (builtIn || []).map((b) => [b.id, b.name])),
    ...group("Your files", files.map((name) => [name, name])),
    ...(add ? [option([SOUND_ADD, "Add a sound file…"])] : []),
  );
  sel.value = values.has(current) ? current : base[0][0];
}

const isHexColor = (c) => /^#[0-9a-f]{6}$/i.test(c || "");

// Text in a picked colour on the dark glass is lightened (same hue) to at least this
// lightness, like the built-in colours. (style.rs does the same for the window's frame.)
// Fills keep the colour as picked, with text on them light or dark by contrast (inkOn).
const MIN_LIGHTNESS = 0.62;
const DARK_INK = "#1b0f11";
const LIGHT_INK = "#fff7f3";

// The text colour that reads best on a fill of `hex`: the one with more contrast (WCAG).
function inkOn(hex) {
  const lum = (h) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const l = lum(hex);
  return contrast(l, lum(LIGHT_INK)) > contrast(l, lum(DARK_INK)) ? LIGHT_INK : DARK_INK;
}

// A picked colour made to read on the glass: at least MIN_LIGHTNESS on the dark glass,
// at most MAX_LIGHTNESS_ON_LIGHT on a light theme's.
function readable(hex, onLight = false) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (onLight ? l <= MAX_LIGHTNESS_ON_LIGHT : l >= MIN_LIGHTNESS) return hex;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  // Kept in 0-6: between red and magenta (more blue than green) `%` alone goes negative,
  // which made a channel negative and the colour invalid (as style.rs's `rem_euclid` does).
  if (d) h = max === r ? ((((g - b) / d) % 6) + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  // Back from hue, saturation and the raised (or lowered) lightness.
  const L = onLight ? MAX_LIGHTNESS_ON_LIGHT : MIN_LIGHTNESS;
  const c = (1 - Math.abs(2 * L - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = L - c / 2;
  const [r1, g1, b1] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][((Math.floor(h) % 6) + 6) % 6];
  return "#" + [r1, g1, b1].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("");
}

// A colour picked by hand as the theme: the accent for text (made readable), a lighter one
// for numbers, a very dark shade of it for the tint, like the built-in themes; and the
// colour itself for fills, with text on them that reads.
function customTheme(root, picked) {
  const hex = readable(picked);
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const light = rgb.map((c) => Math.round(c + (255 - c) * 0.45));
  root.style.setProperty("--accent", hex);
  root.style.setProperty("--accent-fill", picked);
  root.style.setProperty("--ink", inkOn(picked));
  root.style.setProperty("--accent-2", `rgb(${light.join(", ")})`);
  root.style.setProperty("--tint-rgb", rgb.map((c) => Math.round(c * 0.09)).join(", "));
}

// The text as chosen (settings → appearance → text): its colour (the theme's, or your
// own) and how opaque, with the dimmer text (hints, labels) in the same colour, fainter;
// and its edge: the theme's soft shadow, none, a drop shadow, an outline, raised or
// depressed, in the edge colour (the theme's shadow too, when it isn't black).
const TEXT_THEME = { night: "#d4d4d5", seafoam: "#f8f3f0", "seafoam-light": "#26417e", scarlet: "#e9eded", teal: "#eff6e0", indigo: "#fafaff" };
// Light themes: dark text, and picked colours darkened (not lightened) to read on them.
const LIGHT_THEMES = ["seafoam-light"];
const MAX_LIGHTNESS_ON_LIGHT = 0.4;
const TEXT_DEFAULT = "#fff7f3";
const EDGES = {
  none: () => "none",
  shadow: (c) => `1px 2px 2px ${c}`,
  outline: (c) => `-1px 0 0 ${c}, 1px 0 0 ${c}, 0 -1px 0 ${c}, 0 1px 0 ${c}, 0 0 2px ${c}`,
  raised: (c) => `1px 1px 0 ${c}, -1px -1px 0 rgba(255, 255, 255, 0.25)`,
  depressed: (c) => `-1px -1px 0 ${c}, 1px 1px 0 rgba(255, 255, 255, 0.25)`,
};

function applyText(root, a) {
  const own = isHexColor(a.text_color);
  const opacity = (a.text_opacity || 100) / 100;
  for (const v of ["--text", "--muted", "--faint", "--shadow"]) root.style.removeProperty(v);
  if (own || opacity < 1) {
    const hex = own ? a.text_color : TEXT_THEME[root.dataset.theme] || TEXT_DEFAULT;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const at = (k) => `rgba(${r}, ${g}, ${b}, ${(opacity * k).toFixed(3)})`;
    root.style.setProperty("--text", at(1));
    root.style.setProperty("--muted", at(0.78));
    root.style.setProperty("--faint", at(0.55));
  }
  const colour = isHexColor(a.edge_color) ? a.edge_color.toLowerCase() : "#000000";
  const edge = EDGES[a.text_edge];
  if (edge) {
    root.style.setProperty("--shadow", edge(colour));
  } else if (colour !== "#000000") {
    // The theme's soft shadow (heavier on the clear background), in your colour.
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
    const c = (k) => `rgba(${r}, ${g}, ${b}, ${k})`;
    const soft = root.dataset.backdrop === "clear" ? `0 0 2px ${c(0.95)}, 0 1px 3px ${c(0.85)}` : `0 1px 2px ${c(0.55)}`;
    root.style.setProperty("--shadow", soft);
  }
}

// The theme's parts in colours of your own (settings → colours), each over the theme's:
// the glass, the accent and the numbers (made readable on the glass, as a picked theme),
// the lines, and the fills with the text that reads on them.
function applyParts(root, a) {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ");
  const light = LIGHT_THEMES.includes(a.theme);
  if (isHexColor(a.background_color)) {
    root.style.setProperty("--tint-rgb", rgb(a.background_color));
    // The windows too, their title and footer bars a step lighter (darker on a light one).
    const c = [1, 3, 5].map((i) => parseInt(a.background_color.slice(i, i + 2), 16));
    const lightBg = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114 > 140;
    const step = c.map((v) => Math.round(lightBg ? v * 0.91 : v + (255 - v) * 0.045 + 3));
    root.style.setProperty("--win-rgb", c.join(", "));
    root.style.setProperty("--raised", `rgb(${step.join(", ")})`);
  }
  if (isHexColor(a.accent_color)) root.style.setProperty("--accent", readable(a.accent_color, light));
  if (isHexColor(a.number_color)) root.style.setProperty("--accent-2", readable(a.number_color, light));
  if (isHexColor(a.line_color)) root.style.setProperty("--line-base", a.line_color);
  if (isHexColor(a.fill_color)) {
    root.style.setProperty("--accent-fill", a.fill_color);
    root.style.setProperty("--ink", inkOn(a.fill_color));
  }
}

function applyAppearance(a) {
  if (!a) return;
  // In the launcher a page takes its colours from the launcher's scene (inshell.js), whatever
  // the overlay's are: here, and not in what the app answers, because the settings page has
  // to have what's saved as it's saved.
  if (window.GCInShell) a = window.GCInShell.dress(a);
  const key = JSON.stringify(a);
  if (key === appliedAppearance) return;
  appliedAppearance = key;
  const root = document.documentElement;
  root.dataset.theme = isHexColor(a.theme) ? "custom" : a.theme;
  for (const v of ["--accent", "--accent-2", "--tint-rgb", "--accent-fill", "--ink", "--line-base", "--win-rgb", "--raised"]) root.style.removeProperty(v);
  if (isHexColor(a.theme)) customTheme(root, a.theme);
  applyParts(root, a);
  root.dataset.highlight = a.highlight;
  root.dataset.backdrop = a.backdrop;
  root.dataset.bars = isHexColor(a.bar_color) ? "custom" : a.bar_color;
  if (isHexColor(a.bar_color)) {
    root.style.setProperty("--bar", a.bar_color);
    root.style.setProperty("--bar-ink", inkOn(a.bar_color));
  } else {
    root.style.removeProperty("--bar");
    root.style.removeProperty("--bar-ink");
  }
  root.classList.toggle("info-bar", a.info_bar);
  root.classList.toggle("quiet-notes", !!a.quiet_notes);
  // The meter's rows: blocks beside the numbers, or the row filled as far as its share;
  // the fill solid or as see-through as the tint; combat power by the names.
  root.dataset.rowStyle = a.row_style || "blocks";
  // The meter's newer row styles' stylesheet (rowstyles.css), only while one of them is
  // chosen: blocks and bars are all in style.css, and draw exactly as they did before it.
  const rowStyleSheet = document.getElementById("row-styles");
  if (rowStyleSheet) rowStyleSheet.disabled = root.dataset.rowStyle === "blocks" || root.dataset.rowStyle === "fill";
  root.classList.toggle("fill-tint", !!a.fill_tint);
  // (The newer row styles: rows change place at once, with "rows move" off.)
  root.classList.toggle("row-still", a.row_motion === false);
  root.classList.toggle("thin-fill", !!a.fill_tint && a.opacity < 50);
  root.classList.toggle("show-cp", a.combat_power !== false);
  root.style.setProperty("--fs", `${a.font_size}px`);
  // A chosen font goes first, with the built-in monospace behind it. The app only
  // accepts names without quotes or other CSS syntax; this checks again. (On a page in the
  // launcher's look it's the launcher's own for figures, whatever was chosen: inshell.js.)
  const font = a.font && !/["'\\;{}<>]/.test(a.font) ? `"${a.font}", ` : "";
  root.style.setProperty("--mono", `${font}"Cascadia Mono", "Cascadia Code", Consolas, monospace`);
  root.style.setProperty("--alpha", (a.opacity / 100).toFixed(2));
  applyText(root, a);
  // Class colours of your own, and the text that reads on each.
  const palette = a.class_palette || {};
  for (let code = 11; code <= 19; code++) {
    const c = palette[code];
    if (isHexColor(c)) {
      root.style.setProperty(`--class-${code}`, c);
      root.style.setProperty(`--class-ink-${code}`, inkOn(c));
    } else {
      root.style.removeProperty(`--class-${code}`);
      root.style.removeProperty(`--class-ink-${code}`);
    }
  }
}
