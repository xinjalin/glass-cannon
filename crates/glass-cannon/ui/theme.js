// Applies the saved appearance (theme, font, tint, row colouring) to a page.
// Loaded by every page: the overlay and its widgets, and the launcher's. (The launcher's own
// page, shell.html, only uses its sums on colours: its look is skin.js's.)

let appliedAppearance = "";

// The font choice that's two: the launcher's, Sora for words and JetBrains Mono for figures, each
// cut down to what a widget writes (widgets.css has them, and which goes where). Any other choice
// is one font for both.
const LAUNCHER_FONT = "Launcher";

// A drawn sign for a widget (widgets.css, .w-i), in the colour of the words beside it. (Not
// declared: some of the launcher's pages have a `sign` of their own, which a declared one here
// would keep from loading at all.)
window.sign = (name, more) => {
  const s = document.createElement("span");
  s.className = `w-i i-${name}${more ? ` ${more}` : ""}`;
  s.setAttribute("aria-hidden", "true");
  return s;
};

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
// ("gained" is the status effects widget's too: a crowd control landing on you.)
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
// Each of the players below takes a `gain`, up to 1: the sounding widget's share of
// soundVolume (its own volume). With nothing left of the two, nothing's started at all.
const silent = (gain) => !(soundVolume * gain > 0);
// Plays a chime; whether it could.
function chime(notes = CHIMES.boss, gain = 1) {
  if (silent(gain)) return false;
  try {
    audio = audio || new AudioContext();
    const t = audio.currentTime;
    for (const [i, f] of notes.entries()) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.25 * soundVolume * gain, t + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.11);
      o.connect(g).connect(audio.destination);
      o.start(t + i * 0.12);
      o.stop(t + i * 0.12 + 0.12);
    }
    return true;
  } catch {
    // No sound, then.
    return false;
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
function playSound(sound, gain = 1) {
  if (silent(gain)) return false;
  try {
    audio = audio || new AudioContext();
    const from = audio.createBufferSource();
    from.buffer = sound;
    const g = audio.createGain();
    g.gain.value = OWN_SOUND_GAIN * soundVolume * gain;
    from.connect(g).connect(audio.destination);
    from.start(0, 0, OWN_SOUND_MAX_S);
    return true;
  } catch {
    return false;
  }
}

// A sound choice played here (a window's ▶): nothing ("none"), the chime (`notes`), or a
// built-in sound or one of your files, fetched and decoded the first time. Whether it could
// (at a volume of nothing it can't, and nothing's fetched for it).
const heardSounds = new Map();
async function hearChoice(choice, notes, gain = 1) {
  if (choice === "none") return true;
  if (silent(gain)) return false;
  if (!choice || choice === "chime") {
    chime(notes, gain);
    return true;
  }
  let sound = heardSounds.get(choice);
  if (!sound) {
    sound = await window.__TAURI__.core.invoke("sound_bytes", { name: choice }).then(decodeSound).catch(() => null);
    if (sound) heardSounds.set(choice, sound);
  }
  return !!(sound && playSound(sound, gain));
}

// A widget's own volume, in percent of the one everything plays at, from what the `sounds`
// command gives (only those that aren't 100 are in it).
function volumeOf(view, widget) {
  const own = view && view.volumes ? view.volumes[widget] : undefined;
  return Number.isFinite(own) ? Math.max(0, Math.min(100, own)) : 100;
}

// A widget's volume slider: `input` the range, `value` what says it. Heard and shown as it
// moves (`changed`, with the percent, if given), saved a moment after its last move, and at
// once when it's let go. Gives what draws it from a new answer of the `sounds` command,
// which leaves it be while it's in hand (it has the focus) or on its way to the app: the
// answer may be from before. (One let go stays its page's active element, also while that
// window is behind: it isn't in hand then, and may be changed in the other one.)
const VOLUME_SAVE_MS = 150;
function volumeSlider(input, value, widget, changed) {
  let timer = 0;
  let saving = 0;
  const show = (percent) => setText(value, percent ? `${percent}%` : "Muted");
  const save = async () => {
    clearTimeout(timer);
    timer = 0;
    saving += 1;
    try {
      await window.__TAURI__.core.invoke("set_widget_volume", { widget, volume: Number(input.value) });
    } catch {
      // Not saved: the next answer puts it back.
    }
    saving -= 1;
  };
  input.addEventListener("input", () => {
    const percent = Number(input.value);
    show(percent);
    if (changed) changed(percent);
    clearTimeout(timer);
    timer = setTimeout(save, VOLUME_SAVE_MS);
  });
  input.addEventListener("change", save);
  return (view) => {
    if (timer || saving || (document.activeElement === input && document.hasFocus())) return;
    const percent = volumeOf(view, widget);
    input.value = String(percent);
    show(percent);
  };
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

// How light a colour ([r, g, b]) is, 0 to 1 (WCAG's relative luminance).
function lightOf(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// The text colour that reads best on a fill of `hex`: the one with more contrast (WCAG).
function inkOn(hex) {
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const [l, light, dark] = [hex, LIGHT_INK, DARK_INK].map((h) => lightOf(rgbOf(h)));
  return contrast(l, light) > contrast(l, dark) ? LIGHT_INK : DARK_INK;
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

// A state's colour of the player's own for the pale glass `glass` ([r, g, b]): small words are said in
// it, and an orange or a yellow is still pale at that lightness. So it's darkened, its hue kept, till
// it stands out from the glass as the light theme's own Warning does; but on a middling glass no
// further than it can still be told from black.
const PALE_GLASS = [224, 254, 249]; // (seafoam light's: theme.css)
const STATE_CONTRAST = 4.9;
const STATE_DARKEST = 0.08;
function stateOnPale(hex, glass) {
  const most = Math.max(STATE_DARKEST, (lightOf(glass) + 0.05) / STATE_CONTRAST - 0.05);
  const c = rgbOf(readable(hex, true));
  let worn = c;
  for (let k = 0.98; lightOf(worn) > most; k -= 0.02) worn = c.map((v) => Math.round(v * k));
  return `#${worn.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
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
const TEXT_THEME = { night: "#d4d4d5", seafoam: "#f8f3f0", "seafoam-light": "#26417e", scarlet: "#e9eded", teal: "#eff6e0", indigo: "#fafaff", tier1: "#e6ebf5", elyos: "#eef6f4", asmodian: "#ebe6f8", daeva: "#f1f2f9" };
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

// A pale glass colour of the player's own against the words on it:
// "close": the words are as pale (a dark theme's, or picked so), and what stands on it needs a
// dark edge or ground to be read;
// "turned": dark words are picked to go with it, on a theme made for dark glass: its marks,
// figures and shadow are to go with it as well;
// "" with neither. (`theme` as the page wears it: data-theme.)
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const brightness = ([r, g, b]) => r * 0.299 + g * 0.587 + b * 0.114;
const isPale = (c) => isHexColor(c) && brightness(rgbOf(c)) > 140;
const paleWords = (a, theme) => isPale(isHexColor(a.text_color) ? a.text_color : TEXT_THEME[theme] || TEXT_DEFAULT);
function glassSide(a, theme) {
  if (!isPale(a.background_color)) return "";
  if (paleWords(a, theme)) return "close";
  return LIGHT_THEMES.includes(theme) ? "" : "turned";
}
// Such a glass's own colour made this dark, as a ground pale words read on and as the edge round them.
const CLOSE_CARD = 70;
const CLOSE_HALO = 20;
const darkened = (rgb, bright) => rgb.map((v) => Math.round((v * bright) / brightness(rgb))).join(", ");

// A text edge round a drawn sign (widgets.css, .w-i), which has no text to put it on: a filter for
// each of its shadows, one over the other. (One filter with all of them in it is no filter at all.
// Each is also the shadow of those before it, so without the outline's fifth, its soft one, which
// is a wide glow by then.)
const signEdge = (edge) => (edge === "none" ? edge : edge.split(/, (?![^(]*\))/).slice(0, 4).map((s) => `drop-shadow(${s})`).join(" "));

function applyText(root, a) {
  const own = isHexColor(a.text_color);
  const opacity = (a.text_opacity || 100) / 100;
  for (const v of ["--text", "--text-alpha", "--muted", "--faint", ...["--shadow", "--sign-edge"].flatMap((v) => [v, `${v}-ground`, `${v}-clear`])]) root.style.removeProperty(v);
  if (own || opacity < 1) {
    const hex = own ? a.text_color : TEXT_THEME[root.dataset.theme] || TEXT_DEFAULT;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const at = (k) => `rgba(${r}, ${g}, ${b}, ${(opacity * k).toFixed(3)})`;
    root.style.setProperty("--text", at(1));
    root.style.setProperty("--muted", at(0.78));
    root.style.setProperty("--faint", at(0.55));
    root.style.setProperty("--text-alpha", String(opacity));
  }
  const colour = isHexColor(a.edge_color) ? a.edge_color.toLowerCase() : "#000000";
  // (--shadow-ground and --shadow-clear: the same for text on a tint and on none, for the
  // overlay's page, where one widget can have a tint and another none: hud.css.)
  const wear = (ground, clear) => {
    for (const [on, edge] of [["", root.dataset.backdrop === "clear" ? clear : ground], ["-ground", ground], ["-clear", clear]]) {
      root.style.setProperty(`--shadow${on}`, edge);
      root.style.setProperty(`--sign-edge${on}`, signEdge(edge));
    }
  };
  const edge = EDGES[a.text_edge];
  if (edge) {
    wear(edge(colour), edge(colour));
  } else if (colour !== "#000000") {
    // The theme's soft shadow (heavier on the clear background), in your colour.
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
    const c = (k) => `rgba(${r}, ${g}, ${b}, ${k})`;
    wear(`0 1px 2px ${c(0.55)}`, `0 0 2px ${c(0.95)}, 0 1px 3px ${c(0.85)}`);
  } else {
    // On a pale glass of your own: a firm dark edge round words as pale, and the light themes'
    // soft halo round dark ones.
    const side = glassSide(a, root.dataset.theme);
    if (side === "close") wear("0 0 1px rgba(0, 0, 0, 0.9), 0 0 2px rgba(0, 0, 0, 0.75), 0 1px 2px rgba(0, 0, 0, 0.6)", "0 0 2px rgba(0, 0, 0, 0.95), 0 0 3px rgba(0, 0, 0, 0.8), 0 1px 3px rgba(0, 0, 0, 0.85)");
    if (side === "turned") wear("0 0 2px rgba(255, 255, 255, 0.7)", "0 0 2px rgba(255, 255, 255, 0.95), 0 1px 3px rgba(255, 255, 255, 0.85)");
  }
}

// A widget's glass, by its name in the overlay: its own (the Glass row over its settings), or
// the overall choice (settings → appearance).
const glassOf = (a, widget) => (a.glass && a.glass[widget]) || a.backdrop;
// The widget this page is, or null: a page of the launcher's or a widget's settings (class
// kit) takes the overall choice. (The meter's page has no name of its own on it.)
function widgetHere(root) {
  if (window.GCInShell || !document.body || !root.classList.contains("widget") || root.classList.contains("kit")) return null;
  return document.body.dataset.panel || "meter";
}

// Whether a light theme turns to its palette's dark side. A widget does on clear glass, where its
// dark words would be lost over the game; but not with a dark text colour of your own, whose side it
// then is. (How opaque the text is changes the words alone. widgets.css sees to the widgets of the
// overlay's own page.) And any page does on a glass colour of your own that isn't a pale one with
// dark words on it. (`glass`: none for a page that's no widget.)
const DARK_SIDE = { "seafoam-light": "seafoam" };
function turnsDark(a, glass) {
  if (!DARK_SIDE[a.theme]) return false;
  if (isHexColor(a.background_color)) return !isPale(a.background_color) || isPale(a.text_color);
  return glass === "clear" && (!isHexColor(a.text_color) || isPale(a.text_color));
}

// A colour as a page's style says it ("#rrggbb", or "rgb(r, g, b)" as customTheme writes): its hex.
function hexIn(said) {
  const s = said.trim();
  if (isHexColor(s)) return s;
  const rgb = s.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
  return rgb ? `#${rgb.slice(1).map((v) => Number(v).toString(16).padStart(2, "0")).join("")}` : null;
}

// A dark theme's own accent, figures and states on pale glass: each as dark as it takes there, and
// no more vivid than it was. Its fills stay as they are, with the words that go with them, also
// where they're the accent's (the themes of one colour).
const MARK_ON_PALE = 0.26;
function darkenMarks(root, a) {
  const worn = getComputedStyle(root);
  const has = (v) => hexIn(worn.getPropertyValue(v));
  const marks = ["--accent", "--accent-2", "--ok", "--warn", "--bad", "--hp", "--star", "--cube-red"].map((v) => [v, has(v)]);
  if (!isHexColor(a.fill_color)) {
    const picked = isHexColor(a.accent_color) ? a.accent_color.toLowerCase() : null;
    if (picked) root.style.setProperty("--accent", picked);
    const fill = has("--accent-fill");
    if (fill) root.style.setProperty("--accent-fill", fill);
    if (picked && fill === picked) root.style.setProperty("--ink", inkOn(picked));
  }
  for (const [v, hex] of marks) {
    if (!hex) continue;
    const c = rgbOf(hex);
    const off = Math.max(0, (Math.max(...c) + Math.min(...c)) / 2 - MARK_ON_PALE * 255);
    root.style.setProperty(v, `#${c.map((x) => Math.round(Math.max(0, x - off)).toString(16).padStart(2, "0")).join("")}`);
  }
}

// The theme's parts in colours of your own (settings → colours), each over the theme's:
// the glass, the accent and the numbers (made readable on the glass, as a picked theme),
// the lines, and the fills with the text that reads on them; the states' (good, warning, danger),
// readable as well (on pale glass by their contrast), and the HP and MP bars', as picked. And how strong the lines are and how much
// of all this the widgets wear, a word each on `root` (theme.css and widgets.css), with none for
// the usual. (After the theme's name and a picked theme's colours are on `root`.)
const STATE_FIELDS = { ok_color: "--ok", warn_color: "--warn", bad_color: "--bad" };
const BAR_FIELDS = { hp_color: "--hp", mp_color: "--mp" };
const PART_VARS = ["--accent", "--accent-2", "--tint-rgb", "--accent-fill", "--fill-lit", "--ink", "--line-base", "--win-rgb", "--raised", ...Object.values(STATE_FIELDS).flatMap((v) => [v, `${v}-own`]), ...Object.values(BAR_FIELDS), "--star", "--cube-red", "--card-own", "--halo-own"];
// `value` where it's one of `words`, or nothing at all.
function wearWord(root, name, value, words) {
  if (words.includes(value)) root.dataset[name] = value;
  else delete root.dataset[name];
}
function applyParts(root, a) {
  wearWord(root, "lines", a.line_strength, ["faint", "strong"]);
  wearWord(root, "amount", a.color_amount, ["quiet", "bold"]);
  let light = LIGHT_THEMES.includes(root.dataset.theme);
  if (isHexColor(a.background_color)) {
    const c = rgbOf(a.background_color);
    root.style.setProperty("--tint-rgb", c.join(", "));
    const side = glassSide(a, root.dataset.theme);
    if (side === "close" || (!side && !isPale(a.background_color) && paleWords(a, root.dataset.theme))) {
      // (widgets.css: the cards and halos, which are the glass's colour otherwise: on a middling
      // one, pale words are lost in them as well.)
      if (brightness(c) > CLOSE_CARD) root.style.setProperty("--card-own", darkened(c, CLOSE_CARD));
      if (brightness(c) > CLOSE_HALO * 1.5) root.style.setProperty("--halo-own", darkened(c, CLOSE_HALO));
    } else if (side === "turned") {
      light = true;
      darkenMarks(root, a);
    }
    // The windows too, their title and footer bars a step lighter (darker on a light one).
    const lightBg = isPale(a.background_color);
    const step = c.map((v) => Math.round(lightBg ? v * 0.91 : v + (255 - v) * 0.045 + 3));
    root.style.setProperty("--win-rgb", c.join(", "));
    root.style.setProperty("--raised", `rgb(${step.join(", ")})`);
  }
  if (isHexColor(a.accent_color)) root.style.setProperty("--accent", readable(a.accent_color, light));
  if (isHexColor(a.number_color)) root.style.setProperty("--accent-2", readable(a.number_color, light));
  // (Quiet: the figures are the words' colour, by widgets.css, whatever a theme of one's own colour
  // or a pale glass made of the theme's.)
  else if (a.color_amount === "quiet") root.style.removeProperty("--accent-2");
  for (const [field, v] of Object.entries(STATE_FIELDS)) {
    if (!isHexColor(a[field])) continue;
    root.style.setProperty(v, light ? stateOnPale(a[field], isHexColor(a.background_color) ? rgbOf(a.background_color) : PALE_GLASS) : readable(a[field]));
    // (And for what stands on something dark whatever the glass is, an icon or the game: there only
    // when it's picked, so a sheet can have a colour of its own in its place: var(--warn-own, …).)
    root.style.setProperty(`${v}-own`, readable(a[field]));
  }
  for (const [field, v] of Object.entries(BAR_FIELDS)) if (isHexColor(a[field])) root.style.setProperty(v, a[field]);
  if (isHexColor(a.line_color)) root.style.setProperty("--line-base", a.line_color);
  if (isHexColor(a.fill_color)) {
    root.style.setProperty("--accent-fill", a.fill_color);
    // (On the glass itself too, where a theme has another for that: --fill-lit, theme.css.)
    root.style.setProperty("--fill-lit", a.fill_color);
    root.style.setProperty("--ink", inkOn(a.fill_color));
  }
}

// What the player set by hand, where a sheet has something of its own in its place that it's to
// win over (data-own). The accent, fills and states need no word: every rule takes theirs from the
// same variables as the theme's, picked or not. Nor do the lines, but where the colours are quiet
// (data-amount), which leaves the theme's out and a picked one in.
const ownParts = (a, theme) => [
  (isHexColor(a.text_color) || (a.text_opacity || 100) < 100) && "text",
  // (Which side a picked colour is on: how opaque the text is has no side.)
  isHexColor(a.text_color) && (isPale(a.text_color) ? "pale" : "dark"),
  isHexColor(a.number_color) && "numbers",
  isHexColor(a.line_color) && "lines",
  // (For the words that lie on such a bar, and for how a theme's own is shown on pale glass.)
  isHexColor(a.hp_color) && "hp",
  isHexColor(a.mp_color) && "mp",
  isHexColor(a.background_color) && "ground",
  // ("close" or "turned": a pale one, with pale or with dark words on it.)
  glassSide(a, theme),
  (EDGES[a.text_edge] || (isHexColor(a.edge_color) && a.edge_color !== "#000000")) && "edge",
].filter(Boolean).join(" ");

// A solid red bar of the boss timers is a real countdown's alone. Where the accent, or what fills their other
// bars, is as good as the danger colour's red (Scarlet's and Rose's own, or one the player picked), its root
// has a word for it (data-red), by which theme.css has those bars grey.
const SAME_HUE = 22; // (degrees)
const PLAIN_GREY = 0.2; // (less vivid than that has no hue to speak of)
function hueOf(hex) {
  const [r, g, b] = rgbOf(hex);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (!max || d / max < PLAIN_GREY) return null;
  return ((max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + 360) % 360;
}
function sameHue(a, b) {
  const [x, y] = [a, b].map((hex) => (hex ? hueOf(hex) : null));
  return x != null && y != null && Math.abs(((x - y + 540) % 360) - 180) <= SAME_HUE;
}
// (After every colour is on `root`, and only on the page the timers are on.)
function wearReds(root) {
  delete root.dataset.red;
  const worn = document.getElementById("timers") && window.getComputedStyle?.(root);
  if (!worn) return;
  const has = (v) => hexIn(worn.getPropertyValue(v) || "");
  const red = (v) => sameHue(has(v), has("--bad"));
  const words = [red("--accent") && "accent", red(has("--bar") ? "--bar" : "--accent-fill") && "bars"].filter(Boolean);
  if (words.length) root.dataset.red = words.join(" ");
}

// What a page in the launcher's look has of those that are the widgets' alone: nothing.
const WIDGETS_ONLY = { ...Object.fromEntries([...Object.keys(STATE_FIELDS), ...Object.keys(BAR_FIELDS)].map((field) => [field, "theme"])), line_strength: "normal", color_amount: "themed", ornaments: "none" };

// A theme's drawn ornaments (settings → ornaments, there with the theme): a sheet of its own, the
// levels it has, and the one worn until the player picks; "none" is none of it. Any other theme's
// page never fetches the sheet, and has nothing of it on its root.
const ORNAMENTS = Object.fromEntries(["tier1", "elyos", "asmodian", "daeva"].map((theme) => [theme, { sheet: `themes/${theme}.css`, levels: ["trim", "regalia"], usual: "regalia" }]));
let ornamentSheet = null;
// (After the theme's name is on `root`.)
function wearOrnaments(root, a) {
  // On the widgets' pages and the overlay's own (hud.html, where the widgets are) alone: a settings
  // page and a window of the launcher's have the launcher's look.
  const overlay = !window.GCInShell && !root.classList.contains("kit") && (root.classList.contains("widget") || !!document.getElementById("widgets"));
  const theirs = (overlay && a.ornaments !== "none" && ORNAMENTS[root.dataset.theme]) || null;
  wearWord(root, "ornaments", theirs && (theirs.levels.includes(a.ornaments) ? a.ornaments : theirs.usual), theirs ? theirs.levels : []);
  // (The same sheet for either level: it stays, and nothing is fetched for a change of level.)
  if ((ornamentSheet && ornamentSheet.getAttribute("href")) === (theirs && theirs.sheet)) return;
  if (ornamentSheet) ornamentSheet.remove();
  ornamentSheet = theirs && Object.assign(document.createElement("link"), { id: "ornaments", rel: "stylesheet", href: theirs.sheet });
  // (Last in the page: over widgets.css and rowstyles.css.)
  if (ornamentSheet) document.head.append(ornamentSheet);
}

function applyAppearance(a) {
  if (!a) return;
  // In the launcher a page takes its colours from the launcher's scene (inshell.js), whatever
  // the overlay's are: here, and not in what the app answers, because the settings page has
  // to have what's saved as it's saved.
  if (window.GCInShell) a = window.GCInShell.dress(a);
  const root = document.documentElement;
  // (The black market's small window is in that look too, with the overlay's theme.)
  if (window.GCInShell || root.classList.contains("kit")) a = { ...a, ...WIDGETS_ONLY };
  const key = JSON.stringify(a);
  if (key === appliedAppearance) return;
  appliedAppearance = key;
  const widget = widgetHere(root);
  const glass = widget ? glassOf(a, widget) : a.backdrop;
  const theme = turnsDark(a, widget && glass) ? DARK_SIDE[a.theme] : a.theme;
  root.dataset.theme = isHexColor(theme) ? "custom" : theme;
  wearOrnaments(root, a);
  for (const v of PART_VARS) root.style.removeProperty(v);
  if (isHexColor(a.theme)) customTheme(root, a.theme);
  applyParts(root, a);
  root.dataset.highlight = a.highlight;
  // (Before applyText, whose shadow goes by the glass.)
  root.dataset.backdrop = glass;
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
  // The ledger's look, there only with the ledger: every other style's page stays as it was.
  if (root.dataset.rowStyle === "ledger") root.dataset.ledger = a.ledger_look || "table";
  else delete root.dataset.ledger;
  // The meter's newer row styles' stylesheet (rowstyles.css), only while one of them is
  // chosen: blocks and bars are all in style.css, and draw exactly as they did before it.
  const rowStyleSheet = document.getElementById("row-styles");
  if (rowStyleSheet) rowStyleSheet.disabled = root.dataset.rowStyle === "blocks" || root.dataset.rowStyle === "fill";
  // The name styles' (namestyles.css), only while they're on: off, the meter has nothing of them.
  const nameStyleSheet = document.getElementById("name-styles-sheet");
  if (nameStyleSheet) nameStyleSheet.disabled = !(a.name_styles && a.name_styles.on);
  root.classList.toggle("fill-tint", !!a.fill_tint);
  // (The newer row styles: rows change place at once, with "rows move" off.)
  root.classList.toggle("row-still", a.row_motion === false);
  root.classList.toggle("thin-fill", !!a.fill_tint && a.opacity < 50);
  root.classList.toggle("show-cp", a.combat_power !== false);
  root.style.setProperty("--fs", `${a.font_size}px`);
  // A chosen font goes first, with the built-in monospace behind it. The app only
  // accepts names without quotes or other CSS syntax; this checks again. (On a page in the
  // launcher's look it's the launcher's own for figures, whatever was chosen: inshell.js.)
  const both = a.font === LAUNCHER_FONT;
  if (both) root.dataset.font = "launcher";
  else delete root.dataset.font;
  // (--mono is the one font of a page that knows of no pair: the words' then.)
  const font = both ? '"Glass Cannon Sans", "Segoe UI", ' : a.font && !/["'\\;{}<>]/.test(a.font) ? `"${a.font}", ` : "";
  root.style.setProperty("--mono", `${font}"Cascadia Mono", "Cascadia Code", Consolas, monospace`);
  root.style.setProperty("--alpha", (a.opacity / 100).toFixed(2));
  root.dataset.own = ownParts(a, root.dataset.theme);
  wearReds(root);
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
