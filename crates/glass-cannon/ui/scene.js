// The new launcher's moving background. One global, GCScene:
//
//   GCScene.list()                    the scenes, by family (kind: artwork, colour, generated),
//                                     each with its accents, or with its presets: their
//                                     colours, what each is called at its picker (labels)
//                                     and their accents; clip: true for one that's a clip
//   GCScene.accents(options)          the two colours of a scene (accents(), below) without an
//                                     engine: a page in a window of its own draws none
//   GCScene.create(canvas, options)   an engine that draws one of them on that canvas:
//     set(options)     change any of scene, preset, style, scale, motion, art, and
//                      colours: { preset's id: its palette with the colours picked, null
//                      where the preset's own stays }, or { id: null } to go back to it;
//                      overlay: { base, acc, acc2 }, the colours of the scene "overlay";
//                      art: { an artwork's id: its picture's file, or its strips from the top }
//     resize()         the canvas's size on the page, or the screen's pixel ratio, changed
//     rest(on)         true: stop, with nothing left waiting; false: go on as motion says
//     accents()        { acc, acc2 }: the scene's two colours for buttons and labels
//     feeds()          whether there are fish to feed: the pond, and in motion
//     feed(part)       a pinch of food for them, on the part of the canvas that's said ({ x0, y0,
//                      x1, y1 }, shares of its width and height); how many flakes fell
//     previews(list)   small canvases that show the scene in another style: [{ canvas, style }],
//                      each drawn every third frame by the same graphics context; [] for none
//     stats()          what it cost over the last 3 seconds (below); statsReset()
//     destroy()
//
// Two scenes aren't in the list: "none", one dark colour, and "overlay", a plain ground in
// colours it's given, that never moves and is always Clean (in the few colours of Dither a dark
// ground's soft light is rings of other hues).
//
// Everything is drawn by the graphics card (WebGL2). A colour scene or a generated one is one
// shader. An artwork is its picture (3840 x 2160, kept on the card while it's the scene),
// fitted to the window once for each size and that kept too, with its light on top. One of them,
// Atreia, is a clip: its still is its picture as any other's is, and each new frame of the clip
// is fitted over that (roll(), below). The pond is a shader for the water, one mesh for all its
// fish, laid along each one's spine, another for the long fins some have, and squares for what
// floats and for the ripples the fish leave: no picture and no 2D canvas. (One path drawn on a
// 2D canvas of 3840 x 2160 took Chrome about 13 ms now and then.)
// Clean draws at the screen's own pixels. Dither draws one pixel for each cell, then a second
// shader takes that to four levels a channel with a 4x4 pattern and fills the cells in, so
// no pixels are read back by script, and a cell is always a whole number of the screen's
// pixels, whatever the pixel ratio.
//
// At most 30 frames a second. Between two frames a timer waits, and only then is a frame of
// the screen asked for: asking for each and leaving most alone costs, even with nothing
// drawn. A clip has 30 of its own, and is drawn as they come. Still draws once for each change
// and has no loop. While it rests, a change is drawn once as well (a launcher that only lost the
// focus is still seen).
//
// stats(): fps, drawMsAvg, drawMsMax over about 3 seconds; frames since statsReset();
// running: the loop is on; webgl: the graphics card draws it. The draw time is the script's
// part, handing the work over. gpuMsAvg and gpuMsMax are the graphics card's own part, where
// the browser tells it (null where it doesn't), without the previews. note: why there's no scene, if there isn't, or why it stands still. soft: the
// browser has no graphics card to draw with and does it on the processor. That took one to
// twelve of its cores for a moving scene, so then it's drawn as in Still.
//
// The drawing is done on a canvas of its own, off the page, and each finished frame is
// handed to the page's canvas. A canvas whose graphics context is lost (a driver restarted)
// is a white box with a broken picture's mark until the browser gives it back, whatever is
// set behind it; the page's own has no such context to lose. Without WebGL2, or until it's
// back, there's a plain gradient that doesn't move.
//
// ui-tests/scene.test.mjs and pond.test.mjs run what's below without a browser.

(() => {
  const FPS = 30;
  const FRAME_MS = 1000 / FPS;
  // The timer ends this much before the next frame is due, to be in time for the screen's.
  const LEAD_MS = 5;
  const RECENT_MS = 3000;
  // Scene time at the start, in seconds: at 0 many of the waves are all at their middle.
  const CLOCK_START = 20;
  const SPEED = { full: 1, subtle: 0.4, still: 0 };
  // A cell of the Dither style, in the page's pixels.
  const CELL = { fine: 2, medium: 3, chunky: 5 };
  // The order the 4x4 pattern's cells light up in as it gets brighter.
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const NIGHT = "#07080f";

  // What a palette's five colours are called at their pickers, where the preset has no names
  // of its own.
  const RAMP_LABELS = ["Highlight", "Bright", "Mid", "Deep", "Base"];

  // Each palette from its lightest colour to its darkest; the darkest is the background.
  const HORIZON = [
    { id: "rose", name: "Rose", colours: ["#dca4ba", "#ee679a", "#82103f", "#220814", "#070507"] },
    { id: "solar", name: "Solar", colours: ["#e2b045", "#d68310", "#744205", "#211304", "#070604"] },
    { id: "cinder", name: "Cinder", colours: ["#e06833", "#be370f", "#410e05", "#0e0706", "#040404"] },
    { id: "violet", name: "Violet", colours: ["#c3b6df", "#a480ef", "#451b8f", "#110724", "#050509"] },
    { id: "aurora", name: "Aurora", colours: ["#9bd6c1", "#62dbb2", "#0b8568", "#062820", "#050807"] },
    // A guild's colours: crest gold in a midnight sky. Its lightest is crystal blue, not a paler
    // gold: the second accent comes from that one, and over the gold it's a silver light. With so
    // little red in the ground, Dither's specks there are blue, as stars, and not grey.
    { id: "tier1", name: "Tier 1", colours: ["#b9d9ff", "#e9bf55", "#7d5714", "#0b1a4a", "#02060f"] },
  ];

  const CURRENT = [
    { id: "cobalt", name: "Cobalt", colours: ["#73a5fb", "#1248d9", "#042587", "#010e3a", "#010825"] },
    { id: "jade", name: "Jade", colours: ["#bcf4e4", "#6ddebe", "#0f846e", "#043d37", "#021714"] },
    { id: "orchid", name: "Orchid", colours: ["#8529b0", "#511676", "#210935", "#0e0318", "#05020c"] },
    { id: "ash", name: "Ash", pattern: "haze", labels: ["Glow", "Accent", "Cloud", "Shade", "Base"], colours: ["#f6eee7", "#d23a22", "#655452", "#412c29", "#0f0b0b"] },
  ];

  // Atreia's two factions, and which of them the launcher stands with: neither (Daeva, the game's word
  // for the winged of both, and the first), or one. The colours (what's on labels, metal, light, depth,
  // ground) are the launcher's; the picture is one for all three and has its own. `view` is how it's
  // seen for each: `focus` and `across` as in PICTURES, `zoom` how much larger than it need be to fill
  // the window, and `plain`. `mirror` turns it left to right, so that the Elyos too stands clear of the
  // menu, her wing open to the right; focus and across are places in the picture as it's seen. (That
  // one word is all there is to it. Without it she'd want a closer view: across 0, focus 0.3, zoom 1.8.)
  const ATREIA = [
    // The whole picture, no larger than it need be, as it's painted: both women. At the launcher's
    // smallest its left edge is on the window's, for the menu lies over that end as it is; in a window
    // taller than it's wide, the space between the two of them stays about its middle (at across 0 the
    // Asmodian was cut off there); in one wider than the picture, some of its foot goes, which is mist,
    // before any of its sky.
    {
      id: "daeva", name: "Daeva", labels: ["Labels", "Metal", "Sky", "Depth", "Ground"],
      colours: ["#bcd3ff", "#e6e4ef", "#7e8fd0", "#262b4c", "#0f1120"],
      view: { focus: 0.42, across: 0.46, zoom: 1, plain: ["#e6dcf0", "#a9a6da", "#55599a", "#22264a", "#0f1120"] },
    },
    {
      id: "elyos", name: "Elyos", labels: ["Labels", "Metal", "Sky", "Depth", "Ground"],
      colours: ["#9deef0", "#eedba8", "#5fa9c4", "#114354", "#061c26"],
      view: { focus: 0.47, across: 1, zoom: 1.12, mirror: true, plain: ["#bfe6f2", "#7fb2cf", "#2c5f7a", "#0d2f3e", "#05161e"] },
    },
    {
      id: "asmodian", name: "Asmodian", labels: ["Labels", "Metal", "Enamel", "Depth", "Ground"],
      colours: ["#ffb8ee", "#b08cff", "#6f42dc", "#26134f", "#0b0616"],
      view: { focus: 0.47, across: 1, zoom: 1.12, plain: ["#d9b4ee", "#8a63cf", "#3f2478", "#1a0d36", "#0b0616"] },
    },
  ];

  // The cherry branch over Slate blossom's water, off the owner's picture: its flowers and buds (in from
  // the corner, below it, size) and its limbs (half as thick as this at the start and at the end, then
  // the points they go through), in 700ths of the pond's height; and the loose petals on the water
  // (their place as shares of the window, size, turn, strength).
  const CHERRY = {
    flowers: [
      [22, 11, 19], [64, 47, 19], [91, 24, 22], [113, 9, 19], [129, 29, 18], [102, 66, 18], [37, 71, 14], [12, 82, 13], [9, 58, 10], [157, 67, 19], [168, 46, 17], [161, 96, 21],
      [184, 69, 14], [129, 76, 15], [196, 18, 17], [180, 7, 11], [221, 16, 14], [214, 33, 11], [243, 40, 15], [266, 15, 14], [301, 4, 10], [325, 61, 16], [348, 69, 13], [352, 34, 17],
      [383, 51, 18], [410, 48, 13], [410, 78, 14], [386, 73, 15], [370, 44, 10], [350, 2, 10], [80, 96, 13], [80, 110, 12], [102, 119, 16], [68, 128, 13], [34, 128, 16], [12, 134, 14],
      [7, 116, 8], [113, 146, 17], [142, 167, 16], [83, 165, 15], [17, 174, 12], [31, 197, 20], [83, 205, 18], [66, 181, 13], [42, 94, 10], [297, 27, 7],
    ],
    buds: [
      [157, 126, 7.0], [133, 95, 5.9], [23, 49, 4.7], [147, 119, 3.1], [121, 116, 4.7], [64, 153, 6.3], [24, 152, 3.9], [280, 34, 4.7], [277, 43, 7.0], [307, 43, 3.1], [315, 37, 5.5], [433, 88, 3.9],
      [210, 72, 5.9], [83, 177, 4.4], [122, 163, 5.5],
    ],
    limbs: [
      [4.1, 1.9, 0, 52, 19, 41, 44, 19, 73, 0],
      [4.1, 2.2, 47, 100, 89, 82, 125, 53, 163, 27, 188, 17, 228, 13, 269, 0],
      [2.8, 1.2, 272, 0, 294, 14, 316, 27, 333, 40],
      [1.6, 0.8, 348, 52, 369, 55, 384, 56, 403, 47],
      [1.9, 0.8, 59, 98, 56, 119, 47, 147, 39, 170, 31, 191],
      [1.2, 0.5, 44, 164, 56, 183, 70, 195],
    ],
    loose: [
      [0.597, 0.635, 7.0, -1.1, 0.99], [0.33, 0.59, 8.2, 1.1, 0.88], [0.289, 0.373, 8.3, 0.0, 0.84], [0.352, 0.469, 9.0, -1.5, 0.78], [0.644, 0.365, 7.9, -0.8, 0.72], [0.267, 0.9, 7.6, 0.0, 0.7],
      [0.66, 0.633, 7.4, -0.7, 0.68], [0.821, 0.39, 8.5, 1.1, 0.66], [0.756, 0.721, 8.9, -1.6, 0.64], [0.362, 0.789, 11.3, 1.1, 0.63], [0.174, 0.993, 6.1, -0.1, 0.63], [0.666, 0.902, 8.6, 0.0, 0.61],
      [0.012, 0.499, 9.4, -0.6, 0.6], [0.851, 0.737, 9.3, -0.9, 0.58], [0.013, 0.896, 7.5, 0.6, 0.57], [0.225, 0.249, 8.1, 1.1, 0.55], [0.24, 0.646, 8.1, -0.8, 0.54], [0.749, 0.251, 8.1, -1.3, 0.53],
      [0.937, 0.576, 9.8, 0.6, 0.52], [0.152, 0.716, 10.8, -0.6, 0.5], [0.826, 0.548, 9.0, 0.1, 0.49], [0.228, 0.45, 9.4, 0.0, 0.48], [0.927, 0.806, 10.4, -0.9, 0.48], [0.083, 0.513, 8.9, 0.8, 0.44],
      [0.918, 0.218, 8.5, -0.4, 0.42], [0.17, 0.531, 8.7, -0.3, 0.42], [0.97, 0.278, 9.4, 0.9, 0.4], [0.411, 0.948, 7.5, -1.3, 0.4], [0.769, 0.007, 5.7, -0.8, 0.37], [0.412, 0.149, 4.4, -0.2, 0.37],
      [0.478, 0.957, 8.6, -0.3, 0.36], [0.893, 0.921, 9.0, -0.4, 0.32], [0.938, 0.017, 4.5, -1.2, 0.28], [0.942, 0.518, 4.9, 1.0, 0.24], [0.593, 0.9, 5.9, -1.2, 0.24], [0.677, 0.106, 8.3, 0.5, 0.23],
      [0.807, 0.006, 5.5, -0.6, 0.21], [0.805, 0.124, 5.0, 0.7, 0.19],
    ],
  };
  // (In the picture it hangs from the top left. That's where the launcher's menu is, so here it comes
  // in from the right.)
  const cherryBranch = () => [
    ...CHERRY.limbs.flatMap(([from, to, ...at]) => Array.from({ length: at.length / 2 - 1 }, (_, i) => {
      const [x, y, u, v] = at.slice(i * 2, i * 2 + 4);
      const thick = from + ((to - from) * (i + 0.5)) / (at.length / 2 - 1);
      return ["twig", -(x + u) / 2, (y + v) / 2, Math.hypot(u - x, v - y) / 2, Math.atan2(v - y, x - u), 1, 1, thick];
    })),
    ...CHERRY.buds.map(([x, y, size], i) => ["loose", -x, y, size, i * 2.1, 2, 1]),
    ...CHERRY.flowers.map(([x, y, size], i) => ["blossom", -x, y, size, i * 1.7, 0, 0.88]),
  ];

  // The shadow of a maple's branch over Trio's water, off the owner's picture: its leaves (in from the
  // window's top right corner, below it, size, turn), those that hang together in one list, and its
  // twigs (the points they go through), in 700ths of the pond's height.
  const MAPLE_SHADE = {
    near: [
      [
        [-487, 68, 17, 0.0], [-462, 33, 20, 2.4], [-438, 55, 23, 4.8], [-421, 11, 19, 0.9], [-399, 33, 22, 3.3], [-394, 61, 17, 5.7], [-396, 96, 20, 1.8], [-376, 48, 23, 4.2], [-372, 86, 19, 0.4],
        [-386, 15, 22, 2.8], [-357, 26, 17, 5.2], [-345, 60, 20, 1.3], [-339, 10, 23, 3.7], [-323, 50, 19, 6.1], [-345, 89, 22, 2.2], [-317, 82, 17, 4.6], [-312, 26, 20, 0.7], [-290, 15, 23, 3.1],
        [-273, 44, 19, 5.5], [-284, 67, 22, 1.6], [-257, 32, 17, 4.0], [-246, 66, 20, 0.2], [-230, 15, 23, 2.6], [-224, 49, 19, 5.0],
      ],
      [
        [-372, 137, 22, 1.0], [-388, 182, 17, 3.4], [-365, 191, 20, 5.8], [-354, 130, 23, 1.9], [-360, 164, 19, 4.3],
      ],
      [
        [-208, 71, 19, 2.0], [-197, 27, 22, 4.4], [-180, 60, 17, 0.5], [-175, 16, 20, 2.9], [-202, 104, 23, 5.3], [-175, 93, 19, 1.4], [-191, 131, 22, 3.8], [-168, 127, 17, 6.2], [-213, 121, 20, 2.4],
        [-148, 33, 23, 4.8], [-153, 67, 19, 0.9], [-159, 159, 22, 3.3], [-142, 109, 17, 5.7], [-126, 16, 20, 1.8], [-126, 61, 23, 4.2], [-118, 98, 19, 0.3],
      ],
    ],
    deep: [
      [
        [-432, 295, 23, 3.0], [-410, 313, 19, 5.4], [-377, 273, 22, 1.5], [-360, 267, 17, 3.9], [-366, 296, 20, 0.0], [-345, 313, 23, 2.4], [-394, 340, 19, 4.8], [-361, 339, 22, 1.0], [-334, 346, 17, 3.4],
        [-405, 362, 20, 5.8], [-372, 378, 23, 1.9], [-339, 384, 19, 4.3], [-354, 416, 22, 0.4], [-322, 422, 17, 2.8], [-317, 465, 20, 5.2], [-339, 481, 23, 1.3],
      ],
      [
        [-317, 273, 20, 4.0], [-300, 267, 23, 0.1], [-312, 302, 19, 2.5], [-284, 290, 22, 4.9], [-268, 273, 17, 1.0], [-295, 335, 20, 3.4], [-263, 323, 23, 5.8], [-306, 373, 19, 2.0], [-273, 366, 22, 4.4],
        [-241, 355, 17, 0.5], [-284, 405, 20, 2.9], [-252, 394, 23, 5.3], [-284, 448, 19, 1.4], [-252, 438, 22, 3.8], [-230, 405, 17, 6.2],
      ],
    ],
    twigs: [[-109, 22, -197, 32, -284, 26, -366, 48, -438, 44], [-197, 32, -179, 98, -186, 156], [-323, 39, -349, 120, -383, 180]],
  };
  // (The deeper ones are softer. Each list sways by itself.)
  const mapleShade = () => [
    ...[[MAPLE_SHADE.near, 0.42, 2], [MAPLE_SHADE.deep, 0.32, 6]].flatMap(([lists, alpha, soft]) => lists.map((leaves) => ({
      at: [1, 0], under: true, bob: 4, sway: 0.012, things: leaves.map(([x, y, size, turn]) => ["maple", x, y, size, turn, 0, alpha, soft]),
    }))),
    { at: [1, 0], under: true, bob: 4, sway: 0.012, things: MAPLE_SHADE.twigs.flatMap((at) => Array.from({ length: at.length / 2 - 1 }, (_, i) => {
      const [x, y, u, v] = at.slice(i * 2, i * 2 + 4);
      return ["twig", (x + u) / 2, (y + v) / 2, Math.hypot(u - x, v - y) / 2, Math.atan2(v - y, u - x), 0, 0.24, 1.6];
    })) },
  ];

  // Koi light, koi bright, lily pads, water, depth (the background) and flowers. In every preset
  // the first two are also the launcher's accents and the fourth and fifth the water and the
  // launcher's ground; `labels` say what they are where that isn't what they're called below.
  // A preset with fish of its own has a `school`, one entry a fish: where it starts and which way it
  // heads (x to 1.5, y to 1), its length `long`, its speed v, its `skin` (pondSkins) and its long
  // `fins` (VEILS, or cut to measure: SHEETS). Their inks are 0 and 1 (the first two colours), 2
  // (nearly black) and from 3 on those in `inks` (inkOf). `swim`: how they go (SWIM); `pool`: where
  // the water is lightest and how far that reaches; `garden`: what floats (GARDEN, floatGroup);
  // `sign`: what's on its tile beside the fish, and its colour (looks.js).
  const POND = [
    // Orange fish on indigo water: Blaze Orange and Natural Indigo, and steps of their ramps.
    // fish: which pattern each of the six has (KOI_PATTERNS); without it, its own (KOI).
    { id: "blaze", name: "Orange koi", colours: ["#fff2db", "#fe6700", "#2c7a5c", "#003740", "#001d29", "#ffc4ae"], fish: [6, 7, 6, 6, 8, 6] },
    // The pond's first colours. (Its id is in saved looks.)
    { id: "koi", name: "White koi", colours: ["#f6efe4", "#f26a1b", "#3f8a4a", "#0c3440", "#06141c", "#f08fb4"] },
    // One orange koi with long veils on dark teal water, with lily pads down the left edge and a
    // lotus among them.
    {
      id: "goldenlotus", name: "Golden lotus",
      colours: ["#f4d3a0", "#f58b40", "#2b4a2e", "#003a37", "#001d20", "#d9b0ae"],
      labels: ["Light on the koi", "Koi", "Lily pads", "Water", "Depth", "Lotus"],
      // The koi's own inks: 3 its body, 4 its fins' ends, 5 the threads in them, 6 the line down its
      // back, 7 its shade, 8 its fins at the body.
      inks: [[1, 0, 0.12], [1, "#c05a22", 0.45], [1, 0, 0.2], [0, "#fffbe4", 0.5], [1, "#7a3214", 0.7], [1, "#c9601f", 0.45]],
      school: [{
        x: 0.95, y: 0.45, turn: 3.6, long: 0.3, v: 0.055, tile: { body: [1, 0, 0.12], fin: 1 },
        skin: {
          body: 3, rim: [0, 0.4], glow: 0.6, shadow: 0.1, rear: 0.9, ridge: 0.55, barbels: 2.2,
          fine: { light: [0, 0.7], shade: [7, 0.5], hair: [0, 0.35], eyes: [0, 0.7], speckle: 0.12, calm: 0.4, collar: 0.35, back: [6, 0.95, 0.07, 0], crest: [6, 6, 0, 0.99, 0], barbel: 3 },
        },
        // (Its streamers and its uneven side fins are measured off the owner's picture: SHEETS.)
        fins: {
          tail: 2, girth: 0.9, laid: true, root: 8, tip: 4, ray: 5, back: false, swing: [0.62, 5, 9, 1, 1.2], cloth: [0.95, 0.6, 0.2, 1.25], hem: [5, 0.8], even: 0.4,
          sheets: [
            { tail: true, point: true, rays: 30, thin: 0.8, at: [-0.42, 0.17, -0.42, -0.03], one: [2.7, 0.13, 0.17, 0.64, 0.61, 0.14, -0.03], other: [2.8, 0.19, 0, 0.3, 0.7, 0.72, 0.3] },
            { tail: true, point: true, rays: 40, thin: 0.7, at: [-0.42, 0.2, -0.42, -0.08], one: [7.63, 0.06, 0.44, 0.1, -0.16, 0.25, 0.3], other: [7.73, 0.1, 0.33, -0.03, 0.04, 0.19, 0.98] },
            { tail: true, point: true, rays: 38, thin: 0.7, at: [-0.42, -0.21, -0.42, -0.01], one: [2.74, -0.12, -0.47, -0.68, -0.17, -0.71, -1.62], other: [2.99, -0.22, -0.28, -0.18, -0.71, -1.17, -1.52] },
            { tail: true, point: true, rays: 34, thin: 0.8, at: [-0.42, -0.02, -0.42, -0.22], one: [5.44, -0.05, 0.02, -0.16, -0.35, -1.1, -0.5], other: [5.24, -0.22, 0, -0.13, -0.36, -0.94, -0.28] },
            { tail: true, point: true, rays: 34, thin: 0.7, at: [-0.42, 0.06, -0.42, -0.22], one: [9.02, -0.09, 0.17, -0.23, 0.1, 0.06, -0.52], other: [9.03, -0.12, 0.17, -0.27, -0.04, 0.37, -0.46] },
            { tail: true, point: true, rays: 44, thin: 0.8, at: [-0.42, 0.18, -0.42, -0.12], one: [7.24, 0.04, 0.29, 0.07, -0.13, 0.32, -0.28], other: [7.38, 0.07, 0.25, 0.13, -0.34, 0.46, 0.28] },
            { tail: true, point: true, rays: 46, thin: 1, at: [-0.42, 0.07, -0.42, -0.23], one: [5.45, -0.05, 0.08, 0.4, -0.08, -0.55, 0.01], other: [5.33, -0.04, 0.07, 0.08, -0.11, -0.11, 0.5] },
            { tail: true, point: true, rays: 44, thin: 1.1, solid: 0.35, streak: [6, 0, 0.12, 0.9, 1], at: [-0.42, 0.11, -0.42, -0.14], one: [9.29, 0.07, 0.33, -0.2, 0.08, 0.39, -0.18], other: [9.32, 0.06, 0.22, -0.21, 0.21, 0.4, 0.1] },
            { point: true, rays: 24, thin: 0.8, at: [-0.93, -0.31, -0.55, -0.26], one: [1.96, -0.3, -0.66, -0.72, -0.07, 0.44, 1.03], other: [1.35, -0.05, -0.33, -0.65, -0.33, -0.09, -0.03] },
            { point: true, rays: 18, thin: 0.8, at: [-1.44, -0.43, -1.11, -0.35], one: [1.87, -0.4, -0.63, -0.54, -0.32, 0.13, 0.69], other: [1.54, -0.39, -0.51, -0.94, -0.61, -0.04, 0.41] },
            { point: true, rays: 24, at: [-2.22, -0.4, -1.59, -0.44], one: [2.13, -0.95, -0.94, -0.41, -0.19, 0.36, 1.03], other: [1.45, -0.49, -0.87, -1.26, -0.49, 0.5, 0.71] },
            { point: true, rays: 18, at: [-1.82, 0.24, -1.45, 0.21], one: [1.62, 0.83, 0.38, 0.12, 0.48, -0.16, 0.08], other: [1.23, -0.1, 0.64, 0.68, -0.13, -0.21, 0.2] },
            { point: true, rays: 34, at: [-3.31, -0.46, -2.68, -0.47], one: [2.81, -1.1, -1.13, -0.69, -0.49, 0.15, 0.94], other: [2.21, -0.54, -0.68, -1.57, -1.53, -0.08, 0.63] },
            { point: true, rays: 34, at: [-3.14, 0.39, -2.44, 0.4], one: [2.73, 0.84, 1.13, 0.91, 0.13, -0.12, 1.48], other: [2.06, 0.13, 0.45, 1.08, 0.67, 0.58, 1.32] },
          ],
        },
      }],
      swim: { calm: 0.42, margin: 0.75, beat: 2 },
      sign: ["pad", 2],
      pool: [0.52, 0.42, 0.88],
      garden: {
        // (None deeper than this: of one that's nearly gone only the rim is seen, a ring in the water.)
        pads: [
          [0.023, 0.801, 45, 0.4, 0.62], [0.03, 0.857, 40, 4.2, 0.6], [0.109, 0.946, 41, 2.9, 0.6], [0.041, 0.222, 29, 5.6, 0.6], [0.109, 0.711, 72, 1.6, 0.5],
          [0.028, 0.562, 20, 1.9, 0.55], [0.04, 0.657, 41, 0.8, 0.5], [0.041, 0.135, 19, 1.3, 0.55],
          [0.022, 0.364, 22, 2.7, 0.55], [0.027, 0.938, 36, 0.5, 0.5], [0.003, 0.208, 21, 4.3, 0.5], [0.066, 0.287, 24, 3.0, 0.5], [0.007, 0.299, 23, 5.7, 0.5],
          [0.103, 0.043, 38, 2.0, 0.45], [0.011, 0.456, 25, 3.5, 0.45], [1, 0.293, 29, 0.9, 0.5], [0.074, 0.161, 22, 1.4, 0.4], [0.22, 0.224, 38, 2.8, 0.45],
          [0, 0.011, 33, 0.6, 0.35], [0.063, 0.093, 17, 4.4, 0.35], [0.094, 0.113, 18, 3.1, 0.25], [0.098, 0.204, 17, 5.8, 0.2], [0.147, 0.214, 10, 2.1, 0.2],
          [0.12, 0.269, 32, 3.6, 0.1], [0.146, 0.154, 31, 1.0, 0],
        ],
        lotuses: [[0.08, 0.347, 36, 0.4]],
      },
    },
    // The black koi with gold on its scales' edges and in its veils, among ginkgo leaves on water that's
    // nearly black.
    {
      id: "blackgold", name: "Black gold",
      // (The water, the depth and `lit` are near enough to each other to be one even pattern in Dither:
      // with more between them the light was a patch with an edge.)
      colours: ["#f1cc77", "#e09f4d", "#a87839", "#000d0d", "#000808", "#0b0e12"],
      labels: ["Scale rims", "Gold", "Ginkgo leaves", "Water", "Depth", "Koi black"],
      // 3 the body, 4 its veils, 5 their quiet rays, 6 the light on it, 7 the fin along its back,
      // 8 the scales' rims.
      inks: [[5, "#26282c", 0.3], [5, "#33363e", 0.35], [[1, "#a04a1c", 0.35], 5, 0.5], "#827c74", [5, "#5a6674", 0.5], [0, 1, 0.45]],
      // (As long as in the owner's picture. So long a fish goes round: on a way of its own it would
      // hang over the window's edge, or turn so sharply that it curls up.)
      school: [{
        x: 0, y: 0, turn: 0, long: 0.586, tile: { body: [5, 0, 0.3], fin: 1 },
        skin: {
          body: 3, rim: [8, 0.95], glow: 0.25, shadow: 0, rear: 1, scales: 1.35, ridge: 0, barbels: 0.95,
          fine: { light: [6, 0.8], shade: [2, 0.3], hair: [6, 0.75], eyes: [1, 0.6], split: 1, speckle: 0.45, keen: 0.4, crest: [3, 7, 0.1, 0.47, 0.1], barbel: 5 },
        },
        // (Its tail's lobes lie over each other from the root out: one smoky veil, not ribbons side by
        // side. Off the owner's picture, those that stand out furthest brought in a little: the lobes
        // on the inside of its turn would crumple.)
        fins: {
          tail: 0.95, girth: 1, laid: true, root: 4, tip: 4, ray: 5, back: false, swing: [0.38, 3.8, 10, 1, 0.9], cloth: [0.92, 0.75, 0.34, 0.85], hem: [1, 0.3],
          sheets: [
            { tail: true, point: true, rays: 64, thin: 0.7, at: [-0.4, -0.1, -0.4, -0.08], one: [1.99, 0.06, -0.68, -0.79, -0.74, -0.09, 0.66], other: [1.94, 0.15, -0.31, -0.75, -0.79, -0.54, 0.58] },
            { tail: true, point: true, rays: 110, thin: 0.85, at: [-0.4, -0.12, -0.4, 0], one: [2.47, 0.11, -0.59, -0.99, -0.29, -0.11, 0.66], other: [2.3, 0.14, -0.19, -0.74, -0.55, -0.82, 0.17] },
            { tail: true, point: true, rays: 72, thin: 0.7, at: [-0.4, 0.04, -0.4, -0.11], one: [1.81, -0.01, 0.07, -0.52, -0.38, -0.48, -0.6], other: [1.8, 0.06, -0.15, -0.6, -0.53, -0.14, 0.52] },
            { tail: true, point: true, rays: 80, thin: 0.6, at: [-0.4, 0.1, -0.4, -0.05], one: [2.4, 0.07, -0.06, -0.1, 0.19, 0.71, 0.35], other: [2.68, 0.1, -0.22, -0.34, 0.3, 0.88, 0.87] },
            { tail: true, point: true, rays: 84, thin: 0.75, at: [-0.4, 0.1, -0.4, -0.04], one: [2.86, -0.5, 0.86, 0.8, 0.2, 0.29, -0.53], other: [2.67, -0.1, 0.42, 0.78, 0.56, 0.45, 0.04] },
            { tail: true, point: true, rays: 90, thin: 1.4, at: [-0.4, 0.12, -0.4, -0.02], one: [1.79, 0.03, 0.03, -0.22, -0.26, -0.3, -0.32], other: [1.82, 0.15, -0.25, -0.5, -0.17, 0.1, 0.52] },
            { tail: true, point: true, rays: 120, thin: 0.6, at: [-0.4, 0.14, -0.4, -0.04], one: [4.26, -0.02, 0.74, 0.51, -0.13, -0.96, -0.98], other: [3.76, 0.02, -0.02, 0.79, 0.18, -0.76, -0.98] },
            { tail: true, point: true, rays: 64, thin: 1.3, at: [-0.4, 0.13, -0.4, 0], one: [3.69, 0.02, 0.03, 0.68, 0.81, -0.9, -0.87], other: [3.33, 0.02, -0.07, 0.5, 0.8, -0.54, -0.79] },
            { point: true, rays: 60, thin: 1.5, at: [-2.02, -0.46, -1.44, -0.35], one: [1.26, -0.98, -0.86, -0.76, -0.47, 0.08, 0.73], other: [0.76, -0.39, -0.54, -0.89, -1.05, -0.7, -0.24] },
            { point: true, rays: 80, thin: 0.6, at: [-1.51, 0.28, -0.61, 0.23], one: [2.11, 0.52, 0.42, 0.17, 0, -0.53, -1.01], other: [0.98, 0.4, 0.46, 0.47, 0.37, 0.31, 0.38] },
            { point: true, rays: 70, thin: 0.8, at: [-1.73, 0.42, -1.11, 0.27], one: [1.56, 0.48, 0.22, 0.21, 0.34, 0.09, -0.25], other: [1, 0.8, 0.84, 0.86, 0.7, 0.47, 0.31] },
            { point: true, rays: 64, thin: 1.1, at: [-2.06, 0.45, -1.65, 0.36], one: [1.38, 0.68, 0.56, 0.37, 0.08, -0.14, -0.37], other: [0.95, 0.6, 0.77, 0.87, 0.42, 0.16, 0.1] },
            { point: true, rays: 80, thin: 1.9, at: [-3.28, -0.5, -2.53, -0.52], one: [1.58, -1.38, -1.17, -0.93, -0.68, -0.32, 0.05], other: [1.08, -0.6, -0.93, -1.33, -1.56, -1.21, -0.35] },
            { point: true, rays: 80, thin: 1.9, at: [-3.17, 0.49, -2.51, 0.48], one: [1.64, 1.13, 0.87, 0.56, 0.05, -0.32, -0.35], other: [0.89, 0.65, 1.04, 1.21, 0.69, 0.19, -0.06] },
          ],
        },
      }],
      swim: { way: "circle", r: 0.34, turn: -0.17, at: [0.87, 0.49], wander: [0.12, 0.02], beat: 1.3, ripples: 0.6 },
      sign: ["ginkgo", 2],
      pool: [0.31, 0.12, 1.2],
      lit: 0,
      garden: {
        inks: [2],
        groups: [[0.147, 0.153, 1.97, 27], [0.602, 0.181, -2.97, 23], [0.827, 0.371, 3.05, 24], [0.147, 0.687, -0.87, 26], [0.343, 0.793, -2.18, 27]]
          .map(([x, y, stem, size]) => ({ at: [x, y], bob: 5, sway: 0.08, things: [["ginkgo", 0, 0, size, stem + Math.PI, 0]] })),
      },
    },
    // A koi like mother of pearl on black water with nothing else in it.
    {
      id: "opal", name: "Opal",
      colours: ["#d8eeef", "#e39a74", "#9f95e8", "#020207", "#010104", "#8cc4f6"],
      labels: ["Pearl", "Peach", "Violet", "Water", "Depth", "Sky"],
      // 3 the body, 4 violet, 5 sky, 6 the pink on it and in its veils, 7 its shade, 8 the light on its back.
      inks: [[1, 0, 0.28], [2, "#7b4dff", 0.25], [5, "#2f7dff", 0.3], [[1, 2, 0.35], "#ffc4dd", 0.4], [[2, 1, 0.45], 4, 0.3], [5, 0, 0.6]],
      // (As long as in the owner's picture, and so it goes round, as Black gold does.)
      school: [{
        x: 0, y: 0, turn: 0, long: 0.508, tile: { body: [1, 0, 0.4], fin: [2, 5, 0.4] },
        skin: {
          body: 3, rim: [0, 0.22], sheen: [4, 6, 0.35], glow: 0.85, shadow: 0, rear: 1.2, scales: 1.05, ridge: 0, barbels: 1.2,
          patches: [[1.3, 0, 1.7, 4], [0.2, 0, 0.9, 5], [1.7, 0.3, 0.9, 5], [1, -0.15, 0.55, 0], [2.4, -0.9, 0.8, 5], [4.2, 0.8, 0.65, 4], [6.6, -1, 0.5, 4], [10.8, 0, 0.8, 6]],
          fine: { light: [0, 1], shade: [7, 0.6], hair: [8, 0.6], eyes: [8, 0.8], speckle: 0.14, gap: 0.05, soft: 0.6, shimmer: 0.35, crest: [6, 8, 0.1, 0.56, 0.06], back: [8, 0.95, 0.1, 0.1], collar: 0.75, barbel: 6 },
        },
        fins: {
          tail: 1.32, girth: 1.2, laid: true, root: 1, tip: 5, ray: 1, play: [4, 5, 0.75], back: false, swing: [0.72, 5.4, 9, 0.7, 1.1], cloth: [0.95, 0.9, 0.17, 1.6], hem: [1, 0.9], sparks: 0.2, even: 0.35,
          sheets: [
            { point: true, tail: true, rays: 9, thin: 0.55, root: 4, at: [-0.33, -0.05, -0.33, -0.13], one: [4.94, -0.71, 0.02, -0.23, -0.26, 0.15, -2.02], other: [4.78, -0.73, -0.02, -0.12, -0.48, 0.21, -1.37] },
            { point: true, tail: true, rays: 7, thin: 0.55, root: 6, tip: 4, at: [-0.33, -0.03, -0.33, -0.1], one: [2.74, -0.88, -0.33, -0.2, -0.48, -0.76, -0.32], other: [2.72, -1, -0.38, -0.17, -0.47, -0.78, 0.05] },
            { point: true, tail: true, rays: 44, thin: 1.1, root: 6, tip: 4, ray: 6, streak: [1, 0, 0.5, 1.2, 0.8], at: [-0.4, 0.2, -0.4, 0.05], one: [5.27, -0.56, 0.57, 0.19, -0.14, -0.02, -1.23], other: [5.04, -0.36, 0.09, 0.1, 0.3, -0.12, -0.63] },
            { point: true, tail: true, rays: 40, thin: 0.65, root: 1, tip: 4, ray: 6, streak: [1, 0.45, 1, 1, 1], at: [-0.4, 0.1, -0.4, -0.08], one: [4.15, -0.51, 0.16, 0.42, -0.08, 0.05, -0.14], other: [4.16, -0.3, -0.1, 0.14, -0.02, 0.38, 0.35] },
            { tail: true, rays: 80, thin: 1.25, ray: 1, cut: [0.04, 4, 0.08, 0], at: [-0.4, 0.05, -0.4, -0.1], one: [5.48, -0.39, 0.14, 0.06, 0.3, -0.36, -0.11], other: [4.05, -0.2, -0.09, -0.15, -0.4, -0.01, 0.51], streak: [1, 0, 1, 1.4, 1] },
            { point: true, tail: true, rays: 60, thin: 1.1, root: 6, streak: [1, 0, 0.6, 1, 0.9], at: [-0.33, -0.23, -0.33, 0], one: [3.53, -0.1, -0.55, -0.3, -0.22, 0.27, -0.87], other: [3.66, -0.42, -0.12, 0.02, -0.19, -0.54, -1.2] },
            { point: true, tail: true, rays: 8, root: 6, tip: 6, at: [-0.4, 0.12, -0.4, 0], one: [1.53, -0.12, -0.07, 0.21, 0.43, 0.63, 0.28], other: [1.57, -0.01, 0, 0.18, 0.57, 0.72, 0.35] },
            { point: true, tail: true, rays: 44, thin: 0.42, root: 1, tip: 5, ray: 5, streak: [1, 0, 0.4, 0.8, 0.9], at: [-0.4, 0.02, -0.4, -0.14], one: [3.86, -0.54, -0.24, 0.1, -0.09, 0.01, 0.05], other: [3.97, -0.45, -0.29, -0.11, -0.2, 0.24, 0.73] },
            { point: true, rays: 34, at: [-0.88, -0.2, -0.59, -0.12], thin: 0.6, one: [1.38, -0.4, -0.39, 0.07, 0.01, -0.54, -0.56], other: [1.11, -0.01, 0, -0.29, -0.42, -0.66, -0.92] },
            { point: true, rays: 36, tip: 4, at: [-1.34, 0.46, -1.08, 0.42], one: [2.2, 0.56, 0.07, 0.1, -0.41, -0.67, -0.66], other: [1.79, -0.3, -0.26, -0.3, 0.02, -0.04, -0.59] },
            { point: true, rays: 28, thin: 0.9, at: [-1.55, -0.31, -1.2, -0.26], one: [1.29, -0.97, -0.79, -0.62, -0.42, 0.02, 0.47], other: [0.94, -0.56, -0.93, -0.95, -0.7, -0.2, -0.17] },
            { rays: 52, thin: 0.85, tip: 5, cut: [0.1, 3, 0.05, 0], at: [-2.88, 0.54, -1.79, 0.53], one: [2.17, 0.77, 0.65, 0.48, 0.09, -0.23, -0.19], other: [0.3, 0.8, 0.78, 0.78, 0.91, 1.23, 1.57], root: 4, streak: [1, 0, 0.42, 0.9, 0.95] },
            { rays: 60, thin: 0.85, tip: 5, cut: [0.02, 2, 0.26, 0], at: [-2.95, -0.41, -2.16, -0.4], one: [2.04, -1.2, -1.06, -0.66, -0.42, 0.13, 0.5], other: [0.6, -0.44, -0.45, -0.53, -0.67, -0.71, -0.72], root: 4, streak: [1, 0, 0.42, 0.9, 0.95] },
          ],
        },
      }],
      swim: { way: "circle", r: 0.34, turn: -0.18, at: [0.87, 0.49], wander: [0.12, 0.02], beat: 1.6, ripples: 0.4 },
      lit: 0,
      garden: {},
    },
    // A silver koi with an orange veil longer than itself, round the moon.
    {
      id: "silvermoon", name: "Silver moon",
      colours: ["#d8d2cc", "#e8874a", "#e6e0da", "#00303c", "#001620", "#d98d55"],
      labels: ["Silver", "Veil", "Moon", "Water", "Depth", "Threads"],
      // 3 the shade on its flank, 4 its body, 5 its rays, 6 white, 7 the veil far out, 8 its heart.
      inks: [[3, 0, 0.3], [0, "#98a0a4", 0.2], [5, "#ffc4ac", 0.55], [0, "#ffffff", 0.6], [3, 1, 0.55], [1, "#a8480f", 0.45]],
      school: [{
        x: 0, y: 0, turn: 0, long: 0.34, tile: { body: 0, fin: 1 },
        skin: {
          body: 4, rim: [6, 0.75], glow: 0.35, shadow: 0.1, rear: 1, scales: 1.25, ridge: 0, barbels: 1,
          patches: [[11.6, 0, 1.1, 1]],
          fine: { light: [6, 0.8], shade: [3, 0.75], hair: [6, 0.35], eyes: [6, 0.6], nape: 0.06, calm: 0.25, speckle: 0.2, gap: 0.5, soft: 0.5, crest: [6, 4, 0.09, 0.36, 0], back: [6, 0.85, 0.055, 0], collar: 0.4, barbel: 1 },
        },
        fins: {
          tail: 1.55, girth: 1, laid: true, root: 8, tip: 7, ray: 5, back: false, swing: [0.55, 5, 9, 5, 1.35], cloth: [0.95, 0.7, 0.2, 2], hem: [5, 0.5], even: 0.6,
          sheets: [
            { point: true, tail: true, rays: 44, thin: 0.75, at: [-0.42, 0.22, -0.42, -0.18], one: [3.28, -0.11, 0, -0.14, 0.02, -0.23, -0.42], other: [3.51, 0.05, -0.35, -0.4, -0.14, 0.64, 0.64] },
            { point: true, tail: true, rays: 26, thin: 0.9, at: [-0.4, 0.16, -0.4, 0.1], one: [3.76, 0.09, 0.97, 0.42, -0.12, -0.18, 0.01], other: [3.64, 0.05, 0.27, 0.72, 0.25, -0.27, 0.46] },
            { tail: true, rays: 40, cut: [0.03, 5, -0.05, 0], at: [-0.4, 0.05, -0.4, 0.15], one: [2.5, 0.02, 0.11, 0.1, 0.08, 0.08, 0.07], other: [1.91, 0.17, 0.42, 0.61, 0.49, 0.26, 0.22] },
            { tail: true, rays: 60, thin: 1.1, cut: [0.04, 9, 0.03, 0.012], streak: [6, 0, 0.45, 0.6, 0.6], at: [-0.42, 0.42, -0.42, 0.02], one: [5.93, 0.06, -0.07, 0.06, 0.46, -0.36, -0.83], other: [5.71, -0.05, -0.17, 0.04, -0.03, 0.19, 0.32] },
            { point: true, tail: true, rays: 60, thin: 1.1, streak: [6, 0.5, 1, 0.5, 0.6], at: [-0.42, 0.41, -0.42, -0.14], one: [7.26, -0.06, -0.14, 0.14, -0.14, -0.13, -0.04], other: [7.39, -0.13, -0.05, -0.07, -0.33, 0.38, 0.36] },
            { point: true, tail: true, rays: 5, solid: 0.8, root: 6, tip: 5, ray: 6, at: [-0.7, 0.02, -0.7, -0.02], one: [3, 0, 0, 0, 0, 0, 0], other: [3, 0, 0, 0, 0, 0, 0] },
            { point: true, rays: 34, thin: 0.42, at: [-0.52, -0.27, -0.37, -0.01], one: [1.36, -1, -0.78, -0.32, 0.06, 0.27, 0.4], other: [1.18, -0.09, -0.18, -0.56, -0.91, -0.55, 0.09] },
            { point: true, rays: 32, thin: 0.42, at: [-1.46, -0.4, -1.29, -0.14], one: [1.53, -0.84, -0.69, -0.34, -0.07, 0.17, 0.43], other: [1.38, -0.36, -0.39, -0.66, -0.84, -0.3, 0.39] },
            { point: true, rays: 32, thin: 0.42, at: [-1.5, 0.36, -1.25, 0.18], one: [1.12, 1.31, 1.08, 0.62, 0.31, 0.1, -0.1], other: [0.97, 0.58, 0.68, 1.08, 1.35, 0.79, -0.03] },
            { point: true, rays: 32, thin: 0.42, at: [-2.17, -0.52, -2, -0.28], one: [1.37, -0.95, -0.76, -0.44, -0.13, 0.16, 0.38], other: [1.21, -0.39, -0.45, -0.7, -0.93, -0.45, 0.3] },
            { point: true, rays: 32, thin: 0.42, at: [-2.65, 0.48, -2.41, 0.32], one: [1.24, 1.37, 1.16, 0.8, 0.48, 0.2, -0.01], other: [1.08, 0.73, 0.81, 1.09, 1.35, 0.87, 0.09] },
            { point: true, rays: 38, thin: 0.45, streak: [1, 0.1, 0.9, 0.8, 0.6], at: [-3.39, -0.49, -3.1, -0.35], one: [1.61, -1.6, -1.38, -0.95, -0.57, -0.13, 0.37], other: [1.29, -0.67, -0.71, -1, -1.43, -1.16, -0.52] },
            { point: true, rays: 38, thin: 0.45, streak: [1, 0.1, 0.9, 0.8, 0.6], at: [-3.39, 0.49, -3.1, 0.35], one: [1.61, 1.6, 1.38, 0.95, 0.57, 0.13, -0.37], other: [1.29, 0.67, 0.71, 1, 1.43, 1.16, 0.52] },
          ],
        },
      }],
      swim: { way: "circle", r: 0.24, turn: 0.19, wander: [0, 0], beat: 1.5, ripples: 0.8 },
      sign: ["moon", 2],
      pool: [0.5, 0.5, 1],
      garden: {
        inks: [2, [3, "#4793a8", 0.5]],
        groups: [{ at: [0.5, 0.5], under: true, things: [["glow", 0, 0, 58, 0, 1, 0.75], ["moon", 0, 0, 33, 0, 0]] }],
      },
    },
    // A slate blue koi with coral in its fins under a cherry branch, petals all over violet water.
    {
      id: "slateblossom", name: "Slate blossom",
      colours: ["#dfe0f6", "#dc8d99", "#6a68ba", "#352a70", "#1a1248", "#b492c1"],
      labels: ["Scales", "Fin blush", "Koi", "Water", "Depth", "Blossom"],
      // 3 the body, 4 its veils, 5 their rays, 6 white, 7 its shade, 8 its barbels.
      inks: [[2, "#4a4fa8", 0.3], [2, 3, 0.3], [2, 0, 0.42], [0, "#ffffff", 0.5], [2, 4, 0.55], ["#ffffff", 1, 0.25]],
      school: [{
        x: 0.95, y: 0.5, turn: 3.3, long: 0.32, v: 0.052,
        skin: {
          body: 3, rim: [0, 0.65], glow: 0.3, shadow: 0, rear: 0.3, scales: 1.25, ridge: 0, barbels: 1.8,
          fine: { light: [0, 1], shade: [7, 0.8], hair: [0, 0.6], eyes: [0, 0.35], split: 0.35, speckle: 0.95, gap: 0.35, crest: [3, 0, 0.11, 0.46, 0.2], back: [0, 0.8, 0.28, -0.14], collar: 0.9, barbel: 8 },
        },
        fins: {
          tail: 1.36, girth: 0.3, laid: true, root: 4, tip: 4, ray: 5, back: false, swing: [0.62, 5.2, 8.5, 1.1, 0.9], cloth: [0.8, 0.9, 0.42, 1.25], hem: [0, 0.6], even: 0.45,
          // (The last is the white line down its back, on into the tail without a break.)
          sheets: [
            { tail: true, rays: 34, cut: [0.02, 5, -0.03, 0.02], streak: [1, 0.3, 1, 1.1, 1], at: [-0.08, -0.03, -0.06, -0.01], one: [1.83, -1.41, -0.98, -0.93, -0.77, -0.08, 0.3], other: [1.73, -0.24, -0.37, -0.33, -0.41, -0.62, -0.84] },
            { tail: true, point: true, rays: 26, thin: 0.42, streak: [1, 0, 0.2, 1, 1], at: [1.31, -0.09, 1.31, -0.09], one: [3.72, -0.39, -0.21, 0.63, 0.27, -0.63, -0.67], other: [3.93, -0.23, -0.68, 0.3, -0.5, -0.11, 1.67] },
            { tail: true, point: true, rays: 26, thin: 0.55, streak: [1, 0.8, 1, 1, 1], at: [1.31, 0.02, 1.31, -0.09], one: [3.87, -0.15, 0.23, 0.7, -0.36, -0.61, -1.09], other: [3.72, -0.39, -0.21, 0.63, 0.27, -0.63, -0.67] },
            { tail: true, point: true, rays: 34, streak: [1, 0.35, 0.7, 1, 0.9], at: [-0.08, 0, -0.13, 0.02], one: [3.52, -0.27, -0.1, -0.29, -0.39, 0.4, 1.37], other: [3.41, -0.31, 0.02, -0.05, 0.09, 0.63, -1.15] },
            { tail: true, point: true, rays: 34, thin: 1.1, streak: [1, 0, 0.95, 1.1, 0.75], at: [-0.16, 0.09, -0.13, 0], one: [3.38, -0.07, 0.36, 0.3, 0.21, 0.5, 0.76], other: [3.86, -0.23, 0.05, -0.06, 0.31, 0.97, 1.72] },
            { tail: true, point: true, rays: 30, thin: 1.1, streak: [1, 0, 0.3, 0.5, 0.5], at: [-0.28, 0.02, -0.23, 0.01], one: [2.55, -0.3, -0.35, -0.32, -0.57, -0.79, 0.3], other: [2.64, -0.22, -0.1, 0.14, -0.68, -1.25, -0.18] },
            { tail: true, point: true, rays: 9, streak: [1, 0, 0.6, 1, 0.9], at: [-0.21, 0.1, -0.15, 0.06], one: [1.05, 0.51, 0.58, 0.54, 0.67, 1.08, 1.62], other: [1.11, 0.3, 0.4, 0.52, 0.89, 1.49, 1.78] },
            { rays: 12, thin: 0.6, at: [-1.37, -0.17, -0.86, -0.11], one: [0.94, -0.58, -0.31, -0.17, -0.31, -0.5, -0.51], other: [0.27, -0.63, -0.63, -0.63, -0.63, -0.63, -0.63], cut: [0.1, 0, 0, 0] },
            { rays: 22, cut: [0.14, 0, 0, 0], at: [-1.65, 0.5, -1.4, 0.4], one: [1.95, 0.82, 0.59, 0.1, -0.12, -0.32, -0.44], other: [0.49, 0.25, 0.22, 0.22, 0.4, 0.61, 0.71], streak: [1, 0.15, 0.95, 1, 1] },
            { rays: 18, cut: [0.06, 4, -0.04, 0], at: [-1.97, 0.53, -1.68, 0.51], one: [0.78, 1.01, 0.99, 0.87, 0.62, 0.01, -0.63], other: [0.28, 0.74, 0.74, 0.74, 0.74, 0.74, 0.74], streak: [1, 0.15, 0.95, 1, 1] },
            { rays: 22, cut: [0.1, 4, -0.03, 0], at: [-2.05, -0.33, -1.77, -0.27], one: [1.57, -1.11, -0.7, -0.23, -0.24, -0.12, 0.54], other: [0.31, 0.23, 0.23, 0.23, 0.23, 0.23, 0.23], streak: [1, 0.15, 0.95, 1, 1] },
            { rays: 34, thin: 1.1, cut: [0.13, 5, -0.05, 0], at: [-3.14, -0.48, -2.79, -0.49], one: [2.31, -1.32, -1.21, -0.8, -0.74, -0.33, 0.2], other: [0.71, 0.01, 0.05, 0.02, -0.25, -0.55, -0.96], streak: [1, 0.18, 0.85, 1, 1] },
            { rays: 34, thin: 1.1, cut: [0.13, 5, -0.05, 0], at: [-3.18, 0.48, -2.79, 0.52], one: [2.54, 0.85, 1.25, 0.71, 0.18, 0.33, -0.1], other: [0.77, 0.18, 0.14, 0.24, 0.52, 0.61, 0.62], streak: [1, 0.18, 0.85, 1, 1] },
            { back: true, point: true, rays: 3, solid: 0.95, root: 6, tip: 0, ray: 6, at: [-2.38, 0.04, -2.38, 0.03], one: [4.9, 0.07, 0.01, -0.14, -0.05, -0.06, 0.6], other: [4.94, 0.05, 0, -0.17, -0.03, -0.04, 0.62] },
          ],
        },
      }],
      swim: { calm: 0.42, margin: 0.75, beat: 1.8, ripples: 0.6 },
      sign: ["blossom", 5],
      pool: [0.48, 0.3, 1.1],
      lit: 0.05,
      garden: {
        inks: [[5, 0, 0.12], "#4a3154", [5, "#7a4a8c", 0.3], 5],
        groups: [
          // (Each petal drifts on its own.)
          ...CHERRY.loose.map(([x, y, size, turn, strength], i) => ({ at: [x, y], bob: 3, sway: 0.5, drift: [0.002 + 0.0007 * (i % 4), 0.0008 * ((i % 3) - 1)], things: [["loose", 0, 0, size, turn, 3, strength]] })),
          { at: [1, 0], sway: 0.012, bob: 1.5, things: cherryBranch() },
        ],
      },
    },
    // Three koi abreast, an orange one, a white one and a black one, their tails parted into long
    // ribbons, and the shadow of a maple's branch over the water.
    {
      id: "trio", name: "Trio",
      colours: ["#f1ece0", "#f2741b", "#121e24", "#003a3e", "#001b1e", "#d9a877"],
      labels: ["White koi", "Orange koi", "Black koi", "Water", "Depth", "Fin light"],
      // 3 light on fins, 4 the white one, 5 the black one, 6 the light on that, 7 the white one's shade, 8 the gold on the orange one's scales.
      inks: [[0, 5, 0.6], [0, "#4a5452", 0.08], 2, [2, 0, 0.27], [0, "#4a5452", 0.55], [1, "#ffd27a", 0.6]],
      school: [
        {
          x: 0, y: 0, turn: 0, long: 0.25, slot: [0.33, -0.05],
          skin: {
            body: 1, rim: [8, 0.6], glow: 0.6, shadow: 0.1, rear: 0.9, scales: 1.15, ridge: 0, barbels: 0.5,
            fine: { light: [8, 0.85], shade: [2, 0.12], eyes: [3, 0.5], nape: 0.06, calm: 0.3, collar: 0.05, speckle: 0.3, back: [0, 1, 0.09, 0], crest: [0, 0, 0, 0.4, 0], barbel: 1 },
          },
          fins: {
            tail: 0.98, girth: 0.9, laid: true, root: 1, tip: 1, ray: 1, back: false, swing: [0.5, 4, 9, 0.9, 1.1], cloth: [0.95, 0.5, 0.05, 1.05], hem: [3, 0.35], even: 0.8,
            sheets: [
              { tail: true, point: true, rays: 9, cut: [0, 0, 0, 0.12], at: [-0.41, 0.14, -0.39, -0.06], one: [3.26, -0.05, 0.39, 0.29, -0.02, -0.11, 0.15], other: [3.27, -0.03, 0.36, 0.29, 0.05, -0.05, 0.58] },
              { tail: true, point: true, rays: 18, cut: [0, 0, 0, 0.12], at: [-0.39, 0, -0.41, -0.22], one: [3.46, 0.19, 0.01, 0.03, -0.48, -0.57, 0.15], other: [3.43, -0.21, -0.24, 0.23, -0.46, -0.21, 0.52] },
              { tail: true, point: true, rays: 22, cut: [0, 0, 0, 0.12], at: [-0.39, 0.19, -0.41, -0.05], one: [4.42, 0.05, 0.46, -0.14, -0.13, -0.41, 0.7], other: [4.49, -0.38, 0.57, -0.17, -0.1, -0.09, 0.84] },
              { rays: 26, cut: [0.15, 9, -0.03, 0.01], at: [-3.28, 0.31, -2.73, 0.34], one: [1.68, 0.63, 0.9, 0.99, 0.57, 0.1, -0.08], other: [0.57, 0.44, 0.43, 0.4, 0.39, 0.66, 1] },
              { rays: 26, cut: [0.15, 9, -0.03, 0.01], at: [-3.23, -0.35, -2.65, -0.39], one: [1.55, -0.84, -1.02, -0.9, -0.55, -0.21, 0.07], other: [0.53, -0.72, -0.74, -0.81, -0.91, -1.13, -1.34] },
              { rays: 20, cut: [0.1, 7, -0.03, 0.01], at: [-1.72, 0.2, -1.17, 0.1], one: [1.73, 0.29, 0.97, 0.45, 0.1, 0.18, 0.16], other: [0.62, 0.44, 0.44, 0.45, 0.51, 0.67, 0.79] },
              { rays: 20, cut: [0.1, 7, -0.03, 0.01], at: [-1.79, -0.27, -1.27, -0.3], one: [1.34, -1.1, -0.77, -0.15, 0.04, 0.05, 0.21], other: [0.5, -0.35, -0.37, -0.44, -0.5, -0.51, -0.52] },
              { rays: 9, cut: [0.1, 0, 0, 0.02], at: [-0.88, -0.24, -0.53, -0.26], one: [0.69, -0.58, -0.46, -0.29, -0.16, -0.11, -0.09], other: [0.26, -0.34, -0.34, -0.36, -0.42, -0.47, -0.51] },
              { back: true, point: true, rays: 12, solid: 0.7, at: [-2.84, -0.06, -2.73, -0.06], one: [2.32, 0.08, 0.1, 0.33, 0.16, -0.12, -0.18], other: [2.18, 0, 0.04, 0.06, 0.04, 0.02, 0.04] },
            ],
          },
        },
        {
          x: 0, y: 0, turn: 0, long: 0.24, slot: [0, 0.14],
          skin: {
            body: 4, rim: [0, 0.6], glow: 0.35, shadow: 0.1, rear: 0.9, scales: 1.15, ridge: 0, barbels: 0.5,
            fine: { light: [0, 0.6], shade: [7, 0.75], eyes: [7, 0.5], nape: 0.06, calm: 0.55, collar: 0.05, speckle: 0.6, gap: 0.12, back: [0, 0.95, 0.14, 0], crest: [0, 0, 0, 0.4, 0], barbel: 0 },
          },
          fins: {
            tail: 0.9, girth: 0.9, laid: true, root: 4, tip: 3, ray: 3, back: false, swing: [0.5, 4, 9, 0.9, 1.1], cloth: [0.95, 0.5, 0.06, 1], hem: [3, 0.3], even: 0.8,
            sheets: [
              { tail: true, point: true, rays: 16, cut: [0, 0, 0, 0.12], at: [-0.4, 0.02, -0.4, -0.18], one: [3.27, -0.05, -0.1, -0.35, -0.41, 0.23, 0.23], other: [3.39, -0.01, -0.19, -0.44, -0.28, 0.27, 0.99] },
              { tail: true, point: true, rays: 20, cut: [0, 0, 0, 0.12], at: [-0.4, 0.19, -0.4, -0.01], one: [3.98, -0.21, 0.83, 0.27, 0.06, -0.34, -0.47], other: [3.83, -0.22, 0.28, 0.57, 0.11, 0, -0.33] },
              { tail: true, point: true, rays: 22, cut: [0, 0, 0, 0.12], at: [-0.4, 0.11, -0.4, -0.11], one: [4.18, -0.1, 0.4, 0.09, -0.26, -0.24, -0.1], other: [4.12, -0.08, 0.07, -0.12, 0.05, -0.03, 0.39] },
              { rays: 26, cut: [0.15, 9, -0.03, 0.01], at: [-3.19, 0.35, -2.56, 0.43], one: [1.6, 0.73, 0.99, 0.73, 0.42, 0.23, -0.05], other: [0.43, 0.29, 0.28, 0.3, 0.38, 0.62, 0.94] },
              { rays: 26, cut: [0.15, 9, -0.03, 0.01], at: [-3.16, -0.34, -2.45, -0.39], one: [1.63, -1.01, -0.99, -0.8, -0.44, -0.18, -0.05], other: [0.42, -0.69, -0.69, -0.74, -0.86, -1.08, -1.32] },
              { rays: 20, cut: [0.1, 7, -0.03, 0.01], at: [-1.57, 0.25, -0.96, 0.23], one: [1.44, 0.64, 0.72, 0.47, 0.05, -0.01, 0.19], other: [0.46, 0.13, 0.12, 0.21, 0.45, 0.7, 0.94] },
              { rays: 20, cut: [0.1, 7, -0.03, 0.01], at: [-1.89, -0.25, -1.4, -0.23], one: [1.47, -0.9, -0.39, -0.1, -0.26, -0.08, 0.66], other: [0.6, -0.35, -0.42, -0.55, -0.52, -0.42, -0.38] },
              { rays: 9, cut: [0.1, 0, 0, 0.02], at: [-1.05, -0.24, -0.67, -0.15], one: [0.81, -0.34, -0.28, -0.08, 0.1, 0.38, 0.83], other: [0.29, -0.36, -0.36, -0.34, -0.27, -0.19, -0.14] },
              { back: true, point: true, rays: 12, solid: 0.7, at: [-2.7, 0.06, -2.59, 0.05], one: [2.15, 0.08, 0.18, 0.25, 0.11, -0.16, -0.4], other: [2.01, 0.01, 0, 0.06, 0.08, -0.08, -0.16] },
            ],
          },
        },
        {
          x: 0, y: 0, turn: 0, long: 0.255, slot: [-0.34, -0.08], tile: { body: [2, 0, 0.12], fin: [2, 0, 0.3] },
          skin: {
            body: 5, rim: [6, 0.5], glow: 0.35, shadow: 0, rear: 0.9, scales: 1.15, ridge: 0, barbels: 0.6,
            fine: { light: [6, 0.8], shade: [2, 0.3], hair: [6, 0.4], eyes: [6, 0.5], nape: 0.06, collar: 0.1, speckle: 0.2, back: [6, 0.7, 0.1, 0], crest: [0, 0, 0, 0.4, 0], barbel: 6 },
          },
          fins: {
            tail: 0.86, girth: 0.9, laid: true, root: 5, tip: 5, ray: 6, back: false, swing: [0.5, 4, 9, 0.9, 1.1], cloth: [1, 0.6, 0.35, 1.1], hem: [6, 0.25], even: 0.8,
            sheets: [
              { tail: true, point: true, rays: 10, cut: [0, 0, 0, 0.12], at: [-0.4, 0.08, -0.4, -0.08], one: [2.68, -0.01, 0.04, -0.09, -0.18, -0.14, -0.32], other: [2.72, -0.12, 0.23, -0.27, -0.45, 0.21, 0.27] },
              { tail: true, point: true, rays: 18, cut: [0, 0, 0, 0.12], at: [-0.41, 0.05, -0.39, -0.17], one: [2.42, 0.35, -0.14, -0.28, -0.59, -0.89, -0.25], other: [2.29, 0.41, -0.63, -0.54, -0.37, -0.24, 0.35] },
              { tail: true, point: true, rays: 16, cut: [0, 0, 0, 0.12], at: [-0.41, 0.1, -0.39, -0.1], one: [3.73, -0.03, 0.27, 0.03, -0.16, -0.25, -0.11], other: [3.73, 0.03, 0.16, -0.12, -0.2, -0.09, 0.73] },
              { tail: true, point: true, rays: 16, cut: [0, 0, 0, 0.12], at: [-0.43, 0.18, -0.37, -0.02], one: [3.82, 0.31, 0.3, 0.79, 0.38, -0.1, -0.1], other: [3.71, 0.3, 0.22, 0.59, 0.48, 0.25, 0.1] },
              { tail: true, point: true, rays: 20, cut: [0, 0, 0, 0.12], at: [-0.42, 0.14, -0.38, -0.08], one: [4.33, 0.08, 0.37, 0.45, 0.06, -0.34, -0.66], other: [4.11, 0.14, 0.27, 0.19, 0.16, -0.11, -0.05] },
              { rays: 26, cut: [0.15, 9, -0.03, 0.01], at: [-3.27, 0.37, -2.61, 0.46], one: [1.75, 0.79, 1, 0.73, 0.42, 0.13, -0.03], other: [0.47, 0.09, 0.09, 0.33, 0.8, 1.04, 1.18] },
              { rays: 26, cut: [0.15, 9, -0.03, 0.01], at: [-3.27, -0.33, -2.72, -0.45], one: [1.68, -1.06, -1.15, -0.96, -0.63, -0.31, 0.06], other: [0.52, -0.76, -0.75, -0.79, -0.88, -1.06, -1.3] },
              { rays: 20, cut: [0.1, 7, -0.03, 0.01], at: [-1.87, -0.29, -1.23, -0.31], one: [1.39, -1.12, -0.75, -0.37, -0.29, -0.23, -0.18], other: [0.61, -0.63, -0.65, -0.77, -0.86, -0.82, -0.78] },
              { rays: 9, cut: [0.1, 0, 0, 0.02], at: [-0.55, -0.16, -0.16, -0.17], one: [0.93, -0.71, -0.59, -0.47, -0.53, -0.52, -0.47], other: [0.37, -0.61, -0.61, -0.64, -0.72, -0.75, -0.76] },
              { back: true, point: true, rays: 10, at: [-2.71, 0.05, -2.4, 0.05], one: [2.19, 0.01, 0.09, 0.5, 0.5, 0.1, 0.15], other: [1.78, 0.2, 0.17, 0.22, 0.23, 0.26, 0.64] },
              { back: true, rays: 14, point: true, solid: 0.7, at: [-2.54, 0.06, -2.49, 0.05], one: [2.47, 0.21, 0.16, 0.24, 0.19, 0.16, 0.04], other: [2.51, 0.03, 0.02, 0.11, 0.04, 0.08, 0.52] },
            ],
          },
        },
      ],
      swim: { way: "abreast", wheel: 0, calm: 0.38, margin: 1.3, most: 0.4, v: 0.049, beat: 1.8, ripples: 0.7 },
      pool: [0.45, 0.28, 1.35],
      lit: 0.02,
      garden: { inks: [[4, "#000000", 0.6]], groups: mapleShade() },
    },
    // A white koi with scarlet blocks and copper veils longer than itself, among maple leaves.
    {
      id: "whitescarlet", name: "White scarlet",
      colours: ["#f3e3cf", "#e0351f", "#e5803e", "#002d31", "#001e23", "#c8622d"],
      labels: ["White", "Scarlet", "Fins", "Water", "Depth", "Maple leaves"],
      // 3 its fins, 4 their bright rays, 5 their dense heart, 6 its shade, 7 the scarlet's edges, 8 the scarlet on it.
      inks: [[2, 1, 0.12], [2, "#ffc49a", 0.3], [2, 1, 0.38], [0, "#6a4a32", 0.62], [2, "#ffb347", 0.55], [1, "#ff5a1e", 0.35]],
      school: [{
        x: 0.95, y: 0.5, turn: 3.3, long: 0.36, v: 0.052,
        skin: {
          body: 0, rim: [0, 0.4], glow: 0.18, shadow: 0.25, rear: 0.9, scales: 0.78, ridge: 0, barbels: 2.4,
          fine: {
            light: [0, 0.35], shade: [6, 0.75], hair: [0, 0.3], eyes: [6, 0.6], split: 0.2, speckle: 0.35, nape: 0.05, calm: 0.55, slim: 0.5, back: [0, 0.45, 0.08, 0.05], crest: [0, 0, 0, 0.4, 0], barbel: 4,
            blocks: { ink: 8, hem: [7, 0.55], at: [
              [0.6, 0.02, 0.2, 0.28], [1.01, -0.06, 0.23, 0.35], [1.16, 0.26, 0.13, 0.14], [0.81, 0.43, 0.08, 0.11, -0.26], [1.99, -0.43, 0.42, 0.15, -0.42], [2.76, -0.78, 0.11, 0.064, -0.42],
              [3.35, 0.48, 0.39, 0.33], [3.5, 0.04, 0.24, 0.28], [3.65, -0.51, 0.31, 0.35], [4.94, -0.41, 0.43, 0.47, 0.07], [5.31, 0.39, 0.49, 0.35],
              [7.24, 0.36, 0.5, 0.28, -0.07], [7.7, -0.21, 0.46, 0.15, -0.14], [10.79, -0.11, 0.34, 0.1, -0.07],
            ] },
          },
        },
        fins: {
          tail: 1.3, girth: 0.9, laid: true, root: 3, tip: 3, ray: 4, back: false, swing: [0.82, 5.2, 9, 0.9, 1], cloth: [0.9, 0.55, 0.09, 1.4], hem: [4, 0.6], even: 0.7,
          sheets: [
            { tail: true, point: true, rays: 34, at: [1.39, -0.11, 1.61, 0.08], one: [2.19, -0.64, -0.57, -0.01, 0.57, 0.59, 0.76], other: [1.72, -0.35, -0.27, 0.07, 0.15, 0.22, 0.41] },
            { tail: true, point: true, rays: 38, at: [-0.33, -0.18, -0.09, 0.01], one: [2.78, 0.08, -0.3, -0.87, -0.64, -0.78, 0.62], other: [2.74, -0.07, -0.18, -0.51, -0.85, -1.44, 0.34] },
            { tail: true, point: true, rays: 50, at: [-0.49, 0.08, -0.19, -0.04], one: [5.35, 0.4, 0.31, 0.1, 0.28, -0.65, -0.71], other: [4.81, 0.24, -0.49, 0.38, 0.36, -0.21, -0.13] },
            { tail: true, point: true, rays: 50, root: 5, solid: 0.25, thin: 1.4, at: [-0.2, 0, -0.17, -0.04], one: [3.2, 0.22, 0.25, 0.1, 0.15, -0.1, -0.5], other: [3.2, 0.02, -0.35, -0.15, 0.3, 0.25, 0] },
            { point: true, rays: 38, at: [-3.21, 0.44, -2.81, 0.43], one: [2.49, 0.66, 0.97, 0.63, -0.3, -0.1, -0.22], other: [1.59, 0.09, 0.09, 0.32, 0.58, 0.74, 0.67] },
            { point: true, rays: 38, at: [-3.26, -0.44, -2.76, -0.44], one: [1.96, -1.39, -1.25, -0.95, -0.67, -0.33, 0.13], other: [1.62, -0.37, -0.68, -0.85, -1.46, -1.72, -0.07] },
            { point: true, rays: 26, at: [-2.32, 0.39, -1.96, 0.31], one: [2.41, 0.18, 0.17, 0.43, -0.03, -0.44, -1.21], other: [1.89, -0.08, -0.21, 0.09, 0.57, 0.08, -0.79] },
            { point: true, rays: 24, at: [-1.98, -0.36, -1.38, -0.3], one: [1.51, -0.46, -0.6, -0.6, -0.32, 0.06, 0.53], other: [0.83, -0.24, -0.33, -0.57, -0.8, -0.75, -0.38] },
            { point: true, rays: 10, at: [-1.21, -0.25, -0.92, -0.2], one: [0.98, -0.46, -0.46, -0.47, -0.47, -0.51, -0.6], other: [0.76, -0.29, -0.33, -0.5, -0.62, -0.73, -0.78] },
            { back: true, point: true, rays: 9, root: 0, tip: 3, ray: 0, thin: 0.75, streak: [8, -0.1, 1.1, 0.24, 1], at: [-2.56, 0.08, -2.54, 0.05], one: [2.77, -0.04, -0.05, -0.08, 0.27, 0.7, 1.13], other: [2.78, -0.15, -0.1, -0.07, 0.28, 0.8, 1.28] },
            { back: true, point: true, rays: 10, root: 0, tip: 3, ray: 0, thin: 0.75, at: [-2.07, 0.03, -2.04, 0], one: [2.56, -0.1, -0.1, 0.17, 0.35, 0.83, 1.65], other: [2.61, -0.24, -0.08, 0.18, 0.25, 1.05, 1.86] },
          ],
        },
      }],
      swim: { calm: 0.38, margin: 0.75, beat: 1.5, ripples: 0.7 },
      sign: ["maple", 5],
      pool: [0.5, 0.4, 1.3],
      lit: 0.02,
      garden: {
        inks: [5, [5, 3, 0.35]],
        groups: [
          { at: [0.226, 0.227], bob: 4, sway: 0.12, drift: [0.003, 0.0007], things: [["maple", 0, 0, 45, 3.8, 0]] },
          { at: [0.341, 0.79], bob: 4, sway: 0.12, drift: [0.0035, -0.0008], things: [["maple", 0, 0, 30, 4, 1]] },
          { at: [0.83, 0.2], bob: 4, sway: 0.12, drift: [0.0027, 0.0005], things: [["maple", 0, 0, 35, 0.8, 1]] },
        ],
      },
    },
    // A white koi and an indigo one after each other's tail, on water that's nearly black.
    {
      id: "yinyang", name: "Yin yang",
      colours: ["#f3f2ee", "#c98d62", "#cfb49a", "#002036", "#000f22", "#11297a"],
      labels: ["White koi", "Gold", "Fin roots", "Water", "Depth", "Indigo koi"],
      // 3 the blue between the white one's rays, 4 the indigo one, 5 the white one's shade, 6 the light on the indigo one, 7 the white one's fins at the root, 8 the white one.
      inks: [[3, "#3a78b0", 0.5], [5, 4, 0.36], [0, [3, "#6f8fae", 0.5], 0.5], [5, "#7684e0", 0.5], [2, 0, 0.12], [0, 2, 0.16]],
      school: [
        {
          x: 0, y: 0, turn: 0, long: 0.29,
          skin: {
            body: 8, rim: [0, 0.5], glow: 0.32, shadow: 0, rear: 1.7, scales: 1.05, ridge: 0, barbels: 0.8,
            fine: { light: [0, 0.75], shade: [5, 1], hair: [0, 0.3], eyes: [5, 0.6], calm: 0.32, speckle: 0.15, back: [0, 0.6, 0.12, 0], crest: [0, 0, 0, 0.8, 0], barbel: 7 },
          },
          fins: {
            tail: 1.32, girth: 1.7, laid: true, root: 7, tip: 3, ray: 0, back: false, swing: [0.4, 6, 10, 1.5, 2.4], cloth: [0.9, 0.32, 0.42, 1.15], hem: [0, 0.5], even: 0.8,
            sheets: [
              { tail: true, point: true, rays: 40, ray: 7, at: [-0.4, -0.12, -0.4, -0.02], one: [5.61, -0.62, -0.58, 0.38, -0.29, 0.21, 1.19], other: [5.11, -0.05, 0.04, 0.01, -0.11, 0.02, -0.11] },
              { tail: true, point: true, rays: 12, at: [-0.4, -0.14, -0.4, -0.08], one: [2.94, 0.04, -1.09, -0.69, 0.73, -0.64, 1.51], other: [2.69, 0.06, -0.73, -0.71, 0.47, -0.46, 0.53] },
              { tail: true, point: true, rays: 7, root: 3, thin: 0.8, at: [1.6, -0.77, 1.6, -0.67], one: [1.77, 0.25, -0.67, -0.19, 0.31, 0.07, -0.46], other: [1.78, 0.41, -0.49, -0.31, 0.3, -0.16, -0.71] },
              { tail: true, point: true, rays: 42, streak: [7, 0, 0.45, 0.7, 0.8], at: [-0.4, 0.14, -0.4, 0.04], one: [3.05, -0.16, 0.98, 0.72, -0.2, -0.95, -0.22], other: [2.53, 0.05, 0.05, 0.02, 0.12, 0.23, 0.26] },
              { tail: true, point: true, rays: 30, root: 0, at: [0.4, 0.1, 0.4, 0], one: [4.25, 0.04, 0.1, 0.55, 0.62, -0.55, -0.2], other: [4.1, -0.05, 0, -0.05, 0.1, 0.35, 0.5] },
              { tail: true, point: true, rays: 26, root: 0, tip: 7, solid: 0.25, at: [-0.3, -0.1, -0.3, 0.1], one: [6.17, -0.08, -0.02, -0.12, 0.06, 0.02, 0.3], other: [6.25, 0.06, 0.05, 0.1, 0.16, -0.34, -0.06] },
              { tail: true, point: true, rays: 7, solid: 0.6, root: 0, tip: 7, at: [-0.5, -0.18, -0.5, 0.18], one: [3.71, -0.02, 0.12, 0.08, 0.03, -0.02, -0.02], other: [3.71, -0.01, -0.06, -0.03, -0.02, -0.13, -0.1] },
              { point: true, rays: 28, at: [-3.45, 0.31, -3.04, 0.4], one: [1.15, 1.6, 1.45, 1.22, 1.02, 0.9, 0.85], other: [1.4, 0.55, 0.55, 0.65, 1.6, 2.35, 2.3] },
              { point: true, rays: 28, at: [-3.4, -0.32, -3.05, -0.36], one: [0.95, -1.55, -1.4, -1.18, -1, -0.9, -0.85], other: [1.12, -0.6, -0.6, -0.7, -1.6, -2.3, -2.25] },
              { rays: 16, cut: [0.05, 3, -0.05, 0], at: [-2.62, 0.31, -2.35, 0.35], one: [0.9, 1.35, 1.1, 0.8, 0.6, 0.5, 0.45], other: [0.7, 0.4, 0.4, 0.42, 0.45, 0.5, 0.5] },
              { point: true, rays: 9, at: [-1.46, 0.25, -1.2, 0.21], one: [0.54, 0.76, 0.75, 0.71, 0.78, 1.42, 2.21], other: [0.48, 0.81, 0.86, 1.05, 1.36, 1.72, 2] },
              { point: true, rays: 12, at: [-1.49, -0.28, -1.26, -0.21], one: [1.45, -0.76, -0.35, -0.04, 0.22, 0.57, 0.48], other: [1.1, -0.93, -0.3, 0.01, 0, -0.32, -0.84] },
              { point: true, rays: 12, at: [-1.23, -0.22, -0.92, -0.14], one: [1.05, -0.41, -0.36, 0.12, 0.3, 0.51, 0.92], other: [0.63, -0.35, -0.3, -0.07, 0.05, -0.2, -0.45] },
              { back: true, rays: 28, thin: 1.4, cut: [0.14, 4, -0.06, 0.03], at: [-2.57, -0.05, -2.51, -0.06], one: [1.39, -0.42, -0.46, -0.51, -0.61, -0.76, -0.72], other: [1.57, -0.11, -0.17, -0.09, -0.19, -0.24, -0.34] },
            ],
          },
        },
        {
          x: 0, y: 0, turn: 0, long: 0.31,
          skin: {
            body: 4, rim: [6, 0.3], glow: 0.48, shadow: 0, rear: 1.7, scales: 0.95, ridge: 0, barbels: 1,
            fine: { light: [6, 0.55], shade: [4, 0.25], hair: [6, 0.4], eyes: [0, 0.8], calm: 0.15, back: [6, 0.6, 0.05, 0], crest: [0, 0, 0, 0.4, 0], barbel: 1 },
          },
          fins: {
            tail: 1.03, girth: 1.7, laid: true, root: 4, tip: 4, ray: 6, back: false, swing: [0.38, 5.4, 10, 1.5, 2.4], cloth: [0.95, 0.6, 0.65, 0.7], hem: [6, 0.55], even: 0.6,
            sheets: [
              { tail: true, point: true, rays: 14, at: [-0.38, -0.07, -0.42, -0.17], one: [2.75, 0.04, -0.88, -0.4, 0.23, -0.3, -1.5], other: [2.68, -0.35, -1.04, -0.44, 0.12, 0.16, -1.1] },
              { tail: true, point: true, rays: 34, at: [-0.4, 0.12, -0.4, 0], one: [4.52, -0.09, 0.73, 0.83, -0.25, -0.47, -0.24], other: [4.06, -0.05, 0.16, 0.31, 0.07, 0.14, 0.28] },
              { tail: true, point: true, rays: 30, at: [-0.4, -0.12, -0.4, 0], one: [5.11, -0.3, -0.33, 0.25, -0.38, 0.69, 0.04], other: [4.91, 0.12, 0.16, 0.1, 0, -0.08, -0.2] },
              { tail: true, point: true, rays: 24, at: [-0.4, 0.1, -0.4, -0.04], one: [4.66, 0, 0.3, 0.38, -0.12, -0.05, 0.03], other: [4.66, -0.04, -0.08, -0.08, 0.06, 0.22, 0.44] },
              { tail: true, point: true, rays: 6, thin: 0.6, root: 6, tip: 4, at: [0.9, 0.02, 0.9, -0.02], one: [2.7, 0.06, -0.12, -0.16, 0, 0.12, 0.1], other: [2.72, -0.02, -0.18, -0.16, 0.05, 0.2, 0.14] },
              { tail: true, point: true, rays: 4, thin: 0.6, root: 6, tip: 4, at: [-0.2, 0.02, -0.2, -0.02], one: [3.17, 0.19, 0.09, 0.65, 0.45, -0.01, 0.18], other: [3.18, 0.17, 0.08, 0.65, 0.48, 0.01, 0.21] },
              { point: true, rays: 26, at: [-3.08, 0.32, -2.6, 0.42], one: [1.45, 1.39, 1.36, 0.94, 0.58, -0.05, -0.5], other: [0.93, 0.67, 0.44, 0.65, 1.47, 1.25, 0.37] },
              { point: true, rays: 26, at: [-2.91, -0.31, -2.29, -0.41], one: [1.44, -0.89, -0.98, -0.82, -0.2, 0.1, 0.34], other: [0.93, -0.06, -0.03, -0.59, -1.31, -0.77, -0.03] },
              { rays: 10, cut: [0.08, 5, -0.04, 0], at: [-1.86, 0.29, -1.42, 0.24], one: [0.85, 0.82, 0.84, 0.59, 0.04, -0.15, -0.02], other: [0.44, 0.54, 0.57, 0.65, 0.69, 0.62, 0.52] },
              { point: true, rays: 10, at: [-0.87, -0.15, -0.63, -0.16], one: [1, -0.82, -0.7, -0.21, 0.21, 0.85, 1.36], other: [0.65, -0.61, -0.67, -0.46, 0.06, 0.28, 0.4] },
              { back: true, rays: 12, at: [-1.83, -0.06, -1.31, 0.05], one: [1.03, -0.41, -0.44, -0.42, -0.21, 0.13, 0.33], other: [0.6, -0.28, -0.33, -0.42, -0.41, -0.39, -0.47] },
              { back: true, point: true, rays: 20, at: [-2.6, -0.02, -2.09, -0.03], one: [2.64, -0.23, -0.65, -0.72, -0.4, -0.42, 0.16], other: [1.93, -0.45, -0.62, -0.44, -0.19, -0.98, -0.86] },
              { back: true, point: true, rays: 8, at: [-3.02, -0.02, -3, 0.01], one: [2.28, -0.12, -0.06, -0.1, -0.02, 0.83, 1.24], other: [2.23, 0.01, -0.04, -0.05, -0.03, 0.99, 1.38] },
            ],
          },
        },
      ],
      swim: { way: "circle", r: 0.31, turn: 0.145, wander: [0.1, 0.02], beat: 1.5, ripples: 0.6 },
      pool: [0.5, 0.5, 0.72],
      lit: 0.01,
      garden: {},
    },
  ];
  const POND_LABELS = ["Koi light", "Koi bright", "Lily pads", "Water", "Depth", "Flowers"];

  // Where things are is a share of the picture's width and height, sizes a share of its
  // width; a mote's size is in the page's pixels. They belong to these very pictures.
  // A ripple moves the rows of the picture below `from` to and fro (it's water), by up to
  // `amp` of the page's pixels; `waves` is how far on in its wave each page's pixel is. A
  // sway leans all of it, most at the top. A shade is shadows on a wall: what's left of `to`
  // moves to and fro by up to `amp`, less and less over the last `soft` before it (no picture
  // here has one now; Doorway, which is parked, does: scene.test.mjs has it). Sparkles are
  // glints on the picture's own stars and bright beads, at the places in `at`. The focus is the
  // height the picture's about, and `across`, where there's one, the place across it: what's
  // kept as near the middle as it can be where a window trims the picture's sides (0: all of its
  // left). `top`, where there's one, is as far down as its upper edge may be cut: a window much
  // flatter than the picture (the Themes page's small ones are) shows what's under that, the heads,
  // and not the middle. Only the focus, the accents and the plain colours have to be there.
  // One with presets has those from them (pictureOf). One with a `clip` has that for its light: the
  // file, and what the browser is asked before it's played (decodes); `still` is its picture in one
  // file, and what's seen until the clip runs and wherever it doesn't.
  const PICTURES = {
    eclipse: {
      focus: 0.48,
      accents: { acc: "#b8a8ff", acc2: "#ffb072" },
      flare: { x: 0.543, y: 0.4775, r: 0.016, speed: 0.35 },
      glow: { x: 0.543, y: 0.4775, r: 0.034, alpha: 0.12, speed: 0.7, rgb: [255, 150, 95] },
      motes: { x0: 0.02, y0: 0.16, x1: 0.98, y1: 0.84, count: 18, vx: 0.0015, vy: 0.0015, size: 1.4, alpha: 0.8, rgb: [255, 228, 210] },
      sheen: { angle: 22, speed: 0.022, strength: 0.15 },
      plain: ["#b6abe8", "#7e77bf", "#2a2b48", "#12121a", "#08080a"],
    },
    bloom: {
      focus: 0.25,
      accents: { acc: "#9db4ff", acc2: "#ffc8a0" },
      sway: { amp: 3, speed: 0.5 },
      glow: { x: 0.464, y: 0.208, r: 0.07, alpha: 0.14, speed: 0.6, rgb: [255, 130, 85] },
      motes: { x0: 0.3, y0: 0.02, x1: 0.72, y1: 0.7, count: 16, vx: 0.002, vy: -0.008, size: 1.5, alpha: 0.75, rgb: [255, 196, 128] },
      sparkles: {
        r: 0.015, alpha: 0.6,
        at: [
          [0.485, 0.1], [0.447, 0.127], [0.563, 0.124], [0.585, 0.148], [0.59, 0.186], [0.583, 0.236], [0.534, 0.205], [0.512, 0.249], [0.556, 0.284],
          [0.536, 0.343], [0.5, 0.368], [0.48, 0.402], [0.447, 0.415], [0.421, 0.374], [0.436, 0.362], [0.444, 0.267], [0.396, 0.352], [0.391, 0.283],
        ],
      },
      plain: ["#c4ab9f", "#7486bd", "#22315f", "#07102a", "#030a1a"],
    },
    glimmer: {
      focus: 0.35,
      accents: { acc: "#8ab8ee", acc2: "#ffac8c" },
      ripple: { from: 0.21, amp: 2, waves: 0.05, speed: 1 },
      sheen: { angle: 100, speed: 0.02, strength: 0.14 },
      sparkles: {
        r: 0.016, alpha: 0.6,
        at: [
          [0.5487, 0.2889], [0.4331, 0.2866], [0.5857, 0.4153], [0.6271, 0.4278], [0.6211, 0.4583], [0.4188, 0.3444], [0.3797, 0.4824], [0.4917, 0.5037], [0.3841, 0.5338],
          [0.4313, 0.5486], [0.4104, 0.5426], [0.4992, 0.5884], [0.5732, 0.6079], [0.5987, 0.6324], [0.5146, 0.6954], [0.5458, 0.7653], [0.4211, 0.762], [0.544, 0.8792],
        ],
      },
      plain: ["#7aadcb", "#5c7fa6", "#37517c", "#1c1e1c", "#12120f"],
    },
    // The koi seems to swim: the ripple is one long slow wave from its head to its tail.
    koimaple: {
      focus: 0.385,
      accents: { acc: "#ff9f52", acc2: "#9bd9d3" },
      ripple: { from: 0.3, amp: 2.4, waves: 0.03, speed: 0.9 },
      glow: { x: 0.5, y: 0.41, r: 0.12, alpha: 0.07, speed: 0.5, rgb: [255, 150, 70] },
      motes: { x0: 0.06, y0: 0.14, x1: 0.94, y1: 0.66, count: 12, vx: 0.002, vy: 0.004, size: 1.8, alpha: 0.6, rgb: [255, 190, 125] },
      plain: ["#f2984f", "#0f5557", "#053a3d", "#032629", "#021517"],
    },
    // Its motes are fireflies, in an orange strong enough to stay orange over the teal.
    lantern: {
      focus: 0.27,
      accents: { acc: "#ffb15c", acc2: "#a5dfd0" },
      ripple: { from: 0.925, amp: 1.8, waves: 0.11, speed: 1 },
      glow: { x: 0.728, y: 0.258, r: 0.16, alpha: 0.12, speed: 0.55, rgb: [255, 160, 75] },
      motes: { x0: 0.24, y0: 0.36, x1: 0.96, y1: 0.9, count: 12, vx: 0.0016, vy: -0.004, size: 1.9, alpha: 1.4, rgb: [255, 128, 24] },
      plain: ["#e8b46a", "#1c6358", "#023a37", "#01211f", "#000e0e"],
    },
    // The six from here on are paintings: their birds, beasts, flowers and waves stay still, and
    // what drifts does so over the bare ground, like the specks painted there.
    // The cranes' are petals, over red that's itself a little lit.
    cranes: {
      focus: 0.13,
      accents: { acc: "#e8b878", acc2: "#f3dfc4" },
      glow: { x: 0.27, y: 0.36, r: 0.24, alpha: 0.06, speed: 0.4, rgb: [255, 95, 55] },
      motes: { x0: 0.1, y0: 0.03, x1: 0.44, y1: 0.78, count: 14, vx: -0.0014, vy: 0.004, size: 2.3, alpha: 1, rgb: [225, 228, 170] },
      plain: ["#a62a1c", "#861f14", "#4d120c", "#160605", "#070304"],
    },
    // (The motes' colour is what turns the orange cream: the light is added.) The gold thread at
    // the lower right glints. All of its left is kept, so that the open menu's edge isn't down the
    // middle of the deer's face.
    deer: {
      focus: 0.47,
      across: 0,
      accents: { acc: "#f28c30", acc2: "#f1dcb4" },
      motes: { x0: 0.29, y0: 0.03, x1: 0.545, y1: 0.61, count: 14, vx: -0.0024, vy: 0.0034, size: 1.7, alpha: 1.4, rgb: [60, 150, 170] },
      sparkles: { r: 0.007, alpha: 0.45, at: [[0.7579, 0.7979], [0.7395, 0.8063], [0.771, 0.7618], [0.7941, 0.8359], [0.7757, 0.8178]] },
      plain: ["#e67a1b", "#8f3a17", "#2a211c", "#0e1012", "#070707"],
    },
    // Gold leaf in the open water, and glints on the foam's drops and the bigger flecks of gold.
    koilotus: {
      focus: 0.4,
      accents: { acc: "#66c7c0", acc2: "#f0cf94" },
      motes: { x0: 0.265, y0: 0.03, x1: 0.39, y1: 0.9, count: 12, vx: 0.002, vy: 0.003, size: 2.1, alpha: 1.4, rgb: [255, 132, 34] },
      sparkles: {
        r: 0.0065, alpha: 0.5,
        at: [
          [0.8492, 0.7383], [0.8081, 0.8313], [0.7779, 0.7849], [0.886, 0.6713], [0.8515, 0.6268], [0.8786, 0.6022], [0.9358, 0.452], [0.8257, 0.3657], [0.8542, 0.4668],
          [0.3005, 0.6794], [0.2831, 0.7997], [0.1203, 0.6841], [0.0467, 0.4319], [0.3209, 0.3531], [0.2674, 0.4459], [0.3178, 0.6004], [0.3648, 0.7416], [0.8084, 0.2903],
        ],
      },
      plain: ["#e9e2d2", "#1f7470", "#0a4a48", "#042c2c", "#021414"],
    },
    peacock: {
      focus: 0.25,
      accents: { acc: "#e0c474", acc2: "#a9dcbd" },
      motes: { x0: 0.12, y0: 0.03, x1: 0.57, y1: 0.5, count: 14, vx: 0.0016, vy: 0.003, size: 2, alpha: 1.3, rgb: [255, 158, 76] },
      sheen: { angle: 24, speed: 0.018, strength: 0.1 },
      plain: ["#2f6b4a", "#0f4a2e", "#04331d", "#022413", "#01150b"],
    },
    // This one ships turned left to right, so that the tiger stands clear of the menu and Home's
    // panel. Its dust is in the black between the cranes and the tiger. (One across to two up, or
    // near it, and motes go in single file for good: see where sprites starts them.)
    tiger: {
      focus: 0.5,
      accents: { acc: "#d9b27c", acc2: "#efe3cf" },
      motes: { x0: 0.435, y0: 0.03, x1: 0.775, y1: 0.51, count: 12, vx: 0.0024, vy: -0.0034, size: 2, alpha: 1.4, rgb: [255, 176, 92] },
      plain: ["#c8b7a0", "#72624e", "#1c1a17", "#050607", "#010102"],
    },
    // Flecks of its own gold, in the open violet between the butterflies and the cranes. (No blue
    // in them: over the violet it makes them pink.)
    wisteria: {
      focus: 0.19,
      accents: { acc: "#cda6f2", acc2: "#f2c58a" },
      motes: { x0: 0.25, y0: 0.06, x1: 0.42, y1: 0.92, count: 9, vx: 0.002, vy: 0.0024, size: 2.1, alpha: 1.7, rgb: [255, 190, 0] },
      plain: ["#c3aed0", "#5f4788", "#2a1960", "#150d34", "#080514"],
    },
    // (VP9 in ten bits: in eight the clouds were in steps. The still is nearly the clip's first frame.)
    atreia: {
      still: "art/atreia/atreia.jpg",
      top: 0.2,
      clip: { file: "art/atreia/atreia.webm", type: 'video/webm; codecs="vp09.02.50.10"', width: 2560, height: 1440, bitrate: 1350000, framerate: 30 },
    },
  };

  // The generated scenes: fixed colours, one shader each and no presets. plain is the
  // gradient shown without WebGL2, as [place from the top, colour].
  const GENERATED = {
    flare: {
      name: "Flare",
      accents: { acc: "#ff9a45", acc2: "#fff0dc" },
      plain: [[0, "#e93b2b"], [0.15, "#fe8c2b"], [0.3, "#f7eadd"], [0.45, "#1a40dd"], [0.62, "#02020f"], [1, "#02020f"]],
    },
    ember: {
      name: "Ember",
      accents: { acc: "#ff7a6b", acc2: "#ffc9c0" },
      plain: [[0, "#a3231b"], [0.5, "#d52d22"], [1, "#fa3528"]],
    },
    prism: {
      name: "Refraction",
      accents: { acc: "#7fe9dc", acc2: "#ffe08a" },
      plain: [[0, "#02020f"], [0.12, "#02020f"], [0.26, "#4a3c26"], [0.36, "#7d7c78"], [0.46, "#2a5a62"], [0.6, "#071026"], [0.72, "#02020f"], [1, "#02020f"]],
    },
    dawn: {
      name: "Daybreak",
      accents: { acc: "#aab9ff", acc2: "#ffc79a" },
      plain: [[0, "#070512"], [0.25, "#140e1c"], [0.4, "#2a213b"], [0.5, "#4a4277"], [0.55, "#6f6ac0"], [0.57, "#2f3fa8"], [0.65, "#141a44"], [0.8, "#04060f"], [1, "#020205"]],
    },
    drift: {
      name: "Drift",
      accents: { acc: "#c9adff", acc2: "#ffb8d4" },
      plain: [[0, "#502d34"], [0.15, "#5d3d62"], [0.3, "#5f478a"], [0.45, "#634986"], [0.6, "#4f3b75"], [0.8, "#2c214e"], [1, "#170f26"]],
    },
    maelstrom: {
      name: "Maelstrom",
      accents: { acc: "#8fc4ff", acc2: "#ffd2a1" },
      plain: [[0, "#516ead"], [0.15, "#566199"], [0.3, "#424267"], [0.45, "#413c54"], [0.6, "#524960"], [0.8, "#8d6b61"], [1, "#674947"]],
    },
    halo: {
      name: "Halo",
      accents: { acc: "#b98cff", acc2: "#e6d4ff" },
      plain: [[0, "#0b0714"], [0.3, "#1c1130"], [0.45, "#3a2560"], [0.62, "#1c1130"], [0.8, "#0b0714"], [1, "#05030b"]],
    },
    mirror: {
      name: "Mirror",
      accents: { acc: "#6fb6ff", acc2: "#ffb884" },
      plain: [[0, "#1a100f"], [0.3, "#4a2b24"], [0.53, "#5d6f9c"], [0.58, "#010103"], [0.62, "#010103"], [0.66, "#2c3a5c"], [0.8, "#2c1916"], [1, "#120b0c"]],
    },
  };

  const SCENES = [
    { id: "eclipse", name: "Eclipse", kind: "artwork" },
    { id: "bloom", name: "Bloom", kind: "artwork" },
    { id: "glimmer", name: "Glimmer", kind: "artwork" },
    { id: "koimaple", name: "Koi maple", kind: "artwork" },
    { id: "lantern", name: "Lantern", kind: "artwork" },
    { id: "cranes", name: "Cranes", kind: "artwork" },
    { id: "deer", name: "Deer", kind: "artwork" },
    { id: "koilotus", name: "Koi lotus", kind: "artwork" },
    { id: "peacock", name: "Peacock", kind: "artwork" },
    { id: "tiger", name: "Tiger", kind: "artwork" },
    { id: "wisteria", name: "Wisteria", kind: "artwork" },
    { id: "atreia", name: "Atreia", kind: "artwork", presets: ATREIA },
    { id: "horizon", name: "Horizon", kind: "colour", presets: HORIZON },
    { id: "current", name: "Current", kind: "colour", presets: CURRENT },
    { id: "pond", name: "Pond", kind: "colour", presets: POND, labels: POND_LABELS },
    ...Object.entries(GENERATED).map(([id, g]) => ({ id, name: g.name, kind: "generated" })),
  ];
  const CHOICES = {
    scene: [...SCENES.map((s) => s.id), "overlay", "none"],
    preset: SCENES.flatMap((s) => (s.presets || []).map((p) => p.id)),
    style: ["dither", "clean"],
    scale: Object.keys(CELL),
    motion: Object.keys(SPEED),
  };
  // A picture's files: it's cut into four strips, one below the other (pictureOnCard), or it's one
  // still.
  const ART = Object.fromEntries(Object.entries(PICTURES).map(([id, { still }]) => [id, still ? [still] : [0, 1, 2, 3].map((n) => `art/${id}-${n}.jpg`)]));
  // The scene "overlay": its ground, the light on it, and the two accents (acc is the light's).
  const OVERLAY = { base: "#101317", acc: "#c397d8", acc2: "#fcb2b4" };
  const DEFAULTS = { scene: "horizon", preset: "rose", style: "dither", scale: "fine", motion: "full", colours: {}, overlay: OVERLAY, art: ART };

  // --- the parts without a browser ---------------------------------------------------

  const isHex = (c) => /^#[0-9a-f]{6}$/i.test(c);

  // The options with a change to them; what isn't one of the choices leaves things as they are.
  function settle(change, before) {
    const out = { ...before, art: { ...before.art }, colours: { ...before.colours }, overlay: { ...before.overlay } };
    for (const [key, allowed] of Object.entries(CHOICES)) {
      if (change && allowed.includes(change[key])) out[key] = change[key];
    }
    for (const id of Object.keys(PICTURES)) {
      const files = [].concat((change && change.art && change.art[id]) || []);
      if (files.length && files.every((f) => typeof f === "string" && f)) out.art[id] = files;
    }
    // A preset's own colours, changed at the pickers: a list as long as its palette, with
    // null (or anything that isn't "#rrggbb") where the preset's stays. A null for the whole
    // list goes back to the preset.
    const colours = (change && change.colours) || {};
    for (const p of SCENES.flatMap((s) => s.presets || [])) {
      const own = colours[p.id];
      if (own !== null && !Array.isArray(own)) continue;
      const kept = p.colours.map((_, i) => (own && isHex(own[i]) ? own[i].toLowerCase() : null));
      if (kept.some(Boolean)) out.colours[p.id] = kept;
      else delete out.colours[p.id];
    }
    for (const key of Object.keys(OVERLAY)) {
      const c = change && change.overlay && change.overlay[key];
      if (isHex(c)) out.overlay[key] = c.toLowerCase();
    }
    return out;
  }

  // The preset that's shown: the one chosen, or the scene's first where that one belongs to
  // another scene. Null for a scene that has none.
  function presetOf(opts) {
    const scene = SCENES.find((s) => s.id === opts.scene);
    if (!scene || !scene.presets) return null;
    return scene.presets.find((p) => p.id === opts.preset) || scene.presets[0];
  }

  // The artwork as it's seen: with what its preset says of it, where it has some. Undefined for a
  // scene without a picture.
  function pictureOf(opts) {
    const pic = PICTURES[opts.scene];
    const p = pic && presetOf(opts);
    return p ? { ...pic, ...p.view } : pic;
  }

  // What's drawn: the key in FIELDS, for a scene that has one shader. It's the scene's own
  // name, but for a preset that stands with a scene in the list and is drawn another way (Ash).
  function patternOf(opts) {
    const p = presetOf(opts);
    return (p && p.pattern) || opts.scene;
  }

  // Its palette, with the colours picked in place of the preset's. Null for one with fixed
  // colours.
  function paletteOf(opts) {
    if (opts.scene === "overlay") return [opts.overlay.acc, opts.overlay.base];
    const p = presetOf(opts);
    if (!p) return null;
    const own = (opts.colours && opts.colours[p.id]) || [];
    return p.colours.map((c, i) => own[i] || c);
  }

  // The style it's drawn in.
  const styleOf = (opts) => (opts.scene === "overlay" ? "clean" : opts.style);

  const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const hexOf = (rgb) => "#" + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
  const light = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

  // A colour taken towards white in small steps until it's at least this light.
  function lift(hex, least) {
    let c = rgbOf(hex);
    for (let i = 0; i < 12 && light(c) < least; i++) c = c.map((v) => v + (1 - v) * 0.14);
    return hexOf(c);
  }

  function accentsOf(opts) {
    if (presetOf(opts)) {
      const colours = paletteOf(opts);
      return { acc: lift(colours[1], 0.4), acc2: lift(colours[0], 0.6) };
    }
    if (opts.scene === "overlay") return { acc: opts.overlay.acc, acc2: opts.overlay.acc2 };
    if (GENERATED[opts.scene]) return { ...GENERATED[opts.scene].accents };
    if (PICTURES[opts.scene]) return { ...PICTURES[opts.scene].accents };
    return { acc: "#9aa6c8", acc2: "#ccd4e8" };
  }

  // One channel (0 to 1) in the cell at x, y: the nearest of four levels, pushed up or down
  // by the pattern. The shader does the same sum.
  function ditherLevel(value, x, y) {
    const b = (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
    return Math.min(3, Math.max(0, Math.floor(value * 3 + b))) / 3;
  }

  // From the canvas's size on the page: its own size in the screen's pixels (W, H), the size
  // the scene is drawn at (w, h), the cell in the screen's pixels, and k: how many drawn
  // pixels one of the page's is.
  function sizesFor(cssW, cssH, ratio, style, scale) {
    const dpr = ratio > 0 ? ratio : 1;
    const W = Math.max(1, Math.round(cssW * dpr));
    const H = Math.max(1, Math.round(cssH * dpr));
    const cell = style === "dither" ? Math.max(1, Math.round(CELL[scale] * dpr)) : 1;
    return { W, H, cell, w: Math.ceil(W / cell), h: Math.ceil(H / cell), k: dpr / cell };
  }

  // The picture's place: it fills w by h, with the height it's about in the middle, and the
  // place across it, as far as the picture goes. zoom: how much larger than it need be for that.
  // top: the most of its height that's cut off above.
  function cover(w, h, picW, picH, focus, across = 0.5, zoom = 1, top = 1) {
    const s = Math.max(w / picW, h / picH) * zoom;
    const aw = picW * s;
    const ah = picH * s;
    return { x: Math.min(0, Math.max(w - aw, w / 2 - across * aw)), y: Math.min(0, Math.max(h - ah, h / 2 - focus * ah, -top * ah)), w: aw, h: ah };
  }

  const DISC = 0;
  const GLINT = 1;
  const SPRITE = 8;
  // The most a picture has: its motes, its sparkles and the flare's two.
  const MOST_SPRITES = Math.max(...Object.values(PICTURES).map((p) => (p.motes ? p.motes.count : 0) + (p.sparkles ? p.sparkles.at.length : 0) + 2));
  const part = (v) => v - Math.floor(v);

  // The motes, sparkles and flare at time t, into out: x, y, radius and turn, then the light
  // it adds (red, green, blue) and its shape. Returns how many.
  function sprites(pic, box, t, k, h, out) {
    let n = 0;
    const put = (x, y, r, turn, rgb, alpha, shape) => {
      out.set([x, y, r, turn, rgb[0] * alpha, rgb[1] * alpha, rgb[2] * alpha, shape], n * SPRITE);
      n += 1;
    };
    const m = pic.motes;
    const ink = m ? m.rgb.map((v) => v / 255) : null;
    for (let i = 0; m && i < m.count; i++) {
      const own = 0.6 + part(i * 0.3819) * 0.8;
      const ux = part(part(i * 0.6180339) + t * m.vx * own * 3);
      const uy = part(part(i * 0.7548776 + 0.11) + t * m.vy * own * 3);
      const alpha = m.alpha * 0.6 * Math.sin(Math.PI * ux) * Math.sin(Math.PI * uy) * (0.55 + 0.45 * Math.sin(t * (1.2 + own) + i * 2.1));
      if (alpha < 0.03) continue;
      const x = box.x + (m.x0 + ux * (m.x1 - m.x0) + Math.sin(t * 0.5 * own + i) * 0.012) * box.w;
      const y = box.y + (m.y0 + uy * (m.y1 - m.y0)) * box.h;
      put(x, y, Math.max(0.5, m.size * k * (0.45 + own * 0.4)), 0, ink, alpha, DISC);
    }
    const white = [1, 1, 1];
    // Each sparkle comes and goes in its own time. In the Chunky cells one is a blot, so there
    // are none.
    const s = pic.sparkles;
    for (let i = 0; s && k >= 0.3 && i < s.at.length; i++) {
      const y = box.y + s.at[i][1] * box.h;
      if (y < -20 || y > h + 20) continue;
      const beat = (0.5 + 0.5 * Math.sin(t * (0.5 + ((i * 7919) % 97) / 60) + i * 2.399)) ** 3;
      if (beat * s.alpha < 0.03) continue;
      put(box.x + s.at[i][0] * box.w, y, s.r * box.w * (0.7 + 0.7 * beat), 0, white, beat * s.alpha, GLINT);
    }
    const f = pic.flare;
    if (!f) return n;
    const beat = 0.5 + 0.5 * Math.sin(t * f.speed * 2);
    const r = f.r * box.w * (0.7 + 0.45 * beat);
    const turn = Math.sin(t * f.speed * 0.5) * 0.35;
    const x = box.x + f.x * box.w;
    const y = box.y + f.y * box.h;
    put(x, y, r, turn, white, 0.25 + 0.55 * beat, GLINT);
    put(x, y, r * 0.55, turn + Math.PI / 4, white, 0.12 + 0.25 * beat, GLINT);
    return n;
  }

  // How much of its accent there is in the brightest place of the scene "overlay".
  const OVERLAY_LIGHT = 0.2;

  // The plain gradient of the scenes with a palette that aren't a band like Horizon: their
  // usual colours, with the darkest at the bottom, where the text is.
  const PLAIN = {
    current: (c) => [[0, c[2]], [0.3, c[1]], [0.55, c[2]], [0.8, c[3]], [1, c[4]]],
    haze: (c) => [[0, c[4]], [0.4, c[3]], [1, c[4]]],
    pond: (c) => [[0, c[4]], [0.45, c[3]], [1, c[4]]],
    overlay: (c) => [[0, hexOf(rgbOf(c[1]).map((v, i) => v + (rgbOf(c[0])[i] - v) * OVERLAY_LIGHT))], [0.56, c[1]], [1, c[1]]],
  };

  // What the picture's shader is told at time t, for a picture lying in `box`, with k drawn
  // pixels for one of the page's. What a picture hasn't got does nothing.
  const TURN = Math.PI * 2;
  function lightAt(pic, box, t, k) {
    const out = { sheen: [0, 0, 0, 0], glow: [0, 0, 1, 0], glowInk: [0, 0, 0], ripple: [0, 1, 0, 0], ripplePhase: [0, 0], sway: [0, 0, 0], shade: [0, 0, 1, 0], shadePhase: [0, 0] };
    const s = pic.sheen;
    if (s) {
      // From the corner it starts at (0) to the one across (1), the way it goes.
      const dx = Math.cos((s.angle * Math.PI) / 180);
      const dy = Math.sin((s.angle * Math.PI) / 180);
      const length = Math.abs(dx) * box.w + Math.abs(dy) * box.h;
      const x = box.x + (dx < 0 ? box.w : 0);
      const y = box.y + (dy < 0 ? box.h : 0);
      const middle = part(t * s.speed) * 1.6 - 0.3;
      out.sheen = [dx / length, dy / length, -(x * dx + y * dy) / length - middle, s.strength];
    }
    const g = pic.glow;
    if (g) {
      out.glow = [box.x + g.x * box.w, box.y + g.y * box.h, g.r * box.w, g.alpha * (0.6 + 0.4 * Math.sin(t * g.speed))];
      out.glowInk = g.rgb.map((v) => v / 255);
    }
    // The angles are brought down to one turn here: the shader's numbers are too coarse for
    // them after some hours.
    const r = pic.ripple;
    if (r) {
      out.ripple = [r.from * box.h, 0.05 * box.h, r.amp * k, r.waves / k];
      out.ripplePhase = [(t * r.speed) % TURN, (t * 0.4) % TURN];
    }
    const w = pic.sway;
    if (w) out.sway = [w.amp * k, Math.sin(t * w.speed), (t * w.speed * 2.3 + 1) % TURN];
    const d = pic.shade;
    if (d) {
      out.shade = [d.amp * k, box.x + d.to * box.w, d.soft * box.w, box.x];
      out.shadePhase = [(t * d.speed) % TURN, (t * d.speed * 1.7) % TURN];
    }
    return out;
  }

  // The plain gradient, as [place from the top, colour].
  function plainStops(opts) {
    if (GENERATED[opts.scene]) return GENERATED[opts.scene].plain.map((stop) => [...stop]);
    const pic = pictureOf(opts);
    const pattern = patternOf(opts);
    if (PLAIN[pattern]) return PLAIN[pattern](paletteOf(opts));
    if (!pic && pattern !== "horizon") return [[0, NIGHT], [1, NIGHT]];
    const c = pic ? pic.plain : paletteOf(opts);
    const at = pic ? 0.5 : 0.37;
    return [[0, c[4]], [at * 0.35, c[3]], [at * 0.6, c[2]], [at * 0.84, c[1]], [at, c[0]], [at + 0.09, c[2]], [at + 0.25, c[4]], [1, c[4]]];
  }

  // --- the pond: the fish, and the drawing of everything but the water ------------------

  const koiPond = (() => {
    // The pond is 1.5 wide and 1 high, whatever the window's shape: it covers the window. Six
    // koi swim in it: where each starts and which way it's heading, its length, and its pattern.
    const KOI = [
      { x: 0.3, y: 0.3, turn: 0.6, long: 0.2, kind: 0 },
      { x: 1.1, y: 0.4, turn: 2.6, long: 0.17, kind: 1 },
      { x: 0.75, y: 0.7, turn: 4.4, long: 0.22, kind: 5 },
      { x: 0.5, y: 0.55, turn: 1.4, long: 0.15, kind: 3 },
      { x: 1.2, y: 0.75, turn: 3.5, long: 0.165, kind: 4 },
      { x: 0.25, y: 0.75, turn: 5.4, long: 0.185, kind: 2 },
    ];
    // The patterns: the body's colour, then its patches: how far along the spine and off to the
    // side they are, how big, and their colour (0 light, 1 bright, 2 nearly black).
    const KOI_PATTERNS = [
      { body: 0, patches: [[0.6, 0, 0.8, 1], [1.5, 0.25, 0.7, 1], [3.6, -0.3, 1, 1], [4.6, 0.2, 1.05, 1], [5.4, -0.1, 0.9, 1], [8, 0.2, 0.85, 1], [8.9, -0.1, 0.65, 1]] },
      { body: 0, patches: [[1.2, 0, 0.85, 1], [4, 0.3, 1, 1], [5, 0, 0.95, 1], [7.6, -0.2, 0.85, 1], [3, -0.65, 0.36, 2], [6.2, 0.55, 0.42, 2], [8.6, 0.35, 0.32, 2], [5.6, -0.7, 0.26, 2]] },
      { body: 0, patches: [[0.95, 0, 0.74, 1]] },
      { body: 1, patches: [[0.5, 0, 0.5, 0], [9.6, 0, 0.5, 0]] },
      { body: 1, patches: [[2, 0.4, 0.8, 2], [4.5, -0.5, 0.9, 2], [5.3, -0.2, 0.6, 2], [7.2, 0.3, 0.7, 2], [9.2, -0.2, 0.5, 2], [0.7, -0.3, 0.4, 2]] },
      { body: 0, patches: [[0.8, 0, 0.8, 1], [2.6, 0, 1.1, 1], [3.6, 0.1, 1.1, 1], [4.6, -0.1, 1.1, 1], [6.6, 0, 0.95, 1], [7.6, 0.1, 0.85, 1]] },
      { body: 1, patches: [] },
      { body: 1, patches: [[4.4, 0.7, 0.7, 0], [6.3, -0.55, 0.62, 0], [8.4, 0.3, 0.5, 0]] },
      { body: 0, patches: [[0.9, 0.05, 0.85, 1], [3.6, -0.15, 1.05, 1], [4.6, 0.15, 0.95, 1], [7, -0.05, 0.95, 1], [9.4, 0.1, 0.6, 1]] },
    ];
    const TURN_MOST = 0.7;
    const MARGIN = 0.32;
    const FULL_TURN = 2 * Math.PI;

    // ---- how they swim. A preset with fish of its own has a `school`, one entry for each of up to
    // MOST_KOI, and `swim`, how they go; without, it's the six above, each on its own way.
    const MOST_KOI = 6;
    const schoolOf = (preset) => (preset && preset.school) || KOI;
    // How big the fish are drawn next to the length they swim with: a scale has to be a few
    // pixels wide to be seen in a small window.
    const KOI_SIZE = 1.25;

    // The turn a fish wants: two slow waves of its own, and near an edge towards the middle, the
    // harder the nearer. calm: how much of the usual turning it does; margin: how near is near.
    function wanted(f, t, calm, margin) {
      let want = (0.3 * Math.sin(t * 0.23 + f.phase) + 0.2 * Math.sin(t * 0.41 + f.phase2)) * calm;
      const ex = Math.max(0, margin - f.x, f.x - 1.5 + margin) / margin;
      const ey = Math.max(0, margin - f.y, f.y - 1 + margin) / margin;
      const edge = Math.min(1.6, Math.sqrt(ex * ex + ey * ey) * 1.5);
      if (edge > 0) {
        const home = Math.atan2(0.5 - f.y, 0.75 - f.x);
        const off = Math.atan2(Math.sin(home - f.a), Math.cos(home - f.a));
        want += (off >= 0 ? 1 : -1) * Math.min(1, Math.abs(off) / 0.6) * 0.7 * edge * calm;
      }
      return Math.min(TURN_MOST * calm, Math.max(-TURN_MOST * calm, want));
    }
    function forward(f, want, v, h, quick = 2.2) {
      f.w += (want - f.w) * Math.min(1, h * quick);
      f.a += f.w * h;
      f.x += Math.cos(f.a) * v * h;
      f.y += Math.sin(f.a) * v * h;
    }

    // What a fish does of its own accord: how sharply it wants to turn, and how fast it goes.
    const roams = (f, t, { calm = 1, margin = MARGIN }) => [wanted(f, t, calm, margin), f.v * (1 + 0.2 * Math.sin(t * 0.31 + f.phase2))];
    function keepsPlace(lead, f, t, { v = 0.055, most = TURN_MOST, ahead = 0.3 }) {
      const [c, s] = [Math.cos(lead.a), Math.sin(lead.a)];
      const [dx, dy] = placeIn(lead, f);
      const to = Math.atan2(dy + s * ahead, dx + c * ahead) + 0.12 * Math.sin(t * 0.43 + f.phase);
      const off = Math.atan2(Math.sin(to - f.a), Math.cos(to - f.a));
      const late = dx * Math.cos(f.a) + dy * Math.sin(f.a);
      return [Math.min(most, Math.max(-most, off * 1.2)), v * Math.min(1.35, Math.max(0.6, 1 + late * 2.5))];
    }
    // How far it is to its place in the row.
    function placeIn(lead, f) {
      const [rc, rs] = [Math.cos(lead.row), Math.sin(lead.row)];
      const [back, aside] = f.slot;
      return [lead.x - rc * back - rs * aside - f.x, lead.y - rs * back + rc * aside - f.y];
    }

    // One step of h seconds for every fish, ending at time t. (Those with a `mood` are at the food or
    // on their way back from it, and swim by feedStep.)
    const SWIM = {
      // Each on its own way.
      roam(pond, t, h, swim) {
        for (const f of pond.fish) if (!f.mood) forward(f, ...roams(f, t, swim), h);
      },
      // Round one middle (`at`, in heights of the pond), evenly spread, that wanders a little. r:
      // how far from it; turn: how fast round, in radians a second (below 0: the other way);
      // wander: how far the middle goes.
      circle(pond, t, h, { r = 0.24, turn = 0.26, at = [0.75, 0.5], wander = [0.14, 0.05] }) {
        const mid = [at[0] + wander[0] * Math.sin(t * 0.061), at[1] + wander[1] * Math.sin(t * 0.047 + 1)];
        // (Fed, they came back to a circle elsewhere, and it's on its way home: see comesRound.)
        if (pond.mid) midComesHome(pond, h);
        if (pond.mid) [mid[0], mid[1]] = [mid[0] + pond.mid[0], mid[1] + pond.mid[1]];
        pond.fish.forEach((f, i) => {
          if (f.mood) return;
          let on = t * turn + (i / pond.fish.length) * FULL_TURN + 0.1 * Math.sin(t * 0.19 + f.phase);
          let out = r * (1 + 0.07 * Math.sin(t * 0.27 + f.phase2));
          if (pond.round) on += pond.round;
          if (f.off) {
            settles(f, h, turn);
            on += f.off.on;
            out += f.off.out;
            if (f.off.done) f.off = null;
          }
          const x = mid[0] + Math.cos(on) * out;
          const y = mid[1] + Math.sin(on) * out;
          if (h > 0 && f.set) {
            const a = Math.atan2(y - f.y, x - f.x);
            f.w += (Math.atan2(Math.sin(a - f.a), Math.cos(a - f.a)) / h - f.w) * Math.min(1, h * 4);
            f.a = a;
          } else f.a = on + (Math.sign(turn) * Math.PI) / 2;
          f.x = x;
          f.y = y;
          f.set = 1;
        });
      },
      // Side by side with one that isn't drawn: each fish's `slot` is how far behind it and how far
      // to its right it keeps. Each steers for a point ahead of its place, and hurries or waits.
      // The places come round far slower than the way they're heading: a row that wheeled with
      // every turn would have the inner fish stand still and the outer ones race.
      // most: how sharply one may turn to keep its place, in radians a second (long fish: 0.4);
      // wheel: how fast the places come round; ahead: how far ahead of its place it steers for.
      abreast(pond, t, h, { calm = 0.9, margin = 0.75, v = 0.055, most = TURN_MOST, wheel = 0.1, ahead = 0.3 }) {
        const lead = pond.lead;
        const want = wanted(lead, t, calm, margin);
        // (Fed, it holds back with its turning for a while, but near an edge: see rows.)
        const from = lead.until > t ? Math.min(lead.x, 1.5 - lead.x, lead.y, 1 - lead.y) : 0;
        forward(lead, lead.until > t ? want * (1 - 0.8 * eased(0, 4, lead.until - t) * eased(0.2, 0.5, from)) : want, v * (1 + 0.15 * Math.sin(t * 0.31)), h);
        const round = Math.atan2(Math.sin(lead.a - lead.row), Math.cos(lead.a - lead.row));
        lead.row += Math.min(wheel, Math.max(-wheel, round)) * h;
        for (const f of pond.fish) {
          if (f.mood) continue;
          // (Fed, it's still on its way over to its place: see rows.)
          if (f.slip) slips(pond, f, h);
          else forward(f, ...keepsPlace(lead, f, t, { v, most, ahead }), h);
        }
      },
    };

    // A ripple: where it began, which way the tail pushed the water, when, and how hard. A fish
    // makes one each time its tail has gone right over to one side, a stronger one the harder it
    // turns; it spreads and is gone after RIPPLE_LIFE. Nothing else draws a line in the water.
    const RIPPLE = 5;
    const RIPPLE_LIFE = 2.6;
    // (swim's `beat`: how fast the tails beat, in radians a second.)
    // (`more`: how far its tail is ahead of that since it hurried to food; 0 until it's fed.)
    const beatOf = (f, t, more = f.more) => t * f.beat - 11 * 0.55 + f.phase + more;
    function kicked(f, t, h, more = f.more) {
      const now = Math.floor(beatOf(f, t) / Math.PI - 0.5);
      if (now === Math.floor(beatOf(f, t - h, more) / Math.PI - 0.5)) return;
      // Where its tail starts: the body's length back along the way it came.
      const long = f.long * KOI_SIZE;
      let [x, y, k] = [f.x, f.y, f.trail.length - 2];
      let left = long;
      let a = f.a;
      for (; k >= 0 && left > 0; k -= 2) {
        const [dx, dy] = [x - f.trail[k], y - f.trail[k + 1]];
        const d = Math.sqrt(dx * dx + dy * dy);
        if (!(d > 0)) continue;
        a = Math.atan2(dy, dx);
        x -= dx * Math.min(1, left / d);
        y -= dy * Math.min(1, left / d);
        left -= d;
      }
      // (Of an odd count the tail is over to its left, which is up for a fish that heads right.)
      const side = now % 2 ? -1 : 1;
      f.wake.push(x + Math.sin(a) * side * long * -0.05, y + Math.cos(a) * side * long * 0.05, a + Math.PI - side * 0.95, t, 0.45 + 0.55 * Math.min(1, Math.abs(f.w) / 0.5));
    }

    function koiStep(pond, t, h) {
      if (pond.food) feedStep(pond, t, h);
      else SWIM[pond.swim.way || "roam"](pond, t, h, pond.swim);
      for (const f of pond.fish) {
        const n = f.trail.length;
        if ((f.x - f.trail[n - 2]) ** 2 + (f.y - f.trail[n - 1]) ** 2 > 0.000016) {
          f.trail.push(f.x, f.y);
          if (n >= f.keep) f.trail.splice(0, 2);
        }
        kicked(f, t, h, f.more - (pond.food ? f.hurry * h : 0));
        while (f.wake.length && t - f.wake[3] > RIPPLE_LIFE) f.wake.splice(0, RIPPLE);
      }
      if (pond.food && pond.food.tries) triesOne(pond);
    }

    // ---- feeding: a pinch of flakes on the water, and the fish after them
    //
    // A pond nobody has fed has no `food`, and swims as above to the last digit. While there is some a
    // fish goes through these moods, and place, speed and turning go on from each to the next:
    //   0      as ever (at first until it has noticed: from its `at`)
    //   EATS   after the flake it can be at soonest; it slows as it gets there, and takes it with its mouth
    //   IDLES  none left: it glides on for a moment
    //   LEAVES on its way back to what it did: roaming, its place in the row, or its circle
    // A flake: where it is, how it drifts, its size and turn, a number of its own, when it lands, which
    // fish is after it (and how far that has to go), and when it was eaten and by which.
    const [EATS, IDLES, LEAVES] = [1, 2, 3];
    // How many flakes in a pinch, and on the water at most; then in seconds how long one is seen falling,
    // how long it takes to go into a mouth, and how long one of many fish is busy with it.
    const PINCH = [8, 14];
    const FLAKES_MOST = 28;
    const FALLS = 0.4;
    const SWALLOW = 0.35;
    const CHEWS = 0.8;
    // A ring of a flake's landing, or of one taken: gone sooner than a tail's ripple, and far smaller.
    const RING_LIFE = 1.5;
    // How near its nose a fish's mouth draws a flake in from, how many times that far ahead one stirs, and
    // how near the mouth has it.
    const pullOf = (f) => 0.036 + 0.06 * f.long;
    const STIRS = 3.5;
    const MOUTH = 0.008;
    const bodyOf = (f) => f.long * KOI_SIZE;
    // How sharply it may bend round: at most this far over the whole of its body.
    const bendOf = (f) => 2.3 / bodyOf(f);
    const wrapped = (a) => Math.atan2(Math.sin(a), Math.cos(a));

    // The part of a window (w by h, shares of it from x0, y0 to x1, y1) that food may fall on, in the
    // pond's own measure: not near its edges; and `clear`, whether nothing that floats lies there.
    function openWater(pond, w, h, preset, { x0 = 0, y0 = 0, x1 = 1, y1 = 1 } = {}) {
      const s0 = Math.max(w / 1.5, h);
      const [ox, oy] = [(w - 1.5 * s0) / 2, (h - s0) / 2];
      const span = (from, to, least, most) => {
        const [a, b] = [Math.max(from, least), Math.min(to, most)];
        const mid = held((from + to) / 2, most, least);
        return a < b ? [a, b] : [mid, mid];
      };
      const [ax, bx] = span((x0 * w - ox) / s0, (x1 * w - ox) / s0, 0.2, 1.3);
      const [ay, by] = span((y0 * h - oy) / s0, (y1 * h - oy) / s0, 0.2, 0.8);
      const all = new Float32Array(MOST_FLOATS * FLOATS);
      const count = pondFloats(pond, w, h, all, preset, true);
      const solid = [KINDS.pad, KINDS.lotus, KINDS.ginkgo, KINDS.maple, KINDS.blossom, KINDS.twig, KINDS.leaf];
      const there = [];
      for (let i = pondFloats.under; i < count; i++) {
        const [x, y, r, , kind] = all.subarray(i * FLOATS, (i + 1) * FLOATS);
        if (solid.includes(kind)) there.push([(x - ox) / s0, (y - oy) / s0, r / s0 + 0.012]);
      }
      return { ax, ay, bx, by, clear: (x, y) => there.every(([px, py, r]) => (x - px) ** 2 + (y - py) ** 2 > r * r) };
    }

    // The points of a fish that others keep off: its nose, along its body, and a little of its tail.
    const BODY = 6;
    function bodyAt(f, out, long = bodyOf(f) * 1.2) {
      const many = out.length / 2;
      spineOf(f, long / (many - 1), many);
      for (let i = 0; i < many; i++) {
        out[i * 2] = sx[i];
        out[i * 2 + 1] = sy[i];
      }
      return out;
    }

    // A pinch of food. `water`: as openWater says it. Strewn along the way the nearest fish would come,
    // the narrower the fewer fish there are, so that one alone can take them one after another. Two or
    // three that swim together, and never over each other, each have some of it in their own way. One that
    // goes round has it along its bend, where it goes on round in the middle of the pond when it's had it.
    // Returns how many flakes fell: none when there are enough.
    function pondFeed(pond, water, rnd = Math.random) {
      const { fish, t, swim } = pond;
      const food = pond.food || { flakes: [], rings: [] };
      const least = fish.length > 3 ? 12 : PINCH[0];
      const count = Math.min(FLAKES_MOST - food.flakes.length, least + Math.floor(rnd() * (Math.min(PINCH[1], 9 + 2 * fish.length) - least + 1)));
      if (count <= 0) return 0;
      const lying = food.flakes.filter((one) => !one.eaten);
      if (fish.length < 2 && lying.length > 3) {
        amongThem(food, lying, count, t, water, rnd);
        notices(pond, rnd);
        return count;
      }
      const lanes = fish.length > 1 && !!swim.way;
      // (Which way round one alone goes: 1 to its right, -1 to its left, 0 if it roams.)
      const side = fish.length < 2 && swim.way === "circle" ? Math.sign(swim.turn) : 0;
      const long = lanes ? 0.05 + 0.03 * (count / fish.length) : fish.length > 3 ? 0.34 : 0.26;
      const wide = lanes ? 0.03 : fish.length > 3 ? 0.15 : side ? 0.02 : 0.04;
      const { ax, ay, bx, by, clear } = water;
      const bodies = fish.map((f) => bodyAt(f, new Float32Array(BODY * 2)));
      // (Nor on their fins, which may be long: as much of the way they came as is kept for those.)
      const fins = fish.map((f) => bodyAt(f, new Float32Array(SPINE * 2), f.keep * 0.002));
      // Where each will be by the time it has noticed.
      const from = fish.map((f) => {
        const [a, on] = [f.a + 1.2 * f.w, 1.2 * f.v];
        return { x: f.x + Math.cos(a) * on, y: f.y + Math.sin(a) * on, a, r: 1.12 / bendOf(f) };
      });
      const [mx, my] = ["x", "y"].map((k) => from.reduce((sum, f) => sum + f[k], 0) / from.length);
      const places = [];
      for (let n = 0; n < (fish.length < 2 ? 300 : 60) && !(fish.length > 1 && places.some((one) => !one.bad)); n++) {
        let [x, y] = [ax + (bx - ax) * rnd(), ay + (by - ay) * rnd()];
        // (One alone: somewhere it comes by on one bend from here, or it might go round and round for it.)
        if (fish.length < 2) {
          const [f] = from;
          // (Or, where it goes round, as it's going anyway.)
          const [turn, far] = side && n % 2 ? [(side * (0.55 + 0.43 * rnd())) / f.r, 0.4 + 1.8 * rnd()] : [(1.96 * rnd() - 0.98 || 0.01) / f.r, 0.35 + 0.95 * rnd()];
          [x, y] = [f.x + (Math.sin(f.a + turn * far) - Math.sin(f.a)) / turn, f.y - (Math.cos(f.a + turn * far) - Math.cos(f.a)) / turn];
        }
        const first = from.reduce((a, f, i) => (Math.hypot(f.x - x, f.y - y) < Math.hypot(from[a].x - x, from[a].y - y) ? i : a), 0);
        // (Many come from all round: near the middle of them, or the first would have it all.)
        let bad = fish.length > 3 ? 4 * Math.max(0, Math.hypot(mx - x, my - y) - 0.12) : 0;
        const at = [];
        const ways = [];
        const ends = [];
        for (const i of lanes ? fish.keys() : [first]) {
          const f = from[i];
          const near = swim.way === "circle" ? 0.6 : 0.95;
          const [px, py] = lanes ? [x + near * (f.x - mx), y + near * (f.y - my)] : [x, y];
          // (Not where it'd have to go round for it.)
          const to = wayTo(f, px, py, f.r);
          bad += Math.max(0, to.long - (fish.length > 1 ? 0.9 : side ? 1 : 1.5)) + 3 * Math.max(0, 0.25 - to.long);
          const way = to.end + (fish.length < 2 ? 0.15 : 0.3) * (rnd() - 0.5);
          const [c, s] = [Math.cos(way), Math.sin(way)];
          // (And room to turn round in after it: a long fish needs much.)
          const end = { x: px + c * long, y: py + s * long, a: way };
          if (side) {
            // (The middle of the circle it's on by then.)
            const [cx, cy] = [px + 0.5 * long * c - side * swim.r * s, py + 0.5 * long * s + side * swim.r * c];
            bad += 30 * Math.hypot(cx - held(cx, 1, 0.5), cy - held(cy, 0.55, 0.45));
          } else bad += 3 * Math.min(outOf(end, f.r, 0.05, 1, 4.7), outOf(end, f.r, 0.05, -1, 4.7));
          // (The middle of its circle by then, or a little further on.)
          const goes = swim.way === "circle" ? [-Math.sign(swim.turn) * swim.r * s, Math.sign(swim.turn) * swim.r * c] : [0.3 * c, 0.3 * s];
          ends.push([end.x + goes[0], end.y + goes[1]]);
          const many = lanes ? Math.floor((count + i) / fish.length) : count;
          for (let k = 0; k < many; k++) {
            const along = ((k + 0.5 + 0.7 * (rnd() - 0.5)) / many) * long;
            const bend = 1.1 * f.r;
            const aside = (rnd() + rnd() - 1) * wide + side * bend * (1 - Math.cos(along / bend));
            const on = side ? bend * Math.sin(along / bend) : along;
            at.push([px + c * on - s * aside, py + s * on + c * aside, lanes ? i : -1]);
          }
          if (lanes) ways.push(goesBy(f, px, py, long + 0.35));
        }
        for (const [px, py] of at) {
          bad += (side ? 30 : 6) * Math.hypot(px - held(px, bx, ax), py - held(py, by, ay));
          if (!clear(px, py)) bad += 2;
          for (const b of fins) for (let i = 0; i < SPINE; i++) if ((b[i * 2] - px) ** 2 + (b[i * 2 + 1] - py) ** 2 < 0.003) bad += 0.2;
        }
        if (lanes) {
          // (When they've had it they're to be in the midst of the pond, not on their way out of it.)
          const [ex, ey] = [0, 1].map((k) => ends.reduce((sum, one) => sum + one[k], 0) / ends.length);
          bad += meet(ways, bodies, fish) + 10 * Math.hypot(ex - held(ex, 1.05, 0.45), ey - held(ey, 0.62, 0.38));
        }
        places.push({ bad, at });
      }
      places.sort((p, q) => p.bad - q.bad);
      const drift = rnd() * FULL_TURN;
      // (Where there was no good place they fall on the edge of what there is.)
      const strewn = ({ at }) => at.map(([px, py, whose]) => {
        const [x, y] = [held(px, bx, ax), held(py, by, ay)];
        const speed = 0.0012 + 0.0016 * rnd();
        const off = drift + 1.2 * (rnd() - 0.5);
        return {
          x, y, vx: Math.cos(off) * speed, vy: Math.sin(off) * speed, size: 3.5 + 1.9 * rnd(), turn: rnd() * FULL_TURN, spin: 0.24 * (rnd() - 0.5), own: 0.98 * rnd(),
          at: t + (fish.length < 2 ? THINKS : 0) + FALLS + 0.7 * rnd(), whose, by: -1, far: 0, eaten: 0, wet: false,
        };
      });
      notices(pond, rnd);
      const flakes = strewn(places[0]);
      food.flakes.push(...flakes);
      food.ways = null;
      food.tries = fish.length < 2 ? { flakes, all: TRIES.map((n) => places[n]), strewn, bad: Infinity, until: t + THINKS } : null;
      pond.food = food;
      return count;
    }
    // Each notices in its own time; one that's still here for the last pinch at once.
    function notices({ fish, t, swim }, rnd) {
      for (const f of fish) {
        if (f.mood === IDLES || f.mood === LEAVES) f.mood = EATS;
        else if (!f.mood) {
          f.at = t + 0.5 + (swim.way === "abreast" ? 0.5 : 0.9) * rnd();
          f.s = f.s || 0;
          f.hurry = f.hurry || 0;
        }
      }
    }
    // More for one that's alone falls among what's still lying: it could only swim to and fro between two
    // heaps. (Where that lies may not be settled yet: then this goes wherever that does.)
    function amongThem(food, lying, count, t, { ax, ay, bx, by }, rnd) {
      const beside = (one) => ({
        ...one, x: held(one.x + 0.05 * (rnd() - 0.5), bx, ax), y: held(one.y + 0.05 * (rnd() - 0.5), by, ay), size: 3.5 + 1.9 * rnd(), turn: rnd() * FULL_TURN, own: 0.98 * rnd(),
        at: t + THINKS + FALLS + 0.7 * rnd(), by: -1, far: 0, wet: false,
      });
      const from = food.tries ? food.tries.flakes : lying;
      const more = Array.from({ length: count }, (_, i) => beside(from[i % from.length]));
      food.flakes.push(...more);
      if (!food.tries) return;
      const { strewn } = food.tries;
      food.tries.strewn = (place) => {
        const first = strewn(place);
        return [...first, ...more.map((_, i) => beside(first[i % first.length]))];
      };
      food.tries.flakes.push(...more);
    }

    // One alone is all there is to see: how it would go is tried out for a few places, good and less so, one
    // with each step, before the first flake is to be seen (which is THINKS seconds later for it).
    const THINKS = 0.3;
    const TRIES = [0, 1, 4, 10, 25, 50, 90];
    function triesOne(pond) {
      const { food } = pond;
      const { flakes, all, strewn, bad, until } = food.tries;
      const next = strewn(all.shift());
      const now = foretold(pond, [...food.flakes.filter((one) => !flakes.includes(one)), ...next], bad);
      if (now < bad) {
        food.tries.bad = now;
        flakes.forEach((one, n) => Object.assign(one, next[n]));
      }
      if (now < 1.5 || !all.length || pond.t > until) food.tries = null;
    }

    // How it would go with this food for a fish that's alone, from a copy of it that swims on by itself: how
    // far it goes out of sight, and how much longer than it should it takes, until it has done again for a
    // while what it always does. (No further than `worst`.)
    function foretold(pond, flakes, worst) {
      const f = { ...pond.fish[0], wake: [], goal: null };
      f.trail = f.trail.slice(-160);
      f.keep = 160;
      if (f.off) f.off = { ...f.off };
      const copy = { ...pond, mid: pond.mid && [...pond.mid], food: { flakes: flakes.map((one) => ({ ...one, by: -1 })), rings: [] }, fish: [f] };
      let bad = 0;
      let eaten = false;
      let busy = copy.t;
      while (copy.t < pond.t + (eaten ? 36 : 27) && bad < worst && copy.t < busy + 8) {
        const [x, y] = [f.x, f.y];
        // (Step by step as it'll be drawn while there's food: a flake is had or missed by a hair.)
        const h = eaten ? 0.1 : 1 / FPS;
        copy.t += h;
        koiStep(copy, copy.t, h);
        if (!eaten || f.mood) busy = copy.t;
        eaten = !copy.food || copy.food.flakes.every((one) => one.eaten);
        if (Math.min(f.x, 1.5 - f.x, f.y, 1 - f.y) < 0.04) bad += 10 * Math.hypot(f.x - x, f.y - y);
        if (!eaten && copy.t > pond.t + 18) bad += 0.2 * h;
      }
      return eaten && !f.mood ? bad : bad + 5;
    }

    // How far outside the pond a place is, or so near its edge that it may as well be.
    const outside = (x, y) => Math.hypot(Math.max(0, 0.04 - x, x - 1.46), Math.max(0, 0.1 - y, y - 0.9));
    // How far out of it that comes that goes straight on for `from` and then round to one side.
    function outOf(f, r, from, side, round) {
      const [c, s] = [Math.cos(f.a), Math.sin(f.a)];
      let out = 0;
      for (let i = 1; i <= 4; i++) {
        const a = (round * i) / 4;
        const u = from + r * Math.sin(a);
        const v = side * r * (1 - Math.cos(a));
        const [px, py] = [f.x + u * c - v * s, f.y + u * s + v * c];
        out = Math.max(out, outside(px, py));
      }
      return out;
    }

    // The shortest way for a fish that turns in circles of radius r to have its nose at a place: how
    // long it is, which way it turns now (1 to its right, -1 to its left, 0 straight on), how far round.
    function wayTo(f, x, y, r) {
      const [c, s] = [Math.cos(f.a), Math.sin(f.a)];
      const ahead = (x - f.x) * c + (y - f.y) * s;
      const right = (y - f.y) * c - (x - f.x) * s;
      let best = null;
      // (Round so far that it would leave the pond costs more.)
      const now = outside(f.x, f.y);
      const leaves = (from, side, round) => 10 * (outOf(f, r, from, side, round) - now);
      // (And it goes on round the side it's turning to, or it'd waver between two that are as far.)
      const take = (long, side, round, end) => {
        const cost = long - (side * (f.w || 0) > 0.02 ? 0.12 : 0);
        if (!best || cost < best.cost) best = { cost, long, side, round, end: f.a + end };
      };
      for (const side of [1, -1]) {
        const v = side * right - r;
        const rest = ahead * ahead + v * v - r * r;
        if (rest >= 0) {
          const line = Math.sqrt(rest);
          const round = (Math.atan2(v, ahead) + Math.atan2(r, line) + 2 * FULL_TURN) % FULL_TURN;
          take(r * round + line + leaves(0, side, round), side, round, side * round);
        } else {
          // Too close at its side: on, until it can turn to it.
          const on = ahead + Math.sqrt(r * r - v * v);
          const round = (Math.atan2(v, ahead - on) + Math.PI / 2 + 2 * FULL_TURN) % FULL_TURN;
          take(on + r * round + leaves(on, side, round), 0, 0, side * round);
        }
      }
      return best;
    }

    // Where its nose comes by on the way to a place and `more` beyond: a point every PACE.
    const PACE = 0.04;
    function goesBy(from, x, y, more) {
      const out = [];
      const f = { ...from };
      let left = Infinity;
      for (let n = 0; n < 50 && left > 0; n++) {
        if (left > more) {
          const { long, side, round } = wayTo(f, x, y, f.r);
          f.a += side * Math.min(round, PACE / f.r);
          left = long <= PACE ? more : Infinity;
        } else left -= PACE;
        f.x += Math.cos(f.a) * PACE;
        f.y += Math.sin(f.a) * PACE;
        out.push([f.x, f.y]);
      }
      return out;
    }
    // How much those that go by these ways would swim over each other.
    function meet(ways, bodies, fish) {
      let bad = 0;
      ways.forEach((way, n) => {
        for (let g = 0; g < ways.length; g++) {
          if (g === n) continue;
          const body = Math.round((bodyOf(fish[g]) * 1.1) / PACE);
          for (let k = 0; k < way.length; k++) {
            const [x, y] = way[k];
            let near = 1;
            for (let j = Math.max(0, k - body); j <= Math.min(k, ways[g].length - 1); j++) near = Math.min(near, (ways[g][j][0] - x) ** 2 + (ways[g][j][1] - y) ** 2);
            // (What's left of where it lay at first.)
            for (let i = 0; i < BODY; i++) if (k + (i * body) / (BODY - 1) < body) near = Math.min(near, (bodies[g][i * 2] - x) ** 2 + (bodies[g][i * 2 + 1] - y) ** 2);
            if (near < 0.0121) bad += 0.3;
          }
        }
      });
      return bad;
    }

    // The turn and the speed a fish takes, of those it can, when it wants these: what's nearest to them and
    // keeps its nose off the others' bodies, and itself in the pond, for a body's length or so.
    const TURNS = [-1, -0.6, -0.3, 0, 0.3, 0.6, 1];
    function clearWay(f, n, turn, v, bend, fish, bodies) {
      const most = bend * Math.max(v, 0.02);
      const want = held(turn, most);
      // (As far as it needs to turn off. Of two, the first would sooner go on than wait.)
      const dt = held(0.045 / v, 1, 0.3);
      const out = Math.max(0, outside(f.x, f.y) - 0.01);
      let best = null;
      for (let i = -1; i < TURNS.length; i++) {
        const to = i < 0 ? want : TURNS[i] * most;
        for (const go of fish.length > 3 ? [1, 0.6] : fish.length > 1 ? [1, 0.75, 0.5] : [1]) {
          let cost = (0.4 * Math.abs(to - want)) / most + (0.25 + 0.25 / (1 + n)) * (1 - go);
          let [x, y, a, w] = [f.x, f.y, f.a, f.w];
          for (let k = 1; k <= 7 && (!best || cost < best.cost); k++) {
            w += (to * go - w) * 0.75;
            a += w * dt;
            x += Math.cos(a) * v * go * dt;
            y += Math.sin(a) * v * go * dt;
            cost += Math.max(0, outside(x, y) - out) * (fish.length > 1 ? 10 : 4);
            for (let g = 0; g < fish.length; g++) {
              if (g === n) continue;
              const other = fish[g];
              const apart = 0.15 * (f.long + other.long) + 0.015;
              // (On from its nose the way it goes and turns now.)
              const on = (other.pace || other.v) * k * dt;
              const to = other.a + held(other.w * k * dt, 1.5) / 2;
              let near = (other.x + Math.cos(to) * on - x) ** 2 + (other.y + Math.sin(to) * on - y) ** 2;
              for (let p = 0; p < BODY; p++) near = Math.min(near, (bodies[g][p * 2] - x) ** 2 + (bodies[g][p * 2 + 1] - y) ** 2);
              // (The six mind less: they've always swum over each other.)
              if (near < apart * apart) cost += (1 - Math.sqrt(near) / apart) * (5 - 0.5 * k) * (fish.length > 3 ? 0.5 : 1);
            }
          }
          if (!best || cost < best.cost) best = { cost, to, go };
        }
      }
      return [best.to, v * best.go];
    }

    // (wait: it glides on that much longer first.)
    function leaves(f, t, wait = 0) {
      f.mood = wait > 0 ? IDLES : LEAVES;
      f.at = t + wait;
      f.near = 0;
    }
    // How much they'd swim over each other, going back this way, and out of the pond: from a copy of it
    // that swims on by itself.
    const TRIED = 24;
    function tried(pond, to) {
      const fish = pond.fish.map((f) => ({ ...f, trail: f.trail.slice(-160), keep: 160, wake: [], off: null, slip: null }));
      const copy = { ...pond, lead: pond.lead && { ...pond.lead }, food: { flakes: [], rings: [] }, fish };
      to(copy, copy.t);
      let bad = 0;
      for (let n = 0; n < TRIED * 5 && copy.food; n++) {
        copy.t += 0.2;
        koiStep(copy, copy.t, 0.2);
        fish.forEach((g, m) => {
          bodyAt(g, bodies[m]);
          bad += 20 * Math.max(0, 0.05 - g.x, g.x - 1.45, 0.05 - g.y, g.y - 0.95);
          for (let k = 0; k < fish.length; k++) {
            if (k === m) continue;
            let near = 1;
            for (let i = 0; i < BODY; i++) near = Math.min(near, (bodies[m][i * 2] - fish[k].x) ** 2 + (bodies[m][i * 2 + 1] - fish[k].y) ** 2);
            if (near < 0.0064) bad += 1 + 20 * (0.08 - Math.sqrt(near));
          }
        });
      }
      return bad + 0.5 * fish.filter((f) => f.mood).length;
    }
    const bodies = Array.from({ length: MOST_KOI }, () => new Float32Array(BODY * 2));
    function feedStep(pond, t, h) {
      const { fish, food, swim } = pond;
      const { flakes, rings } = food;
      const way = swim.way || "roam";
      const was = fish.map((f) => [f.x, f.y]);
      SWIM[way](pond, t, h, swim);

      // The flakes: down, then adrift; one that's taken goes along with the mouth.
      for (const one of flakes) {
        if (t < one.at) continue;
        if (!one.wet) {
          one.wet = true;
          rings.push({ x: one.x, y: one.y, turn: one.turn, at: t, size: 0.75 });
        }
        one.turn += one.spin * h;
        if (one.eaten) {
          const f = fish[one.by];
          one.x += (f.x - one.x) * Math.min(1, h * 12);
          one.y += (f.y - one.y) * Math.min(1, h * 12);
        } else {
          one.x += one.vx * h;
          one.y += one.vy * h;
        }
      }
      while (rings.length && t - rings[0].at > RING_LIFE) rings.shift();
      food.flakes = flakes.filter((one) => !one.eaten || t - one.eaten < SWALLOW);
      const left = food.flakes.filter((one) => !one.eaten);
      for (let n = 0; n < fish.length; n++) bodyAt(fish[n], bodies[n]);

      // Nothing left: each glides on a moment, a row all alike, for it goes back together.
      if (!left.length) {
        fish.forEach((f, n) => {
          if (f.mood !== EATS && (way === "roam" || f.mood || !fish.some((g) => g.mood === EATS))) return;
          f.mood = IDLES;
          f.at = t + (way === "abreast" ? 1.6 : 1.1 + 0.9 * part(n * 0.618 + 0.3));
        });
      }
      // Then back: one that roams just does; those that keep a place together, by the way of a few on which
      // they swim over each other least. (Each way is tried out in one step of its own, while they glide.)
      const going = fish.filter((f) => f.mood === IDLES && t >= f.at);
      if (way === "roam" || fish.some((f) => f.mood === LEAVES || f.off)) going.forEach((f) => leaves(f, t));
      else if (going.length) {
        food.ways ||= (way === "circle" ? rounds : rows)(pond, t).map((to) => ({ to, bad: 0 }));
        const next = food.ways.find((one) => !one.bad);
        if (next) {
          next.bad = 1 + tried(pond, next.to);
          for (let n = 0; n < fish.length; n++) bodyAt(fish[n], bodies[n]);
        } else {
          // (None is good: they glide on, and they're tried again from where they are then. The longer that
          // takes the less it has to be: they'd be seen to wait.)
          const best = food.ways.reduce((a, one) => (one.bad < a.bad ? one : a));
          const late = t - Math.max(...fish.map((f) => f.at));
          if (fish.length < 2 || best.bad < 4 + 8 * late || late > 3) best.to(pond, t);
          food.ways = null;
        }
      } else food.ways = null;

      fish.forEach((f, n) => {
        if (!f.mood) {
          // What it does now is what it goes on from.
          f.s = Math.hypot(f.x - was[n][0], f.y - was[n][1]) / h;
          f.hurry += (0 - f.hurry) * Math.min(1, h * 1.5);
          f.more += f.hurry * h;
          if (!left.length || !(t >= f.at)) return;
          f.mood = EATS;
          f.off = f.goal = f.slip = null;
          return;
        }
        const v = f.v || 0.05;
        const bend = bendOf(f);
        let [turn, speed, quick, ease, k] = [0, v, 4, 1.8, 0];
        if (f.mood === EATS) {
          const goal = after(f, n, left, bend, fish, t);
          if (goal) {
            const { long, side, round } = goal;
            turn = side * Math.min(bend * f.s, round * 2.6);
            speed = v * (0.8 + (fish.length > 3 ? 1.9 : fish.length < 2 && way === "circle" ? 2.3 : 1.6) * eased(0.02, 0.34, long)) * (1 - 0.25 * Math.min(1, round / 1.5));
          } else {
            // More fish than flakes: it comes as far as the others, and waits there.
            const [mx, my] = [left.reduce((a, one) => a + one.x, 0) / left.length, left.reduce((a, one) => a + one.y, 0) / left.length];
            const d = Math.hypot(mx - f.x, my - f.y);
            turn = d > 0.3 ? held(wrapped(Math.atan2(my - f.y, mx - f.x) - f.a) * 1.5, bend * f.s) : wanted(f, t, 1, MARGIN);
            speed = v * (0.6 + 1.6 * eased(0.2, 0.5, d));
          }
          for (const one of left) {
            // (Where there are many each takes its time over one.)
            if (one.eaten || !one.wet || (fish.length > 3 && t - f.ate < CHEWS)) continue;
            const [dx, dy] = [f.x - one.x, f.y - one.y];
            const d = Math.hypot(dx, dy);
            // (It gets impatient, sooner where there are many; and nothing is to be left lying for good.)
            const lies = t - one.at;
            const pull = pullOf(f) * (1 + (fish.length > 3 ? eased(5, 16, lies) : (fish.length > 1 ? 1 : 0.8) * eased(7, 16, lies)) + eased(35, 65, lies));
            const ahead = -(dx * Math.cos(f.a) + dy * Math.sin(f.a));
            // (One further ahead only stirs, over to where the mouth comes by.)
            if (d >= pull && d < STIRS * pull && ahead > 0.3 * d) {
              const right = dy * Math.cos(f.a) - dx * Math.sin(f.a);
              const by = held(right, 0.022 * (1 - d / pull / STIRS) * 1.5 * h);
              one.x -= Math.sin(f.a) * by;
              one.y += Math.cos(f.a) * by;
            }
            if (d < pull && ahead > -0.35 * d) {
              const by = Math.min(d, (0.05 + 0.12 * (1 - d / pull)) * h);
              one.x += (dx / (d || 1)) * by;
              one.y += (dy / (d || 1)) * by;
              if (d - by < MOUTH) {
                one.eaten = t;
                one.by = n;
                f.ate = t;
                rings.push({ x: f.x, y: f.y, turn: f.a, at: t, size: 1 });
              }
            }
          }
        } else if (f.mood === IDLES) {
          // (One that goes round is already on its way round.)
          turn = way === "circle" ? (Math.sign(swim.turn) * f.s) / swim.r : 0.35 * wanted(f, t, 1, MARGIN);
          speed = 0.7 * v;
          ease = 1;
        } else {
          k = eased(0, 3, t - f.at);
          [ease, quick] = [1, 2.2];
          if (way === "circle") [turn, speed] = rejoins(pond, f, n, t, bend);
          else if (way === "roam") [turn, speed] = roams(f, t, swim);
          // Back at roaming it needn't look out for the others any more: it never did.
          let there = way === "roam";
          if (way === "abreast") [turn, speed] = [pond.lead.w + 1.2 * wrapped(pond.lead.a - f.a), swim.v * 1.6];
          else if (there && Math.min(f.x, 1.5 - f.x, f.y, 1 - f.y) < 0.25) there = Math.cos(Math.atan2(0.5 - f.y, 0.75 - f.x) - f.a) > 0.2;
          f.near = held(f.near + (there ? h / 3 : -h / 3), 1, 0);
        }
        const free = f.mood === LEAVES ? f.near : 0;
        // (On its way back to a place it knows that way is clear: tried.)
        const [safe, slower] = f.mood === LEAVES && way !== "roam" ? [turn, speed] : clearWay(f, n, turn, speed, bend, fish, bodies);
        turn = safe + (turn - safe) * free;
        speed = slower + (speed - slower) * free;
        f.s += (speed - f.s) * Math.min(1, h * ease);
        f.pace = f.s + (speed - f.s) * Math.min(k, free);
        forward(f, free < 1 ? held(turn, bend * f.pace) : turn, f.pace, h, quick);
        if (f.mood === LEAVES && k >= 1 && f.near >= 1) f.mood = 0;
        // Its tail beats faster as it hurries.
        f.hurry += (f.beat * 0.75 * held(f.pace / v - 1, 1.6, -0.3) - f.hurry) * Math.min(1, h * 1.5);
        f.more += f.hurry * h;
      });
      if (way === "circle") joins(pond, t);
      if (way === "abreast" && fish.every((f) => f.mood === LEAVES)) fallsIn(pond, t);
      if (!food.flakes.length && !rings.length && fish.every((f) => !f.mood && Math.abs(f.hurry) < 1e-4)) pond.food = null;
    }

    // Which flake a fish goes for, and the way there: of those no other is nearer to the one from which it
    // can be at the next ones soonest too. It keeps to it, unless that turns out to be a long way round.
    function after(f, n, left, bend, fish, t) {
      const r = 1.12 / bend;
      if (f.goal && (f.goal.eaten || f.goal.by !== n)) f.goal = null;
      if (f.goal) {
        const to = wayTo(f, f.goal.x, f.goal.y, r);
        f.goal.far = to.long;
        if (to.long < f.first + 0.08) {
          f.first = Math.min(f.first, to.long);
          return to;
        }
        f.goal.by = -1;
        f.goal = null;
      }
      // (One that found none a moment ago needn't look again yet.)
      if (t < f.looks) return null;
      let best = null;
      // (Without those taken a moment ago by one before it; and of many the nearest few will do.)
      const all = left.filter((one) => !one.eaten);
      const some = fish.length > 1 && all.length > 8 ? all.map((one) => [(one.x - f.x) ** 2 + (one.y - f.y) ** 2, one]).sort((p, q) => p[0] - q[0]).slice(0, 8).map((p) => p[1]) : all;
      for (const one of some) {
        const to = wayTo(f, one.x, one.y, r);
        if (one.by >= 0 && to.long > one.far * (fish.length > 3 ? 0.95 : 0.6)) continue;
        // (Those strewn for it first; another's only while that one has far to go for them.)
        if (one.whose >= 0 && one.whose !== n && (left.some((o) => o.whose === n) || wayTo(fish[one.whose], one.x, one.y, r).long < 1.5 * to.long)) continue;
        let cost = to.long;
        // (Not one that lies under another fish.)
        for (let g = 0; g < fish.length; g++) if (g !== n) for (let i = 0; i < BODY; i++) if ((bodies[g][i * 2] - one.x) ** 2 + (bodies[g][i * 2 + 1] - one.y) ** 2 < 0.004) cost += 0.1;
        let at = { x: one.x, y: one.y, a: to.end };
        const rest = some.filter((o) => o !== one && o.by < 0);
        for (let i = 0; i < (fish.length > 1 ? 3 : 14) && rest.length; i++) {
          let next = null;
          for (const o of rest) {
            const way = wayTo(at, o.x, o.y, r);
            if (!next || way.long < next.way.long) next = { o, way };
          }
          cost += next.way.long;
          at = { x: next.o.x, y: next.o.y, a: next.way.end };
          rest.splice(rest.indexOf(next.o), 1);
        }
        if (!best || cost < best.cost) best = { cost, one, to };
      }
      f.looks = best ? 0 : t + 0.25;
      if (!best) return null;
      best.one.by = n;
      best.one.far = best.to.long;
      f.goal = best.one;
      f.first = best.to.long;
      return best.to;
    }

    // The row again, where the three are nearest to it: the one that isn't drawn is put in their midst,
    // heading as most of them do and not out of the pond, and each gets the place it's nearest to. (A
    // row that doesn't wheel lies as it did.) They turn the way it heads first; then each glides over to
    // its place from where it is (`slip`: how far off that it still is, and how fast that changes).
    const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    function rows(pond) {
      const { fish, lead, swim } = pond;
      const slots = fish.map((f) => f.slot);
      const all = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * FULL_TURN;
        const row = swim.wheel === 0 ? lead.row : a;
        const [c, s] = [Math.cos(row), Math.sin(row)];
        let best = null;
        const heads = 0.06 * fish.reduce((sum, f) => sum + 1 - Math.cos(f.a - a), 0);
        for (const order of fish.length === 3 ? ORDERS : [fish.map((_, n) => n)]) {
          const to = fish.map((f, n) => [f.x + c * slots[order[n]][0] + s * slots[order[n]][1], f.y + s * slots[order[n]][0] - c * slots[order[n]][1]]);
          const x = held(to.reduce((sum, p) => sum + p[0], 0) / fish.length, 1.05, 0.45);
          const y = held(to.reduce((sum, p) => sum + p[1], 0) / fish.length, 0.65, 0.35);
          const cost = to.reduce((sum, p) => sum + (p[0] - x) ** 2 + (p[1] - y) ** 2, 0) + heads + 5 * ((x + 0.3 * Math.cos(a) - 0.75) ** 2 + (y + 0.3 * Math.sin(a) - 0.5) ** 2);
          if (!best || cost < best.cost) best = { cost, a, row, x, y, order };
        }
        all.push(best);
      }
      return all.sort((p, q) => p.cost - q.cost).slice(0, 8).flatMap((one) => [[0, 0, 0], [0, 1.5, 3], [3, 1.5, 0], [1.5, 3, 0]].map((waits) => ({ ...one, waits }))).map(({ a, row, x, y, order, waits }) => (to, t) => {
        to.fish.forEach((f, n) => { f.slot = slots[order[n]]; });
        // (It goes on nearly straight for a little, so that they can catch up with its turning.)
        Object.assign(to.lead, { x, y, a, row, w: 0, since: t, until: t + 9 });
        to.fish.forEach((f, n) => leaves(f, t, waits[n % 3]));
      });
    }
    function fallsIn(pond, t) {
      const { fish, lead, swim } = pond;
      if (fish.some((f) => Math.abs(wrapped(lead.a - f.a)) > 0.15 || f.pace < 0.7 * swim.v)) {
        lead.until = Math.min(Math.max(lead.until, t + 4), lead.since + 18);
        return;
      }
      const v = swim.v * (1 + 0.15 * Math.sin(t * 0.31));
      for (const f of fish) {
        const [dx, dy] = placeIn(lead, f);
        f.slip = [-dx, -dy, f.pace * Math.cos(f.a) - v * Math.cos(lead.a), f.pace * Math.sin(f.a) - v * Math.sin(lead.a)];
        f.mood = 0;
        f.at = Infinity;
      }
    }
    function slips(pond, f, h) {
      const { lead } = pond;
      const { slip } = f;
      // (Round another that's in between, not over it.)
      const off = [0, 0];
      const b = new Float32Array(BODY * 2);
      for (const g of pond.fish) {
        if (g === f) continue;
        bodyAt(g, b);
        for (let i = 0; i < BODY; i++) {
          const [x, y] = [f.x - b[i * 2], f.y - b[i * 2 + 1]];
          const d = Math.hypot(x, y) || 1;
          const k = 0.05 * held(1 - d / 0.12, 1, 0);
          off[0] += (x / d) * k;
          off[1] += (y / d) * k;
        }
      }
      const far = Math.hypot(slip[0], slip[1]);
      const to = Math.min(0.4, 0.014 / Math.max(far, 1e-6));
      const go = [off[0] - to * slip[0], off[1] - to * slip[1]];
      const less = Math.min(1, 0.02 / Math.max(Math.hypot(...go), 1e-6));
      for (const i of [0, 1]) {
        slip[i + 2] += (less * go[i] - slip[i + 2]) * Math.min(1, h * 0.5);
        slip[i] += slip[i + 2] * h;
      }
      const [dx, dy] = placeIn(lead, f);
      const [x, y] = [dx + slip[0], dy + slip[1]];
      const a = Math.atan2(y, x);
      f.w += (wrapped(a - f.a) / h - f.w) * Math.min(1, h * 4);
      f.a = a;
      f.x += x;
      f.y += y;
      if (far < 0.004 && Math.hypot(slip[2], slip[3]) < 0.002) f.slip = null;
    }

    // ---- back to a circle. It comes to them: its middle is put where they'd go round as they swim now,
    // and glides back to its own place (`mid`: how far off it is, and how fast that changes); and its
    // places, which go by the clock, are turned to where they are (`round`). Each steers for the
    // circle's line, and once it's on it and heads along it, what it's still off its place (`off`: how
    // far round, how far out) goes to nothing.
    function roundOf(pond, t) {
      const { r = 0.24, turn = 0.26, at = [0.75, 0.5], wander = [0.14, 0.05] } = pond.swim;
      const [mx, my, mvx, mvy] = pond.mid || [0, 0, 0, 0];
      return {
        r, turn, x: at[0] + wander[0] * Math.sin(t * 0.061) + mx, y: at[1] + wander[1] * Math.sin(t * 0.047 + 1) + my,
        vx: 0.061 * wander[0] * Math.cos(t * 0.061) + mvx, vy: 0.047 * wander[1] * Math.cos(t * 0.047 + 1) + mvy,
      };
    }
    const placeOn = (pond, f, n, t, turn) => t * turn + (n / pond.fish.length) * FULL_TURN + 0.1 * Math.sin(t * 0.19 + f.phase) + (pond.round || 0);
    function rounds(pond) {
      const ways = [];
      const alone = pond.fish.length < 2;
      for (const part of alone ? [1, 0.7, 0.4, 0.1] : [1, 0.6, 0.2]) {
        for (const on of alone ? [0.2] : [0.1, 0.8]) {
          for (const wait of alone ? [0] : [-2.5, 0, 2.5]) {
            ways.push((to, t) => {
              comesRound(to, t, part, on);
              to.fish.forEach((f, n) => leaves(f, t, n % 2 ? wait : -wait));
            });
          }
        }
      }
      return ways;
    }
    // (part: how far over to them the middle comes; ahead: how far round before each its place is.)
    function comesRound(pond, t, part, ahead) {
      pond.mid = null;
      const { fish } = pond;
      const own = roundOf(pond, t);
      const way = Math.sign(own.turn);
      const x = held(own.x + part * (fish.reduce((sum, f) => sum + f.x - way * Math.sin(f.a) * own.r, 0) / fish.length - own.x), 1.04, 0.46);
      const y = held(own.y + part * (fish.reduce((sum, f) => sum + f.y + way * Math.cos(f.a) * own.r, 0) / fish.length - own.y), 0.6, 0.4);
      pond.mid = [x - own.x, y - own.y, 0, 0];
      const off = fish.map((f, n) => Math.atan2(f.y - y, f.x - x) + way * ahead - placeOn(pond, f, n, t, own.turn));
      const mean = off.reduce((sum, one) => sum + wrapped(one - off[0]), 0) / off.length;
      pond.round = wrapped((pond.round || 0) + off[0] + mean);
    }
    // One step of what's on its way to nothing: v, no faster than `most` and changing softly.
    function goesHome(at, i, h, most) {
      const far = Math.hypot(at[0], at[1]);
      at[i + 2] += (-Math.min(0.3, most / Math.max(far, 1e-6)) * at[i] - at[i + 2]) * Math.min(1, h * 0.5);
      at[i] += at[i + 2] * h;
    }
    function midComesHome(pond, h) {
      for (const i of [0, 1]) goesHome(pond.mid, i, h, 0.01);
      if (Math.abs(pond.mid[0]) + Math.abs(pond.mid[1]) + Math.abs(pond.mid[2]) + Math.abs(pond.mid[3]) < 1e-6) pond.mid = null;
    }
    function rejoins(pond, f, n, t, bend) {
      const { r, turn, x, y } = roundOf(pond, t);
      const way = Math.sign(turn);
      const on = Math.atan2(f.y - y, f.x - x);
      const out = Math.hypot(f.x - x, f.y - y);
      // For a point of the line some way round from here, by the arc that goes through it.
      const look = on + way * held(0.9 - Math.abs(out - r), 0.9, 0.5);
      const [dx, dy] = [x + r * Math.cos(look) - f.x, y + r * Math.sin(look) - f.y];
      const off = wrapped(Math.atan2(dy, dx) - f.a);
      const late = way * wrapped(placeOn(pond, f, n, t, turn) - on);
      // (Heading quite another way it turns round to it, to the side that stays in the pond.)
      const round = (side) => ((side * off + FULL_TURN) % FULL_TURN) / bend + 8 * outOf(f, 1 / bend, 0, side, (side * off + FULL_TURN) % FULL_TURN) - (side * f.w > 0.02 ? 0.12 : 0);
      const steer = Math.abs(off) > 1.3 ? (round(1) < round(-1) ? 1 : -1) * bend * 0.9 : (2 * Math.sin(off)) / Math.max(0.05, Math.hypot(dx, dy));
      return [steer * f.s, r * Math.abs(turn) * (1 + held(late * 0.5, 0.35)) * (1 + 0.5 * eased(0.05, 0.25, Math.abs(out - r)))];
    }
    function joins(pond, t) {
      const { r, turn, x, y, vx, vy } = roundOf(pond, t);
      const way = Math.sign(turn);
      pond.fish.forEach((f, n) => {
        if (f.mood !== LEAVES || f.at === t) return;
        const on = Math.atan2(f.y - y, f.x - x);
        const out = Math.hypot(f.x - x, f.y - y);
        const line = r * (1 + 0.07 * Math.sin(t * 0.27 + f.phase2));
        if (Math.abs(out - line) > 0.045 || Math.abs(wrapped(f.a - on - (way * Math.PI) / 2)) > 0.25 || f.s < 0.8 * r * Math.abs(turn) || Math.abs(f.w - turn) > 0.12) return;
        // (How its place on the line goes by itself, which its own speed is counted from.)
        const goes = turn + 0.019 * Math.cos(t * 0.19 + f.phase);
        const widens = r * 0.0189 * Math.cos(t * 0.27 + f.phase2);
        const [dx, dy] = [f.s * Math.cos(f.a) - vx, f.s * Math.sin(f.a) - vy];
        const [c, s] = [Math.cos(on), Math.sin(on)];
        f.off = { on: wrapped(on - placeOn(pond, f, n, t, turn)), out: out - line, von: (dy * c - dx * s) / out - goes, vout: dx * c + dy * s - widens, done: false };
        f.mood = 0;
        f.at = Infinity;
      });
    }
    function settles(f, h, turn) {
      const { off } = f;
      off.von += (held(-0.5 * off.on, 0.35 * Math.abs(turn)) - off.von) * Math.min(1, h * 1.2);
      off.on += off.von * h;
      off.vout += (-0.2 * off.out - 0.9 * off.vout) * h;
      off.out += off.vout * h;
      off.done = Math.abs(off.on) + Math.abs(off.out) + Math.abs(off.von) + Math.abs(off.vout) < 1e-6;
    }

    // How food is drawn: a flake (larger and fainter while it falls), and the rings, each two arcs that
    // spread and fade.
    function flakeOn(out, one, t, w, h, z) {
      const fall = held((one.at - t) / FALLS, 1, 0);
      if (fall >= 1) return;
      const gone = one.eaten ? held((t - one.eaten) / SWALLOW, 1, 0) : 0;
      const s0 = z * 700;
      float(out, (w - 1.5 * s0) / 2 + one.x * s0, (h - s0) / 2 + one.y * s0, one.size * z * (1 + 0.8 * fall) * (1 - gone) + 0.01, one.turn, KINDS.flake, one.own, (1 - fall) * (1 - gone * gone), 0);
    }
    function foodRing(out, one, t, w, h, z) {
      const age = (t - one.at) / RING_LIFE;
      if (!(age > 0.02 && age < 1)) return;
      const s0 = z * 700;
      const crest = (2.6 + 4.5 * age) * one.size * z;
      const r = (2 + 26 * age) * one.size * z + 1.5 * crest;
      const alpha = 0.7 * Math.min(1, age * 8) * (1 - age) ** 1.6;
      for (const side of [0, 1]) float(out, (w - 1.5 * s0) / 2 + one.x * s0, (h - s0) / 2 + one.y * s0, r, one.turn + side * Math.PI, KINDS.wave, crest, alpha * (side ? 0.7 : 1), 0);
    }

    // A pond at time t, after a minute of swimming.
    function pondAt(t, preset) {
      const fish = schoolOf(preset).map((k, i) => ({
        x: k.x, y: k.y, a: k.turn, w: 0, long: k.long, kind: k.kind,
        v: k.v || 0.046 + 0.004 * ((i * 3) % 5), phase: i * 1.7, phase2: i * 2.9 + 1,
        // Where it has been, oldest first, as x, y, x, y...: its body lies along this, and long
        // fins trail along it further back. keep: how many numbers of it are enough.
        trail: [k.x, k.y], keep: k.fins ? Math.max(200, 2 * Math.ceil((k.long * KOI_SIZE * (1.1 + k.fins.tail)) / 0.004)) : 200,
        // Its ripples, the oldest first, RIPPLE numbers each.
        wake: [], more: 0, beat: (preset && preset.swim && preset.swim.beat) || 3, ...(k.slot ? { slot: k.slot } : {}),
      }));
      const pond = { t, seen: 0, fish, swim: (preset && preset.swim) || {} };
      if (pond.swim.way === "abreast") {
        const [x, y] = pond.swim.from || [0.75, 0.5];
        const a = pond.swim.turn || 0;
        pond.lead = { x, y, a, row: a, w: 0, phase: 0.6, phase2: 2 };
        for (const f of fish) {
          f.a = a;
          f.x = x - Math.cos(a) * f.slot[0] - Math.sin(a) * f.slot[1];
          f.y = y - Math.sin(a) * f.slot[0] + Math.cos(a) * f.slot[1];
          f.trail = [f.x, f.y];
        }
      }
      if (pond.swim.way === "circle") {
        SWIM.circle(pond, t - 60, 0, pond.swim);
        for (const f of fish) f.trail = [f.x, f.y];
      }
      // (Those on a circle are where the time says, so theirs has to end at t itself.)
      const last = pond.swim.way === "circle" ? 0 : 1;
      for (let n = 599 + last; n >= last; n--) koiStep(pond, t - n * 0.1, 0.1);
      return pond;
    }

    function pondGo(pond, seconds) {
      let left = seconds;
      while (left > 1e-6) {
        const h = Math.min(0.05, left);
        left -= h;
        pond.t += h;
        koiStep(pond, pond.t, h);
      }
    }

    // There's one pond for each school, and every canvas shows it: the big one and a small preview
    // are the same at any moment. Each that's moving calls this for its own frames, and only the
    // time nobody has counted yet is added, so two don't make it go twice as fast. With none
    // moving, it stands still, and goes on from there.
    const ponds = new Map();
    function pondNow(preset) {
      const school = schoolOf(preset);
      if (!ponds.has(school)) ponds.set(school, pondAt(CLOCK_START, preset));
      return ponds.get(school);
    }
    function pondTick(now, seconds, speed, preset) {
      const pond = pondNow(preset);
      if (!(seconds > 0)) return;
      const fresh = Math.min(seconds, Math.max(0, (now - pond.seen) / 1000));
      pond.seen = now;
      pondGo(pond, fresh * speed);
    }

    // The greatest width of a body, as a share of its length.
    const KOI_WIDE = 0.225;
    // Measured off a koi seen from above: how far along from nose to tail root, and half the
    // width there next to the greatest.
    const OUTLINE = [
      [0, 0], [0.004, 0.2], [0.011, 0.335], [0.022, 0.44], [0.036, 0.51], [0.055, 0.575], [0.08, 0.64], [0.11, 0.71], [0.14, 0.785], [0.17, 0.85],
      [0.2, 0.9], [0.24, 0.955], [0.29, 0.99], [0.35, 1], [0.4, 0.98], [0.46, 0.92], [0.52, 0.845], [0.57, 0.765], [0.62, 0.68], [0.68, 0.595],
      [0.73, 0.53], [0.78, 0.465], [0.82, 0.41], [0.85, 0.365], [0.89, 0.31], [0.93, 0.262], [0.96, 0.23], [1, 0.19], [1.04, 0.16],
    ];
    function outlineAt(u) {
      if (u <= 0) return 0;
      let i = 0;
      while (i < OUTLINE.length - 2 && OUTLINE[i + 1][0] < u) i += 1;
      const [a, p] = OUTLINE[i];
      const [b, q] = OUTLINE[i + 1];
      // The nose is round, so it's the square of the width that goes up evenly there.
      const f = Math.min(1, (u - a) / (b - a));
      if (b < 0.03) return Math.sqrt(p * p + (q * q - p * p) * f);
      const slope = (j) => {
        const from = OUTLINE[Math.max(0, j - 1)];
        const to = OUTLINE[Math.min(OUTLINE.length - 1, j + 1)];
        return ((to[1] - from[1]) / (to[0] - from[0])) * (b - a);
      };
      return p + (q - p) * f * f * (3 - 2 * f) + f * (1 - f) * ((1 - f) * slope(i) - f * slope(i + 1));
    }

    // The mesh every fish is drawn with, in the order it's painted: tail, small fins, front fins,
    // barbels, body, back fin. A corner is its part, two numbers saying where on the part it is
    // (a fin: across its rays and out along them; the body: along it and to which side), half the
    // width of the body there, which row of scales it is and how wide a scale is.
    const CORNER = 6;
    // (The last ones are the barbels again, in more steps, for the fish that are painted closer.)
    const PARTS = { tail: 0, anal: 2, pelvic: 4, front: 6, barbel: 8, body: 10, backShade: 11, fold: 12, back: 13, fine: 14 };
    function koiMesh() {
      const out = [];
      const quad = (a, b, c, d) => out.push(...a, ...b, ...c, ...c, ...b, ...d);
      const grid = (part, across, along, from, to, far) => {
        const at = (i, j) => [part, from + ((to - from) * i) / across, (far * j) / along, part === PARTS.backShade ? outlineAt(0.41 + (0.42 * far * j) / along) : 0, 0, 0];
        for (let i = 0; i < across; i++) for (let j = 0; j < along; j++) quad(at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1));
      };
      for (const part of [0, 1, 2, 3, 4, 5, 6, 7]) grid(part, part < 2 ? 12 : 9, part < 2 ? 18 : 13, -0.05, 1.05, 1.03);
      for (const part of [8, 9]) grid(part, 1, 9, -1, 1, 1);
      // Closer together at the nose, where the outline turns quickest.
      const steps = [-0.012];
      for (let i = 0; i <= 14; i++) steps.push(0.05 * (i / 14) ** 2);
      for (let i = 1; i <= 66; i++) steps.push(0.05 + (0.98 * i) / 66);
      let row = 0;
      let before = 0;
      const slices = steps.map((u) => {
        const half = outlineAt(u);
        // A scale is 0.145 of the greatest width wide, less where the body is thin; a row is
        // less than half of that further back, as each scale lies half over the next two.
        const wide = 0.29 * (0.42 + 0.58 * half);
        row += ((u - before) * 2) / KOI_WIDE / (wide * 0.44);
        before = u;
        return [u, half, row, wide];
      });
      const at = ([u, half, r, wide], side) => [PARTS.body, u, side, half, r, wide];
      for (let i = 0; i + 1 < slices.length; i++) quad(at(slices[i], -1), at(slices[i + 1], -1), at(slices[i], 1), at(slices[i + 1], 1));
      // (The shade is told how wide the body is where it lies: as far along as the shader puts it.)
      for (const part of [PARTS.backShade, PARTS.fold, PARTS.back]) grid(part, 4, 20, -0.05, 1.05, 1.03);
      for (const part of [PARTS.fine, PARTS.fine + 1]) grid(part, 1, 28, -1, 1, 1);
      return new Float32Array(out);
    }

    // The spine, twelve points from the nose back along the way the fish came.
    const SPINE = 12;
    const SPINE_MOST = 25;
    const sx = new Float32Array(SPINE_MOST);
    const sy = new Float32Array(SPINE_MOST);
    const nx = new Float32Array(SPINE);
    const ny = new Float32Array(SPINE);

    // `count` points, `gap` apart, the first one `from` behind the nose.
    function spineOf(fish, gap, count, from = 0) {
      const trail = fish.trail;
      let x = fish.x;
      let y = fish.y;
      let gone = from > 0 ? gap - from : 0;
      let k = trail.length - 2;
      sx[0] = x;
      sy[0] = y;
      for (let j = from > 0 ? 0 : 1; j < count;) {
        if (k < 0) {
          // (Before it has swum that far: straight back.)
          x -= Math.cos(fish.a) * (gap - gone);
          y -= Math.sin(fish.a) * (gap - gone);
          gone = 0;
          sx[j] = x;
          sy[j] = y;
          j += 1;
          continue;
        }
        const dx = trail[k] - x;
        const dy = trail[k + 1] - y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > 0 && gone + d >= gap) {
          const f = (gap - gone) / d;
          x += dx * f;
          y += dy * f;
          sx[j] = x;
          sy[j] = y;
          j += 1;
          gone = 0;
        } else {
          gone += d;
          x = trail[k];
          y = trail[k + 1];
          k -= 2;
        }
      }
    }

    // What the shader is told of every fish: its spine (12 points), then twice four numbers:
    // half its greatest width, how the back fin leans, both front fins' flap; the tail's lean, its
    // curl, which half of it is the bigger, a number of its own.
    const POSE = 8;
    // How soon a turn lays the back fin over to the outer side.
    const LEAN = 2.2;
    const held = (v, most, least = -most) => Math.max(least, Math.min(most, v));
    function pondPose(pond, w, h, spines, poses) {
      const { t } = pond;
      const s0 = Math.max(w / 1.5, h);
      const ox = (w - 1.5 * s0) / 2;
      const oy = (h - s0) / 2;
      const end = SPINE - 1;
      for (let n = 0; n < pond.fish.length; n++) {
        const fish = pond.fish[n];
        const long = fish.long * KOI_SIZE;
        spineOf(fish, long / (SPINE - 1), SPINE);
        const L = long * s0;
        for (let i = 0; i < SPINE; i++) {
          sx[i] = ox + sx[i] * s0;
          sy[i] = oy + sy[i] * s0;
        }
        for (let i = 0; i < SPINE; i++) {
          const a = Math.max(0, i - 1);
          const b = Math.min(end, i + 1);
          const dx = sx[a] - sx[b];
          const dy = sy[a] - sy[b];
          const d = Math.sqrt(dx * dx + dy * dy) || 1;
          nx[i] = -dy / d;
          ny[i] = dx / d;
        }
        // How far the back half is bent to the side already, before the beat.
        const turned = Math.atan2(nx[4] * ny[end] - ny[4] * nx[end], nx[4] * nx[end] + ny[4] * ny[end]);
        // The beat of the tail: a wave from the head back, wider towards the end.
        const at = n * SPINE * 2;
        for (let i = 0; i < SPINE; i++) {
          const sway = L * 0.05 * (i / end) ** 1.4 * Math.sin(t * fish.beat - i * 0.55 + fish.phase + fish.more);
          spines[at + i * 2] = sx[i] + nx[i] * sway;
          spines[at + i * 2 + 1] = sy[i] + ny[i] * sway;
        }
        const own = Math.sin(fish.phase * 2.3 + 0.4);
        const slow = Math.sin(t * 0.21 + fish.phase2);
        const p = n * POSE;
        poses[p] = L * KOI_WIDE * 0.5;
        poses[p + 1] = Math.tanh(LEAN * turned + 0.9 * own + 0.4 * slow);
        poses[p + 2] = 0.24 * Math.sin(t * 1.7 + fish.phase);
        poses[p + 3] = 0.24 * Math.sin(t * 1.7 + fish.phase + 0.7);
        poses[p + 4] = held(turned * 0.35, 0.4) + 0.2 * Math.sin(t * fish.beat - 6.9 + fish.phase + fish.more);
        poses[p + 5] = held(turned * 0.5, 0.5) + 0.42 * Math.sin(t * fish.beat - 7.9 + fish.phase + fish.more);
        poses[p + 6] = held(turned * 1.1 + 0.6 * own + 0.3 * slow, 1);
        poses[p + 7] = fish.phase;
      }
    }

    // ---- long fins
    //
    // (None in the list has these any more: all have fins cut to measure, SHEETS, further down.)
    // A fish whose preset gives it `fins` has veils in place of the short ones: strands of thin
    // cloth, each a ribbon along a path of PATH points that's worked out here, bending with the
    // swimming and lagging behind it. Lengths are in the body's own:
    //   tail, front, rear   how long the tail's, the front fins' and the other fins' longest strand is
    //   spread              how far the tail fans out (1 as it is below)
    //   wave                how much they flow (1)
    //   wide                how wide each strand is (1)
    //   thick               how much of what's behind they cover (1; less is more like glass)
    //   root, tip, ray      which of the koi's inks they are at the body, at the end, and along
    //                       the rays and folds that catch the light
    //   back                false: no fin along the back
    // The strands, in the order they're painted: which fin; how far along the body it's rooted, on
    // which side and how far out; which way it leaves the body and which way it ends, outward from
    // straight back; how long and how wide next to the fin's longest; how many rays.
    const VEILS = [
      ["tail", 0.9, -1, 0.5, 0.66, 0.42, 0.72, 0.3, 10], ["tail", 0.9, 1, 0.5, 0.62, 0.36, 0.66, 0.3, 10],
      ["tail", 0.9, -1, 0.35, 0.42, 0.06, 0.98, 0.36, 13], ["tail", 0.9, 1, 0.35, 0.44, 0.12, 0.9, 0.36, 13],
      ["tail", 0.89, -1, 0.15, 0.2, -0.24, 0.84, 0.34, 13], ["tail", 0.89, 1, 0.15, 0.16, -0.3, 1, 0.34, 13],
      ["tail", 0.87, 1, 0, 0.02, 0.1, 0.8, 0.24, 9],
      ["rear", 0.8, -1, 0.5, 0.5, 0.1, 0.92, 0.3, 7], ["rear", 0.8, 1, 0.5, 0.5, 0.1, 1, 0.3, 7],
      ["rear", 0.7, -1, 0.5, 0.55, 0.05, 0.8, 0.3, 7], ["rear", 0.7, 1, 0.5, 0.55, 0.05, 0.74, 0.3, 7],
      ["rear", 0.5, -1, 0.7, 0.95, 0, 0.82, 0.4, 9], ["rear", 0.5, 1, 0.7, 0.95, 0, 0.88, 0.4, 9],
      ["front", 0.3, -1, 0.72, 1.05, -0.3, 0.74, 0.36, 10], ["front", 0.3, 1, 0.72, 1.05, -0.3, 0.74, 0.36, 10],
      ["front", 0.28, -1, 0.78, 1.45, -0.15, 1, 0.46, 14], ["front", 0.28, 1, 0.78, 1.45, -0.15, 1, 0.46, 14],
    ];
    const PATH = 14;
    const TRAIN = 24;
    const bends = new Float32Array(TRAIN + 1);
    // The paths of one fish's strands (PATH points each, in pixels) and four numbers of each: half
    // its width, its rays, a number of its own and how far its folds have run. spines: as
    // pondPose left them.
    function pondVeils(pond, w, h, n, fins, spines, paths, strands) {
      const fish = pond.fish[n];
      const { t } = pond;
      const long = fish.long * KOI_SIZE;
      const s0 = Math.max(w / 1.5, h);
      const L = long * s0;
      const end = SPINE - 1;
      const at = n * SPINE * 2;
      // How much further round the way it came has turned, the further back behind the tail.
      const gap = (long * fins.tail) / TRAIN;
      spineOf(fish, long / end, SPINE);
      let [x, y] = [sx[end], sy[end]];
      let was = Math.atan2(sy[end] - sy[end - 2], sx[end] - sx[end - 2]);
      spineOf(fish, gap, SPINE_MOST, long);
      bends[0] = 0;
      for (let j = 1; j <= TRAIN; j++) {
        const a = Math.atan2(sy[j] - y, sx[j] - x);
        bends[j] = bends[j - 1] + Math.atan2(Math.sin(a - was), Math.cos(a - was));
        was = a;
        [x, y] = [sx[j], sy[j]];
      }
      const { spread = 1, wave = 1, wide = 1 } = fins;
      for (let i = 0; i < VEILS.length; i++) {
        const [fin, u, side, aside, from, to, share, width, rays] = VEILS[i];
        const own = part(Math.sin(i * 12.9898 + fish.phase * 7.1) * 43758.5453);
        const f = u * end;
        const k = Math.min(end - 1, Math.floor(f));
        const [ax, ay, bx, by] = [spines[at + k * 2], spines[at + k * 2 + 1], spines[at + k * 2 + 2], spines[at + k * 2 + 3]];
        const back = Math.atan2(by - ay, bx - ax);
        const half = outlineAt(u) * L * KOI_WIDE * 0.5;
        x = ax + (bx - ax) * (f - k) + Math.sin(back) * side * aside * half;
        y = ay + (by - ay) * (f - k) - Math.cos(back) * side * aside * half;
        const tail = fin === "tail";
        const reach = share * fins[fin];
        const step = (reach * L) / (PATH - 1);
        const flap = fin === "front" ? 0.22 * Math.sin(t * 1.7 + fish.phase + (side > 0 ? 0.7 : 0)) : 0;
        const beat = beatOf(fish, t);
        for (let j = 0; j < PATH; j++) {
          const p = (i * PATH + j) * 2;
          paths[p] = x;
          paths[p + 1] = y;
          const r = (j + 0.5) / (PATH - 1);
          // (The tail's leave the body together, and part further on.)
          const out = (from + (to - from) * (tail ? r : r ** 0.7)) * (tail ? 0.3 + 0.7 * Math.min(1, r / 0.3) : 1);
          // The way it came, further back for a longer strand; and waves running out along it,
          // the slower one its own.
          const b = Math.min(TRAIN, tail ? (r * share) * TRAIN : 0);
          const c = Math.floor(b);
          const bend = 0.62 * (bends[c] + (b - c) * (bends[Math.min(TRAIN, c + 1)] - bends[c]));
          const flow = tail
            ? (0.42 * r ** 0.6 * Math.sin(beat - 0.5 - 3.2 * r * Math.sqrt(reach) - own * 0.7) + r * (0.95 * Math.sin(t * 0.9 - 5.2 * r + own * 0.8 + fish.phase2) + 0.5 * Math.sin(t * 1.3 - 6.5 * r + own * 6.3))) * wave
            : (0.1 * Math.sin(beat - 1.5 - 2.5 * r + own * 2) * r + 0.2 * r * Math.sin(t * 1.3 - 3.5 * r + own * 6.3)) * wave;
          const a = back + bend + flow - side * (out * (tail ? spread : 1) + flap * (1 - 0.6 * r));
          x += Math.cos(a) * step;
          y += Math.sin(a) * step;
        }
        const q = i * 4;
        strands[q] = width * wide * L * (tail ? Math.min(1.25, 0.55 + 0.3 * fins.tail) : fins[fin]) * 0.5;
        strands[q + 1] = rays;
        strands[q + 2] = i * 7 + n * 5;
        strands[q + 3] = (t * (0.5 + 0.3 * own) + own * 40) % FULL_TURN;
      }
    }

    // ---- sheets
    //
    // Fins cut to measure, in place of VEILS: `fins.sheets`, up to SHEETS of them in the order they're
    // painted. Each is cloth between two edges that start at the body. Lengths are in the body's own
    // greatest widths (it's 1 / KOI_WIDE of them long), angles in radians from straight back, those to
    // the fish's right above 0:
    //   at           where the two edges start: how far behind the tail's root (below 0: on the body)
    //                and how far to the right, twice
    //   one, other   an edge: its length, then which way it heads at six places from start to end
    //   on           [which sheet, which of its edges (0, 1), from where, to where along it]: it starts
    //                there instead, on one that's painted before it
    //   point        true: the two edges end in one point, however they swing
    //   tail         it hangs in the tail's swing (below); without it, it's a fin at the body's side
    //   back         it's the fin along the back: it bends as the back does and goes on along the tail's
    //                line, and is painted over the body. These are the last in the list
    //   rays         how many run along it
    //   cut          its end: how far that's hollowed out between the edges' ends; how many teeth it
    //                has; how deep they are (above 0 points with hollows between them, below 0 rounds
    //                with nicks between them); how torn it is. All but the number as shares of its length
    //   thin         how much of the cover the cloth has elsewhere it has (1); solid (0 to 1): how
    //                much it covers at least
    //   root, tip, ray   its own inks, where they aren't the fins'
    //   streak       [ink, from, to, until, how strongly]: rays picked out in that ink between two
    //                places across it, fading out at a share of its length
    // And for all of a fish's sheets, in `fins`:
    //   swing        how the tail hangs: [how far it swings (radians), how long one wave of that is,
    //                how many seconds one takes, where it reaches its full swing, how far it follows a turn]
    //   cloth        how much it covers: at the body, up to what share of its length that thins out,
    //                beyond that, and its rays
    //   hem          [ink, how strongly]: the line round every edge
    //   girth        how much fuller the body's rear is (the skin's `rear`), for the tail to start as wide (0)
    //   laid         true: the tail's sheets are measured as they lie with the tail pulled straight, and
    //                laid along its line as that swings, like ribbons: none gets narrower or crosses itself
    //   play         [ink, ink, how strongly]: two inks that drift over it, like mother of pearl
    //   sparks       how many tiny lights ride on it (0)
    //   even         how alike its rays are, and how broad (0 to 1): 0 is a few bright ones among many faint
    const SHEETS = 14;
    const EDGE = 13;
    const HEADS = 6;
    // Where a sheet's edge heads at a share r of its length.
    function headed(edge, r) {
      const f = r * (HEADS - 1);
      const k = Math.min(HEADS - 2, Math.floor(f));
      return edge[k + 1] + (edge[k + 2] - edge[k + 1]) * (f - k);
    }
    const eased = (from, to, v) => { const f = held((v - from) / (to - from), 1, 0); return f * f * (3 - 2 * f); };
    // The tail's own line: a point every STEP of a width from its root back.
    const STEP = 0.25;
    const LINE = 36;
    const lineX = new Float32Array(LINE);
    const lineY = new Float32Array(LINE);
    const lineA = new Float32Array(LINE);
    // The edges of a sheet that's laid along the tail, with that pulled straight: how far behind the
    // tail's root each point is and how far to the right, twice EDGE of them.
    const restOf = new Map();
    function atRest(sheet) {
      if (restOf.has(sheet)) return restOf.get(sheet);
      const out = new Float32Array(EDGE * 4);
      [sheet.one, sheet.other].forEach((edge, e) => {
        let [s, v] = [sheet.at[e * 2], sheet.at[e * 2 + 1]];
        for (let j = 0; j < EDGE; j++) {
          out.set([s, v], (e * EDGE + j) * 2);
          const a = headed(edge, (j + 0.5) / (EDGE - 1));
          s += (Math.cos(a) * edge[0]) / (EDGE - 1);
          v += (Math.sin(a) * edge[0]) / (EDGE - 1);
        }
      });
      if (sheet.point) drawnTogether(out, 0);
      restOf.set(sheet, out);
      return out;
    }
    // Brings the end of an edge to that of the one before it; p: where that one starts.
    function drawnTogether(edges, p) {
      const q = p + EDGE * 2;
      const [dx, dy] = [edges[q - 2] - edges[q + EDGE * 2 - 2], edges[q - 1] - edges[q + EDGE * 2 - 1]];
      for (let j = 1; j < EDGE; j++) {
        const f = eased(0.3, 1, j / (EDGE - 1));
        edges[q + j * 2] += dx * f;
        edges[q + j * 2 + 1] += dy * f;
      }
    }
    // The edges of one fish's sheets (EDGE points each, two edges a sheet, in pixels). spines: as
    // pondPose left them.
    function pondSheets(pond, w, h, n, fins, spines, edges) {
      const fish = pond.fish[n];
      const { t } = pond;
      const long = fish.long * KOI_SIZE;
      const L = long * Math.max(w / 1.5, h);
      const wide = L * KOI_WIDE;
      const end = SPINE - 1;
      const at = n * SPINE * 2;
      const [swing = 0.7, wave = 4.4, seconds = 6, late = 1, most = 1.2] = fins.swing || [];
      const { girth = 0, laid = false } = fins;
      // Which way the body's end lies, and how the way it came has turned behind that, as in pondVeils.
      const gap = (long * fins.tail) / TRAIN;
      spineOf(fish, long / end, SPINE);
      let [x, y] = [sx[end], sy[end]];
      const lies = Math.atan2(sy[end] - sy[end - 2], sx[end] - sx[end - 2]);
      let was = lies;
      spineOf(fish, gap, SPINE_MOST, long);
      bends[0] = 0;
      for (let j = 1; j <= TRAIN; j++) {
        const a = Math.atan2(sy[j] - y, sx[j] - x);
        bends[j] = bends[j - 1] + Math.atan2(Math.sin(a - was), Math.cos(a - was));
        was = a;
        [x, y] = [sx[j], sy[j]];
      }
      const beat = beatOf(fish, t);
      const turn = (FULL_TURN * t) / seconds + fish.phase;
      const back = Math.atan2(spines[at + end * 2 + 1] - spines[at + end * 2 - 1], spines[at + end * 2] - spines[at + end * 2 - 2]);
      const wag = Math.atan2(Math.sin(back - lies), Math.cos(back - lies));
      // Which way the tail heads s widths behind its root, off from the way the body lies: with the
      // body's own beat, which is soon lost in it (or so long a tail would swing like a board); along
      // the way it came, but never round into itself; and in a slow wave that runs out along it.
      const hangs = (s) => {
        if (s <= 0) return wag;
        const b = Math.min(TRAIN, (s * KOI_WIDE * TRAIN) / fins.tail);
        const c = Math.floor(b);
        const bend = bends[c] + (b - c) * (bends[Math.min(TRAIN, c + 1)] - bends[c]);
        return wag * Math.exp(-s / 1.6) + most * Math.tanh(bend / most) - swing * eased(-0.3, late, s) * Math.sin(turn - (FULL_TURN * s) / wave)
          + 0.16 * Math.exp(-s / 1.4) * eased(0, 0.5, s) * Math.sin(beat - 0.6 - 0.8 * s);
      };
      [x, y] = [spines[at + end * 2], spines[at + end * 2 + 1]];
      for (let j = 0; j < LINE; j++) {
        lineX[j] = x;
        lineY[j] = y;
        lineA[j] = lies + hangs(j * STEP);
        const a = lies + hangs((j + 0.5) * STEP);
        x += Math.cos(a) * STEP * wide;
        y += Math.sin(a) * STEP * wide;
      }
      // Which way the back lies s widths behind the tail's root: on the body (below 0) as that bends.
      const bit = (k) => Math.atan2(spines[at + k * 2 + 3] - spines[at + k * 2 + 1], spines[at + k * 2 + 2] - spines[at + k * 2]);
      const lying = (s) => {
        if (s > 0) return lies + hangs(s);
        const f = held(1 + s * KOI_WIDE, 1, 0) * end - 0.5;
        const k = held(Math.floor(f), end - 2, 0);
        const a = bit(k);
        const b = bit(k + 1);
        return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * held(f - k, 1, 0);
      };
      fins.sheets.forEach((sheet, i) => {
        const own = part(Math.sin(i * 12.9898 + fish.phase * 7.1) * 43758.5453);
        if (laid && sheet.tail) {
          const rest = atRest(sheet);
          for (let p = 0; p < EDGE * 2; p++) {
            const s = rest[p * 2];
            // (Each stirs a little on its own, more the further back, and its hems a little against each other.)
            const stir = 0.09 * held(s, 2.5, 0) * Math.sin(t * 0.9 - 1.3 * s + own * 6.3) + 0.05 * Math.sin((Math.PI * (p % EDGE)) / (EDGE - 1)) * Math.sin(t * 1.3 - 3.1 * s + own * 9 + (p < EDGE ? 0 : 2));
            let v = rest[p * 2 + 1];
            let a = 0;
            if (s <= 0) {
              const u = Math.max(0, 1 + s * KOI_WIDE);
              const k = Math.min(end - 1, Math.floor(u * end));
              const f = u * end - k;
              x = spines[at + k * 2] + (spines[at + k * 2 + 2] - spines[at + k * 2]) * f;
              y = spines[at + k * 2 + 1] + (spines[at + k * 2 + 3] - spines[at + k * 2 + 1]) * f;
              v = held(v, 0.44 * (outlineAt(u) + 0.13 * girth * eased(0.42, 0.8, u)));
              a = lying(s);
            } else {
              const k = Math.min(LINE - 2, Math.floor(s / STEP));
              const f = Math.min(1, s / STEP - k);
              x = lineX[k] + (lineX[k + 1] - lineX[k]) * f;
              y = lineY[k] + (lineY[k + 1] - lineY[k]) * f;
              a = lineA[k] + (lineA[k + 1] - lineA[k]) * f;
            }
            const q = (i * 2 * EDGE + p) * 2;
            edges[q] = x + Math.sin(a) * (v + stir) * wide;
            edges[q + 1] = y - Math.cos(a) * (v + stir) * wide;
          }
          // (Where the line bends sharply an edge inside the bend would have a corner.)
          for (let e = 0; e < 2; e++) {
            const p = (i * 2 + e) * EDGE * 2;
            for (const k of [0, 1]) {
              let was = edges[p + k];
              for (let j = 1; j + 1 < EDGE; j++) {
                const now = edges[p + j * 2 + k];
                edges[p + j * 2 + k] = (was + 2 * now + edges[p + j * 2 + 2 + k]) / 4;
                was = now;
              }
            }
          }
          return;
        }
        for (let e = 0; e < 2; e++) {
          const [from, aside] = [sheet.at[e * 2], sheet.at[e * 2 + 1]];
          const edge = e ? sheet.other : sheet.one;
          const side = sheet.at[1] < 0 ? -1 : 1;
          let along = back;
          if (from <= 0) {
            const f = Math.max(0, 1 + from * KOI_WIDE) * end;
            const k = Math.min(end - 1, Math.floor(f));
            const [ax, ay, bx, by] = [spines[at + k * 2], spines[at + k * 2 + 1], spines[at + k * 2 + 2], spines[at + k * 2 + 3]];
            along = Math.atan2(by - ay, bx - ax);
            x = ax + (bx - ax) * (f - k);
            y = ay + (by - ay) * (f - k);
          } else {
            const k = Math.min(LINE - 2, Math.floor(from / STEP));
            const f = Math.min(1, from / STEP - k);
            x = lineX[k] + (lineX[k + 1] - lineX[k]) * f;
            y = lineY[k] + (lineY[k + 1] - lineY[k]) * f;
            along = Math.atan2(lineY[k + 1] - lineY[k], lineX[k + 1] - lineX[k]);
          }
          // (On the body, never out past its side, which a fin would then hang beside.)
          const u = Math.max(0, 1 + from * KOI_WIDE);
          const off = from <= 0 ? held(aside, 0.44 * (outlineAt(u) + 0.13 * girth * eased(0.42, 0.8, u))) : aside;
          x += Math.sin(along) * off * wide;
          y -= Math.cos(along) * off * wide;
          if (sheet.on) {
            const f = sheet.on[2 + e] * (EDGE - 1);
            const k = Math.min(EDGE - 2, Math.floor(f));
            const p = ((sheet.on[0] * 2 + sheet.on[1]) * EDGE + k) * 2;
            x = edges[p] + (edges[p + 2] - edges[p]) * (f - k);
            y = edges[p + 1] + (edges[p + 3] - edges[p + 1]) * (f - k);
          }
          const step = (edge[0] * wide) / (EDGE - 1);
          // (A fin at the side beats slowly from its root, and its end trails after that.)
          const flap = sheet.tail || sheet.back ? 0 : 0.15 * Math.sin(t * 1.7 + fish.phase + (side > 0 ? 0.7 : 0) + from);
          for (let j = 0; j < EDGE; j++) {
            const p = ((i * 2 + e) * EDGE + j) * 2;
            edges[p] = x;
            edges[p + 1] = y;
            const r = (j + 0.5) / (EDGE - 1);
            const s = from + r * edge[0];
            const ripple = (sheet.tail ? 0.09 : 0.1) * r * Math.sin(t * 1.1 - 3.4 * r + own * 6.3);
            // (Each hangs a little behind the others, or the tail would be one stiff board.)
            const a = (sheet.tail ? lies + hangs(s - 0.18 * own * r) : sheet.back ? lying(s) : along) - headed(edge, r) + (sheet.back ? 0.7 : 1) * ripple
              - (sheet.tail || sheet.back ? 0 : side * (flap * (1 - 0.4 * r) + 0.13 * r * Math.sin(t * 1.7 + fish.phase - 1.6)));
            x += Math.cos(a) * step;
            y += Math.sin(a) * step;
          }
        }
        if (sheet.point) drawnTogether(edges, i * 2 * EDGE * 2);
      });
    }
    // What never changes of a fish's sheets, for the shader: four numbers of each, four times.
    const cutTo = new Map();
    function sheetsOf(fins, body) {
      if (cutTo.has(fins)) return cutTo.get(fins);
      const { sheets, root = body, tip = root, ray = tip, cloth = [0.95, 0.5, 0.2, 0.7], hem = [ray, 0.8], sparks = 0, even = 0, play = [0, 0, 0] } = fins;
      if (sheets.length > SHEETS) throw new Error("too many sheets");
      // How many of them are painted before the body.
      const under = sheets.filter((one) => !one.back).length;
      if (sheets.slice(under).some((one) => !one.back)) throw new Error("the sheets along the back come last");
      const four = () => new Float32Array(SHEETS * 4);
      const out = { count: sheets.length, under, cuts: four(), weaves: four(), inks: four(), streaks: four(), cloth: new Float32Array(cloth), hem: new Float32Array([...hem, sparks, even]), play: new Float32Array([...play, 0]) };
      sheets.forEach((one, i) => {
        const { rays, cut = [0, 0, 0, 0], thin = 1, solid = 0, streak = [0, 0, 0, 0, 0] } = one;
        out.cuts.set(cut, i * 4);
        out.weaves.set([rays, i * 7 + 3, thin, solid], i * 4);
        out.inks.set([one.root === undefined ? root : one.root, one.tip === undefined ? tip : one.tip, one.ray === undefined ? ray : one.ray, streak[0]], i * 4);
        out.streaks.set(streak.slice(1), i * 4);
      });
      cutTo.set(fins, out);
      return out;
    }

    // The skins of a preset's fish for the shaders. patches: how far along, how far aside, how big,
    // and which ink; -1 for none. bodies: which ink each one's body is. rims: the ink that the
    // scales' edges and the back's light shine in, how much of it, and how much the fish glows.
    // sheens: the two inks that play over the body, how strongly, and how long its barbels are.
    // shapes: how big its scales are, how dark its shadow, how much fuller its rear is and how
    // bright the line down its back.
    const PATCHES = 8;
    const INKS = 9;
    // How many blocks a skin can have (marked, below).
    const BLOCKS = 16;
    const skinsOf = (preset) => (preset && preset.school
      ? preset.school.map((k) => ({ ...k.skin, long: !!k.fins }))
      : KOI.map((k, n) => KOI_PATTERNS[preset && preset.fish ? preset.fish[n] : k.kind]));
    function pondSkins(preset) {
      const skins = skinsOf(preset);
      // (One more than there's room for would lie on the next fish.)
      if (skins.some((p) => (p.patches || []).length > PATCHES)) throw new Error("a koi has too many patches");
      if (skins.length > MOST_KOI) throw new Error("too many koi");
      const patches = new Float32Array(MOST_KOI * PATCHES * 4).fill(-1);
      const bodies = new Int32Array(MOST_KOI);
      const rims = new Float32Array(MOST_KOI * 4);
      const sheens = new Float32Array(MOST_KOI * 4);
      const shapes = new Float32Array(MOST_KOI * 4);
      skins.forEach((skin, n) => {
        bodies[n] = skin.body;
        (skin.patches || []).forEach(([at, off, big, ink], i) => patches.set([at / 11, off, big, ink], (n * PATCHES + i) * 4));
        const { rim = [0, 0], sheen = [0, 0, 0], barbels = 1, glow = 0, scales = 1, shadow = 1, rear = 0, ridge = 1 } = skin;
        rims.set([rim[0], rim[1], glow], n * 4);
        sheens.set([sheen[0], sheen[1], sheen[2], barbels], n * 4);
        // (Above nothing with long fins, however lean: the body's end then goes over into them.)
        shapes.set([scales, shadow, Math.max(rear, skin.long ? 0.001 : 0), ridge], n * 4);
      });
      return { patches, bodies, rims, sheens, shapes, fine: skins.map((skin) => (skins.some((one) => one.fine) ? finely(skin.fine || {}) : null)), marks: skins.map((skin) => (skins.some((one) => one.fine) ? marked(skin.fine || {}) : null)) };
    }
    // `fine` in a skin: what a fish has that's painted closer than the others (FINE in the shader).
    //   light, shade   [ink, how much]: what its light goes towards, and its shade
    //   hair           [ink, how much]: a hairline round its outline, strongest on the lit side
    //   eyes           [ink, how much]: thin rings round the pupils
    //   split          how sharply the light ends along the back (0 to 1)
    //   speckle        how mottled its scales are; gap: how dark the lines between them (below 0: paler)
    //   soft           how soft its patches' edges are, in half widths; shimmer: how far each scale
    //                  goes over to one of the sheen's two inks
    //   crest          [ink, its rays' ink, how wide, from where, how far aside]: the back fin folded
    //                  flat along the back, from there to the tail; wide and aside in half widths
    //   back           [ink, how much, how wide, how far aside]: light along the back, from the head
    //                  to where the crest starts
    //   collar         how bright the line is where the scales start; barbel: the barbels' ink
    // And in numbers of their own (marked):
    //   nape           how much further forward the scales start, as a share of its length (0)
    //   calm           how much less the scales differ from each other and from their gaps (0 to 1)
    //   slim, keen     how much thinner its barbels and its scales' rims are (0 to 1); the rims only
    //                  where they're drawn large, or in a small window they'd be too faint to see
    //   blocks         { ink, hem: [ink, how much], at: [[along, aside, long, across, lean], ...] }: up to
    //                  BLOCKS oblong patches in one ink that run together where they touch; along as in
    //                  `patches`, the others in half widths (long and across from the middle to the edge),
    //                  the lean in radians; hem: another ink that they go over to at their edges and that
    //                  their scales' rims shine in. In the shade they only get darker
    function finely({ light = [0, 1], shade = [2, 0], hair = [0, 0], eyes = [0, 0], split = 0, speckle = 0, gap = 0, soft = 0, shimmer = 0, crest = [0, 0, 0, 0.5, 0], back = [0, 0, 0.3, 0], collar = 0, barbel = -1 }) {
      return new Float32Array([...light, ...shade, ...hair, ...eyes, split, speckle, gap, soft, crest[0], crest[1], crest[2], crest[3], ...back, shimmer, collar, barbel, crest[4] || 0]);
    }

    function marked({ nape = 0, calm = 0, slim = 0, keen = 0, blocks = { ink: 0, at: [] } }) {
      const { ink, hem = [0, 0], at } = blocks;
      if (at.length > BLOCKS) throw new Error("a koi has too many blocks");
      const out = new Float32Array((1 + BLOCKS) * 8);
      out.set([nape, at.length, ink, hem[0], hem[1], calm, slim, keen]);
      at.forEach(([along, aside, long, across, lean = 0], i) => out.set([along / 11, aside, long, across, Math.cos(lean), Math.sin(lean)], (i + 1) * 8));
      return out;
    }

    const WHITE = [1, 1, 1];
    const mixed = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
    const lightOf = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // The same colour, made darker where it's lighter than this.
    const under = (c, most) => c.map((v) => v * Math.min(1, most / Math.max(lightOf(c), 0.001)));
    // An ink as a preset says it: the number of one of its six colours, a fixed "#rrggbb", or
    // [one, another, how far from the one to the other].
    const inkOf = (say, colours) => (Array.isArray(say) ? mixed(inkOf(say[0], colours), inkOf(say[1], colours), say[2]) : rgbOf(typeof say === "number" ? colours[say] : say));

    // What the tile of a preset with a school of its own shows (looks.js draws it): up to three of
    // its fish, each with its body's colour, its fins', that of its patches (null: none) and whether
    // the fins are long; and one thing that floats. Colours as inkOf takes them.
    function tileOf(preset) {
      const say = (ink) => (ink === 2 ? [4, "#000000", 0.45] : ink < 2 ? ink : preset.inks[ink - 3]);
      // (`tile` of a fish: its body's colour and its fins', where its inks would be lost on something so small.)
      const fish = preset.school.slice(0, 3).map(({ skin, fins, tile }) => (tile ? { ...tile, mark: null, long: !!fins } : {
        body: say(skin.body),
        fin: say(fins && fins.root !== undefined ? fins.root : skin.body),
        mark: skin.patches && skin.patches.length ? say(skin.patches[0][3]) : null,
        long: !!fins,
      }));
      return JSON.parse(JSON.stringify({ fish, sign: preset.sign || null }));
    }

    // Every colour of the drawing, from the six. Made again only when one of them changes.
    let pondInksFor = "";
    let pondInksMade = null;
    function pondInks(colours, preset) {
      const key = `${preset ? preset.id : ""} ${colours.join()}`;
      if (key === pondInksFor) return pondInksMade;
      const [light0, bright, pad, water, depth, flower] = colours.map(rgbOf);
      const most = Math.max(...water, 0.001);
      const glow = mixed(water.map((v) => v / most), WHITE, 0.45);
      const more = (list, room) => Array.from({ length: room }, (_, i) => (list && i < list.length ? inkOf(list[i], colours) : [0, 0, 0])).flat();
      pondInksFor = key;
      pondInksMade = {
        // The water: lit, its own colour, the depth, and the light caught in the ripples.
        // (`lit` says how much lighter the lit water is than its own colour.)
        water: new Float32Array([mixed(water, glow, preset && preset.lit !== undefined ? preset.lit : 0.07), water, depth, glow].flat()),
        // The fish's: light, bright, nearly black (the eyes'), then the preset's own `inks`.
        koi: new Float32Array([...light0, ...bright, ...under(mixed(depth, [0, 0, 0], 0.45), 0.06), ...more(preset && preset.inks, INKS - 3)]),
        // The garden's own, for its groups.
        garden: new Float32Array(more(preset && preset.garden && preset.garden.inks, 6)),
        // Shadows: nearly black with a little of the depth in it, however pale that is, and how
        // strong: weaker on pale water, where black would be a hole.
        shade: new Float32Array([...under(depth.map((v) => v * 0.35), 0.035), 1 - 0.45 * held((lightOf(depth) - 0.2) / 0.5, 1, 0)]),
        // Pads: middle and edge, in three shades; then the rim. Petals: from dark to light.
        pads: new Float32Array([0, 1, 2].flatMap((n) => {
          const c = mixed(pad, depth, 0.1 + 0.11 * n);
          return [...mixed(c, light0, 0.12), ...mixed(c, depth, 0.16)];
        }).concat(mixed(pad, light0, 0.42))),
        petals: new Float32Array([mixed(flower, mixed(bright, [0.5, 0.08, 0.28], 0.5), 0.42), flower, mixed(flower, WHITE, 0.55), mixed(flower, WHITE, 0.85)].flat()),
      };
      return pondInksMade;
    }

    // What floats on a pond, where the preset has no `garden` of its own. Lily pads: x and y as a
    // share of the window, size, which way the notch points, and how deep under the surface it
    // lies (0 on it, 1 gone). Lotuses: x, y, size and turn. Sizes are in 700ths of the pond's height.
    const GARDEN = {
      pads: [[0.255, 0.13, 54, 0.6], [0.315, 0.235, 30, 2.6], [0.94, 0.2, 46, 2.4], [0.985, 0.37, 30, 3.6], [0.89, 0.87, 66, 4.1], [0.8, 0.955, 34, 0.3], [0.19, 0.93, 42, 5.3], [0.06, 0.5, 40, 1.5]],
      lotuses: [[0.3, 0.16, 30, 0.2], [0.915, 0.28, 26, 1.1], [0.845, 0.83, 34, 2.3], [0.235, 0.89, 22, 0.7]],
      petals: { count: 6 },
    };
    // Everything that floats, as sprites of eight numbers: x, y, radius and turn; which kind it
    // is, one of its own, how strong, and how soft its edge is. What lies under the fish comes
    // first: floats.under is how many. Returns how many in all.
    // The kinds after `wave`, but for the flake, are only in the shader of a preset that has `groups`
    // (GARDEN_KINDS).
    const KINDS = { shade: 0, pad: 1, lotus: 2, petal: 3, wave: 4, ginkgo: 5, maple: 6, blossom: 7, twig: 8, moon: 9, glow: 10, leaf: 11, loose: 12, flake: 13 };
    const FLOATS = 8;
    const MOST_FLOATS = 280;
    let floatAt = 0;
    function float(out, x, y, r, turn, kind, own, alpha, soft) {
      if (floatAt >= MOST_FLOATS) return;
      const n = floatAt * FLOATS;
      out[n] = x;
      out[n + 1] = y;
      out[n + 2] = r;
      out[n + 3] = turn;
      out[n + 4] = kind;
      out[n + 5] = own;
      out[n + 6] = alpha;
      out[n + 7] = soft;
      floatAt += 1;
    }
    // A group: things that belong together, round one place of the window (`at`, two shares of it).
    // Each is [kind, right of it, below it, size, turn, ink, strength, softness], the places and
    // sizes in 700ths of the pond's height, the ink one of the garden's inks. The whole group rocks by
    // `bob` and turns to and fro by `sway`; `drift` carries it over the window, that share of its
    // width and height a second; `cast` is how dark a shadow each thing throws.
    function floatGroup(out, group, i, t, w, h, z) {
      const { at, things, bob = 0, sway = 0, drift = [0, 0], cast = 0 } = group;
      const over = (v, by) => (by ? -0.08 + 1.16 * part((v + 0.08 + t * by) / 1.16) : v);
      const cx = w * over(at[0], drift[0]) + bob * z * Math.sin(t * 0.4 + i * 2.3);
      const cy = h * over(at[1], drift[1]) + bob * z * Math.cos(t * 0.33 + i * 1.7);
      const lean = sway * Math.sin(t * 0.27 + i * 1.9);
      const [c, s] = [Math.cos(lean) * z, Math.sin(lean) * z];
      const place = ([kind, x, y, size, turn, ink = 0, alpha = 1, soft = 0], n, shade) => {
        const px = cx + x * c - y * s;
        const py = cy + x * s + y * c;
        if (shade) float(out, px + 4 * z, py + 7 * z, size * z * 0.8, turn + lean, KINDS.shade, 0, cast * alpha, 6 * z);
        else float(out, px, py, size * z, turn + lean, KINDS[kind], ink + part(n * 0.37 + i * 0.21) * 0.9, alpha, soft * z);
      };
      if (cast) things.forEach((one, n) => { if (one[0] !== "twig") place(one, n, true); });
      things.forEach((one, n) => place(one, n, false));
    }
    function pondFloats(pond, w, h, out, preset, still = false) {
      const { t } = pond;
      const { pads = [], lotuses = [], petals = {}, groups = [] } = (preset && preset.garden) || GARDEN;
      const s0 = Math.max(w / 1.5, h);
      const z = s0 / 700;
      floatAt = 0;
      groups.forEach((g, i) => { if (g.under) floatGroup(out, g, i, t, w, h, z); });
      // The ripples of the fish: each a soft swell that widens from where the tail beat, on the
      // side it pushed to, and flattens as it goes.
      // (swim's `ripples`: how strong they are.)
      const { ripples = 1 } = pond.swim;
      // (While the scene stands still there are none: one that doesn't spread is only a line that
      // stays round a fish.)
      for (const f of still ? [] : pond.fish) {
        const size = 0.55 + 1.8 * f.long;
        for (let n = 0; n + RIPPLE <= f.wake.length; n += RIPPLE) {
          const age = (t - f.wake[n + 3]) / RIPPLE_LIFE;
          if (!(age > 0.02 && age < 1)) continue;
          const crest = (9 + 15 * age) * size * z;
          const alpha = f.wake[n + 4] * Math.min(1, age * 6) * (1 - age) ** 1.6 * ripples;
          const r = (4 + 84 * age) * size * z + 1.5 * crest;
          float(out, (w - 1.5 * s0) / 2 + f.wake[n] * s0, (h - s0) / 2 + f.wake[n + 1] * s0, r, f.wake[n + 2], KINDS.wave, crest, alpha, 0);
        }
      }
      // (Nor any food: nobody would ever eat it.)
      const food = !still && pond.food;
      if (food) for (const one of food.rings) foodRing(out, one, t, w, h, z);
      pondFloats.under = floatAt;
      if (food) for (const one of food.flakes) flakeOn(out, one, t, w, h, z);
      const { count = 0, size = 6.5, from = 0.2, to = 0.8 } = petals;
      for (let i = 0; i < count; i++) {
        const x = -0.05 + 1.1 * part(0.13 * i + 0.37 + t * 0.004 * (1 + (i % 3) * 0.3));
        const y = from + (to - from) * part(i * 0.618) + 0.03 * Math.sin(t * 0.2 + i);
        float(out, w * x, h * y, size * z, t * 0.1 + i * 1.3, KINDS.petal, i % 2, 0.92, 0);
      }
      for (let i = 0; i < pads.length; i++) {
        const [px, py, size, notch, deep = 0] = pads[i];
        const x = w * px + 3 * z * Math.sin(t * 0.4 + i * 2);
        const y = h * py + 3 * z * Math.cos(t * 0.33 + i);
        const turn = notch + 0.05 * Math.sin(t * 0.25 + i);
        float(out, x + 6 * z, y + 10 * z, size * z, turn, KINDS.shade, 1, 0.42 * (1 - deep), 7 * z);
        float(out, x, y, size * z, turn, KINDS.pad, i, 1 - deep, 0);
      }
      for (let i = 0; i < lotuses.length; i++) {
        const [px, py, size, start] = lotuses[i];
        const x = w * px + 3 * z * Math.sin(t * 0.4 + i * 2 + 1);
        const y = h * py + 3 * z * Math.cos(t * 0.33 + i + 1);
        const turn = start + 0.07 * Math.sin(t * 0.3 + i * 1.9);
        float(out, x + 4 * z, y + 7 * z, size * z * 0.9, turn, KINDS.shade, 0, 0.36, 7 * z);
        float(out, x, y, size * z, turn, KINDS.lotus, i, 1, 0);
      }
      groups.forEach((g, i) => { if (!g.under) floatGroup(out, g, i, t, w, h, z); });
      return floatAt;
    }

    // How far the noises have drifted: for the water, then for the light it throws on the fish.
    // The noise comes round again after 256 (see VALUES), so each is brought down to that here.
    // The shaders must add them as they are: times 1.5, 256 would be in the middle of it.
    const DRIFT = [0.035, 0.021, 0.09, 0.24];
    function pondFlow(t, out) {
      for (let i = 0; i < DRIFT.length; i++) out[i] = (t * DRIFT[i]) % 256;
    }

    return {
      at: pondAt, go: pondGo, feed: pondFeed, open: openWater, now: pondNow, tick: pondTick, inks: pondInks, flow: pondFlow, inkOf, tile: tileOf,
      pose: pondPose, veils: pondVeils, sheets: pondSheets, sheetsOf, skins: pondSkins, floats: pondFloats, mesh: koiMesh, outlineAt, schoolOf,
      CORNER, POSE, SPINE, PATCHES, BLOCKS, INKS, FLOATS, MOST_FLOATS, KINDS, KOI_PATTERNS, DRIFT, RIPPLE, RIPPLE_LIFE, VEILS, PATH, SHEETS, EDGE, HEADS, FISH: MOST_KOI,
    };
  })();

  // --- when to draw, and what it cost ----------------------------------------------------

  // Calls draw(time) at most FPS times a second, in step with the screen, from start() to
  // stop(). After stop() nothing waits. It goes by the clock and not by the time the browser
  // gives a frame: one asked for between two of the screen's can come at once, with the time
  // of the one before, and judged by that it'd be too early and every other one was for nothing.
  function pacer(draw) {
    let on = false;
    let timer = 0;
    let raf = 0;
    let due = 0;
    const ask = () => {
      timer = 0;
      raf = requestAnimationFrame(step);
    };
    const wait = () => {
      const ms = due - performance.now() - LEAD_MS;
      if (ms > 1) timer = setTimeout(ask, ms);
      else ask();
    };
    function step() {
      raf = 0;
      if (!on) return;
      const now = performance.now();
      if (now < due - LEAD_MS - 1) {
        wait();
        return;
      }
      // From when it was due, not from now, or each frame would be a little later than the
      // last; but time that was missed isn't made up for.
      due = now - due > FRAME_MS ? now + FRAME_MS : due + FRAME_MS;
      draw(now);
      if (on) wait();
    }
    return {
      start() {
        if (on) return;
        on = true;
        due = 0;
        ask();
      },
      stop() {
        on = false;
        if (timer) clearTimeout(timer);
        if (raf) cancelAnimationFrame(raf);
        timer = 0;
        raf = 0;
      },
      running: () => on,
    };
  }

  // What was drawn lately, and what it took.
  function meter() {
    let recent = [];
    let frames = 0;
    let since = performance.now();
    const over = (list) => ({
      avg: list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0,
      max: list.reduce((a, b) => Math.max(a, b), 0),
    });
    const prune = (now) => {
      while (recent.length && recent[0].at < now - RECENT_MS) recent.shift();
    };
    return {
      add(at, ms) {
        frames += 1;
        const entry = { at, ms, gpu: null };
        recent.push(entry);
        prune(at);
        return entry;
      },
      reset() {
        recent = [];
        frames = 0;
        since = performance.now();
      },
      read() {
        const now = performance.now();
        prune(now);
        const span = Math.max(250, Math.min(RECENT_MS, now - since));
        const draw = over(recent.map((e) => e.ms));
        const told = recent.filter((e) => e.gpu !== null).map((e) => e.gpu);
        const gpu = over(told);
        return {
          fps: (recent.length * 1000) / span,
          frames,
          drawMsAvg: draw.avg,
          drawMsMax: draw.max,
          gpuMsAvg: told.length ? gpu.avg : null,
          gpuMsMax: told.length ? gpu.max : null,
        };
      },
    };
  }

  // --- the shaders ---------------------------------------------------------------------

  const HEAD = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n";

  // One triangle over everything.
  const WHOLE = `${HEAD}
void main() {
  gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0);
}`;

  // -1 to 1, the same for a pixel in every frame, so nothing flickers. Clean adds less than
  // one step of the screen's 256 levels of it, only to hide the edges between them (uNoise).
  const NOISE = `
float noise(uvec2 p) {
  uint h = p.x * 374761393u + p.y * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  h *= 2246822519u;
  h ^= h >> 13;
  return float(h & 0xffffu) / 65535.0 + float(h >> 16) / 65535.0 - 1.0;
}`;

  // A glowing band across the upper middle that slowly rolls: it falls off softly above,
  // where it goes through the palette, and quickly below, where it fades to the background.
  const HORIZON_SHADER = `${HEAD}
uniform vec2 uSize;
uniform float uTime;
uniform vec3 uRamp[5];
uniform float uNoise;
out vec4 ink;
${NOISE}

void main() {
  float u = gl_FragCoord.x / uSize.x;
  float v = 1.0 - gl_FragCoord.y / uSize.y;
  float t = uTime;
  float crest = 0.37 + 0.045 * sin(u * 3.1 + t * 0.21) + 0.028 * sin(u * 7.3 - t * 0.13 + 1.7);
  float strength = 0.8 + 0.2 * sin(u * 2.2 - t * 0.17 + 0.6 + 1.3 * sin(u * 4.7 + t * 0.09));
  float reach = 0.3 * (0.9 + 0.25 * sin(u * 5.1 + t * 0.11 + 2.0));
  float d = v - crest;
  float value = strength;
  float fade = 1.0;
  if (d < 0.0) {
    float z = d / reach;
    value *= 0.72 * exp(-z * z) + 0.28 * exp(1.6 * z);
  } else {
    float z = d / 0.13;
    fade = 0.75 * exp(-1.4 * z * z) + 0.25 * exp(-2.2 * z);
  }
  float q = clamp(value * 4.0, 0.0, 3.999);
  int i = int(q);
  vec3 c = mix(uRamp[i], uRamp[i + 1], q - float(i));
  c = mix(uRamp[0], c, fade);
  ink = vec4(c + noise(uvec2(gl_FragCoord.xy)) * uNoise, 1.0);
}`;

  // How far each of Current's waves has turned at time t: its three across, then the one all
  // three down share. Worked out here, where numbers are long, and kept within one turn: in
  // the shader's short ones the swirls would come to move in small jerks after days.
  const currentTurns = (t) => [0.143, 0.176, 0.209, 0.09].map((speed) => (t * speed) % (2 * Math.PI));

  // Slow liquid swirls: a place is pushed about three times by waves, each push smaller and
  // finer than the last, and where it ends up is read off one broad wave. That goes through
  // the palette up to its second colour, and streaks of light on it reach the first.
  const CURRENT_SHADER = `${HEAD}
uniform vec2 uSize;
uniform vec4 uTurns;
uniform vec3 uRamp[5];
uniform float uNoise;
out vec4 ink;
${NOISE}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize.y * 1.5 + vec2(3.1, 1.7);
  p.x += 0.62 * sin(1.8 * p.y + uTurns.x + 1.7);
  p.y += 0.62 * cos(1.8 * p.x - uTurns.w + 2.3);
  p.x += 0.31 * sin(3.6 * p.y + uTurns.y + 3.4);
  p.y += 0.31 * cos(3.6 * p.x - uTurns.w + 4.6);
  p.x += 0.207 * sin(5.4 * p.y + uTurns.z + 5.1);
  p.y += 0.207 * cos(5.4 * p.x - uTurns.w + 6.9);
  float w = 0.5 + 0.5 * sin(p.x * 1.3 + p.y * 1.1);
  w = w * w * (3.0 - 2.0 * w);
  float streak = max(0.0, sin(p.x * 2.1 - p.y * 1.6 + 1.0) - 0.86);
  float q = clamp((0.78 * w + 1.57 * streak * w) * 4.0, 0.0, 3.999);
  int i = int(q);
  vec3 c = mix(uRamp[i], uRamp[i + 1], q - float(i));
  ink = vec4(c + noise(uvec2(gl_FragCoord.xy)) * uNoise, 1.0);
}`;

  // Haze's four clouds at time t in a window this many times as wide as it's high: x, y,
  // radius (all in window heights) and strength. In the order they're laid over each other:
  // the palette's fourth colour, then its third, second and first.
  const hazeDiscs = (wide, t) => [
    wide * (0.12 + 0.08 * Math.sin(t * 0.05 + 3)), 0.9, 0.45, 0.9,
    wide * (0.34 + 0.1 * Math.sin(t * 0.07)), 0.46 + 0.1 * Math.cos(t * 0.05), 0.5, 0.85,
    wide * (0.88 + 0.07 * Math.sin(t * 0.06 + 1)), 0.32 + 0.14 * Math.sin(t * 0.045 + 2), 0.36, 0.9,
    wide * (0.62 + 0.2 * Math.sin(t * 0.04 + 4)), 1.02 + 0.06 * Math.cos(t * 0.05), 0.4, 0.45,
  ];

  // Soft clouds of colour that drift over the background: each fades out from its middle,
  // and lies over the ones before it.
  const HAZE_SHADER = `${HEAD}
uniform vec2 uSize;
uniform vec4 uDiscs[4];
uniform vec3 uRamp[5];
uniform float uNoise;
out vec4 ink;
${NOISE}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize.y;
  vec3 c = uRamp[0];
  for (int i = 0; i < 4; i++) {
    vec4 disc = uDiscs[i];
    vec2 d = (p - disc.xy) / disc.z;
    c = mix(c, uRamp[i + 1], exp(-dot(d, d)) * disc.w);
  }
  ink = vec4(c + noise(uvec2(gl_FragCoord.xy)) * uNoise, 1.0);
}`;

  // How every generated scene begins. place() is where a pixel is, measured in heights of
  // the canvas from its top left, so shapes keep their proportions at any width. finish()
  // is a colour with the noise in it.
  const FIELD_HEAD = `${HEAD}
uniform vec2 uSize;
uniform float uTime;
uniform float uNoise;
out vec4 ink;
${NOISE}

vec2 place() {
  return vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize.y;
}

vec4 finish(vec3 c) {
  return vec4(c + noise(uvec2(gl_FragCoord.xy)) * uNoise, 1.0);
}
`;

  // The stars, in the same places at every time and twinkling: a rare few of the canvas's
  // cells. In Clean a cell is about 3 of the page's pixels and its star a soft dot in the
  // middle of it; in Dither, where uNoise is 0, a star is one drawn pixel. Goes after
  // FIELD_HEAD.
  const STARS = `
uniform float uStarCell;

float stars() {
  bool soft = uNoise > 0.0;
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / (soft ? uStarCell : 1.0);
  uvec2 cell = uvec2(p);
  uint h = cell.x * 374761393u + cell.y * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  float pick = float(h) / 4294967296.0;
  if (pick <= (soft ? 0.9963 : 0.9935)) return 0.0;
  float light = 0.3 + 0.7 * (0.5 + 0.5 * sin(uTime * (0.8 + mod(pick * 400.0, 2.5)) + pick * 900.0));
  if (!soft) return light;
  vec2 off = fract(p) - 0.5;
  float dot2 = max(0.0, 1.0 - 4.0 * dot(off, off));
  return light * dot2 * dot2 * 1.3;
}
`;
  const starCells = (gl, at, size) => gl.uniform1f(at.uStarCell, Math.max(2, Math.round(3 * size.k)));

  // Bands of colour lying across the window, from red at the top through orange and white to
  // blue and then the dark, on a wave that rolls slowly.
  const FLARE_SHADER = `${FIELD_HEAD}
const float AT[7] = float[7](-0.34, -0.17, -0.05, 0.09, 0.27, 0.5, 0.72);
const vec3 INK[7] = vec3[7](
  vec3(0.008, 0.008, 0.06), vec3(0.12, 0.29, 1.0), vec3(1.0, 0.94, 0.86), vec3(1.0, 0.56, 0.17),
  vec3(0.91, 0.22, 0.17), vec3(0.22, 0.05, 0.06), vec3(0.008, 0.008, 0.06));

void main() {
  vec2 p = place();
  float t = uTime;
  float across = gl_FragCoord.x / uSize.x;
  float d = 0.5 + 0.2 * sin(across * 4.4 + t * 0.12) - p.y + 0.3 * (across - 0.5);
  d += 0.07 * sin(p.x * 1.7 + t * 0.25) + 0.045 * sin(p.x * 3.1 - p.y * 2.0 + t * 0.17) + 0.035 * sin(p.y * 4.0 + t * 0.21);
  vec3 c = INK[0];
  for (int i = 0; i < 6; i++) c = mix(c, INK[i + 1], clamp((d - AT[i]) / (AT[i + 1] - AT[i]), 0.0, 1.0));
  ink = finish(c);
}`;

  // Four soft dark shapes that drift over red and run into each other where they meet.
  const EMBER_SHADER = `${FIELD_HEAD}
uniform vec3 uShape[4];

void main() {
  vec2 p = place();
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 off = p - uShape[i].xy;
    sum += uShape[i].z * uShape[i].z / (dot(off, off) + 0.015);
  }
  float glow = (1.0 - smoothstep(0.9, 2.1, sum)) * (0.82 + 0.18 * sin(p.x * 2.3 + p.y * 3.1 + uTime * 0.15));
  ink = finish(vec3(0.03, 0.008, 0.008) + vec3(0.95, 0.2, 0.15) * glow);
}`;

  // Where Ember's shapes are at time t in a canvas this many times as wide as it's high:
  // x, y and radius for each, in heights of the canvas.
  const emberShapes = (t, wide) => [0, 1, 2, 3].flatMap((i) => [
    wide * (0.5 + 0.48 * Math.sin(t * (0.11 + i * 0.03) + i * 2.1)),
    0.5 + 0.5 * Math.cos(t * (0.09 + i * 0.025) + i * 1.3),
    0.34 + 0.08 * Math.sin(t * 0.07 + i),
  ]);

  // Rings of light travelling out from beyond the bottom left corner, each through the
  // colours from violet inside to red outside; every other one is fainter, and all of them
  // fade with the distance.
  const REFRACTION_SHADER = `${FIELD_HEAD}${STARS}
const vec3 INK[7] = vec3[7](
  vec3(0.35, 0.2, 0.9), vec3(0.15, 0.45, 1.0), vec3(0.3, 0.95, 0.9), vec3(1.0, 1.0, 0.85),
  vec3(1.0, 0.8, 0.25), vec3(1.0, 0.45, 0.15), vec3(0.9, 0.15, 0.2));

void main() {
  vec2 p = place();
  float t = uTime;
  float far = distance(p, vec2(-0.15 * uSize.x / uSize.y, 1.2));
  far += 0.03 * sin(p.x * 4.0 + t * 0.3) + 0.022 * sin(p.y * 5.0 - t * 0.23);
  float turns = far * 2.1 - t * 0.04;
  float ring = floor(turns);
  float at = turns - ring;
  // It is dark where one ring ends and the next begins, so the step from red to violet and
  // the one in strength don't show.
  float e = sin(3.14159 * at);
  e *= e;
  e *= e;
  float strength = 1.9 * e * exp(-0.75 * far) * ((int(ring) & 1) == 1 ? 0.45 : 1.0);
  float q = at * 6.0;
  int i = min(5, int(q));
  vec3 c = vec3(0.008, 0.008, 0.075) + strength * mix(INK[i], INK[i + 1], q - float(i));
  ink = finish(c + stars());
}`;

  // The edge of a planet across the lower half, with the sun going slowly to and fro along
  // it: blue air over the edge, warm light round the sun, and a rim of blue on the ground.
  const DAYBREAK_SHADER = `${FIELD_HEAD}${STARS}
const float GLOBE = 1.5;

void main() {
  vec2 p = place();
  float wide = uSize.x / uSize.y;
  vec2 middle = vec2(0.5 * wide, 2.05);
  // How far above the edge this is; the sun is always on it.
  float d = distance(p, middle) - GLOBE;
  float along = 0.3 * wide * sin(uTime * 0.05);
  vec2 sun = middle + vec2(along, -sqrt(max(0.0, GLOBE * GLOBE - along * along)));
  float s = distance(p, sun);
  float halo = exp(-2.6 * s);
  float air = exp(-8.0 * max(0.0, d)) * (0.3 + 1.6 * halo);
  vec3 sky = vec3(0.008, 0.008, 0.06) + air * vec3(0.3, 0.42, 0.95)
    + halo * halo * vec3(0.95, 0.5, 0.25) + exp(-38.0 * s) * vec3(1.0, 0.95, 0.85);
  float rim = exp(16.0 * min(0.0, d)) * (0.25 + 2.0 * halo);
  vec3 ground = vec3(0.004, 0.004, 0.008) + rim * vec3(0.16, 0.24, 0.7);
  // The edge itself: how much of this pixel the ground covers, so it's as sharp as the
  // canvas can show at any size. Both sides are cut to what a screen can show first, or
  // next to the sun the mix would still be white and the edge jagged.
  vec3 c = mix(min(sky, 1.0), min(ground, 1.0), clamp(0.5 - d * uSize.y, 0.0, 1.0));
  // No stars on the ground, nor in the brightest air just over it.
  ink = finish(c + stars() * smoothstep(0.027, 0.033, d));
}`;

  // Large soft clouds, blue to coral, that fold slowly into each other over near black, with
  // stars over all of it: three sines, each bent by the one before.
  const DRIFT_SHADER = `${FIELD_HEAD}${STARS}
void main() {
  vec2 p = place() * 1.4;
  float t = uTime;
  float a = sin(p.x * 1.3 + t * 0.06 + 1.7 * sin(p.y * 1.1 - t * 0.04));
  float b = sin(p.y * 1.7 - t * 0.05 + 1.5 * sin(p.x * 0.9 + t * 0.03 + a));
  float warm = 0.5 + 0.5 * sin(p.x * 2.1 + p.y * 1.3 + b * 2.0 + t * 0.02);
  float cloud = 0.9 * smoothstep(0.42, 0.95, 0.5 + 0.25 * (a + b));
  vec3 c = vec3(0.008, 0.008, 0.05);
  c += cloud * vec3(0.35 + 0.65 * warm, 0.2 + 0.25 * warm + 0.15 * cloud, 0.8 - 0.45 * warm);
  ink = finish(c + stars());
}`;

  // Arms of blue and amber light turning slowly round a dark eye, right of the middle. The
  // angle and the logarithm of the distance make the spiral. The angle jumps by a full turn on
  // the eye's left, so it's only ever used in whole multiples inside a sine: no seam.
  const MAELSTROM_SHADER = `${FIELD_HEAD}${STARS}
void main() {
  float t = uTime;
  vec2 d = place() - vec2(0.66 * uSize.x / uSize.y, 0.44);
  d.y *= 1.12;
  float r = length(d) + 0.0001;
  float eye = smoothstep(0.15, 0.33, r);
  vec3 c = vec3(0.008, 0.008, 0.04);
  // In the eye there's nothing, and at its very middle no angle either.
  if (eye > 0.0) {
    float turn = atan(d.y, d.x) + 2.4 * log(r + 0.06) - t * 0.06;
    float wide = sin(turn * 3.0 + 2.2 * sin(r * 7.0 - t * 0.15));
    float fine = sin(turn * 7.0 - r * 9.0 + 1.7 * sin(turn * 2.0 + t * 0.1));
    float n = 0.5 + 0.27 * wide + 0.15 * fine + 0.08 * sin(turn * 13.0 + r * 17.0 + t * 0.21);
    float ring = r - 0.34;
    float light = eye * (0.22 + exp(-7.0 * ring * ring) + 0.35 * exp(-1.2 * r)) * (0.3 + 0.9 * n);
    float warm = 0.5 + 0.5 * sin(turn + r * 2.2 + 1.2);
    c += light * vec3(0.12 + 0.78 * warm, 0.36 + 0.1 * warm, 0.85 - 0.68 * warm);
    c += 0.55 * eye * smoothstep(0.62, 0.95, n) * vec3(1.0, 0.92, 0.78);
    c += stars() * eye * (0.4 + n);
  }
  ink = finish(c);
}`;

  // A dark planet lit from the upper right, its rings, thin lines of cloud and one bright
  // star. It's all one brightness, coloured violet at the end.
  const HALO_SHADER = `${FIELD_HEAD}${STARS}
const float RADIUS = 0.17;
const float TILT_C = cos(0.3), TILT_S = sin(0.3);
// How far the rings are pressed flat, and where they begin and how wide they are.
const float FLAT = 0.3;
const float INNER = RADIUS * 1.35, WIDE = RADIUS * 3.2;

float thin(float x) {
  float y = 1.0 / (1.0 + x * x);
  return y * y;
}

// A wave's strength once it's averaged over a pixel that this much of its turn fits in.
float seen(float turn) {
  return turn < 0.01 ? 1.0 : max(0.0, sin(turn * 0.5) / (turn * 0.5));
}

void main() {
  float t = uTime;
  float high = uSize.y;
  vec2 p = place();
  vec2 d = p - vec2(0.56 * uSize.x / high, 0.47);
  float away = length(d);
  // The same place seen from above the rings: q, and how far out on them it is.
  vec2 q = vec2(d.x * TILT_C - d.y * TILT_S, (d.x * TILT_S + d.y * TILT_C) / FLAT);
  float reach = length(q) + 0.0001;
  // How much reach changes from one pixel to the next.
  float grain = length(vec2(q.x, q.y / FLAT)) / reach / high;

  float value = 0.0;
  if (reach > RADIUS * 3.4) {
    vec2 c = p * 1.3;
    float a = sin(c.x * 2.1 + t * 0.04 + 1.6 * sin(c.y * 2.7 - t * 0.03));
    float n = a + sin(c.y * 3.3 - t * 0.035 + 1.4 * sin(c.x * 3.9 + a))
      + 0.32 * sin(c.x * 9.0 + c.y * 7.0 + a * 3.0 + t * 0.05) + 0.18 * sin(c.x * 17.0 - c.y * 13.0 + t * 0.07);
    value = (thin((n - 0.9) * 7.0) * 0.5 + thin((n + 0.6) * 11.0) * 0.34 + thin((n - 0.15) * 16.0) * 0.2)
      * smoothstep(RADIUS * 3.4, RADIUS * 6.5, reach);
  }

  vec2 e = d + vec2(0.04, 0.36);
  vec2 arm = abs(e);
  value += (exp(-dot(e, e) * 900.0) * 1.6 + (exp(-arm.x * 260.0 - arm.y * 22.0) + exp(-arm.y * 260.0 - arm.x * 22.0)) * 0.7)
    * (0.8 + 0.2 * sin(t * 1.7));

  float sky = 1.0;
  float k = (reach - INNER) / WIDE;
  if (k > 0.0 && k < 1.0) {
    float gap = 0.5 + 0.5 * sin(k * 21.0 + 1.3) * sin(k * 6.5 + 0.4);
    float along = q.x * 0.95 - q.y * 0.3;
    // The planet's shadow lies across the side away from the light.
    float lit = along < 0.0 ? smoothstep(RADIUS * 0.8, RADIUS * 1.05, abs(q.x * 0.3 + q.y * 0.95)) : 1.0;
    float ring = (0.25 + 0.75 * gap) * smoothstep(0.0, 0.06, k) * (1.0 - smoothstep(0.8, 1.0, k))
      * (0.6 + 0.4 * along / reach) * (0.08 + 0.92 * lit) * 1.3;
    // The lines are (0.5 + 0.5 sin) squared, written out as its two waves so that in Clean each can
    // be averaged over the pixel: they're only a few pixels apart where the rings are flat.
    // On a low canvas there are fewer of them.
    float lines = min(180.0, high * 0.55);
    float turn = reach * lines - t * 0.5 + 2.5 * sin(reach * 31.0);
    float pace = uNoise > 0.0 ? abs(lines + 77.5 * cos(reach * 31.0)) * grain : 0.0;
    ring *= 0.375 + 0.5 * seen(pace) * sin(turn) - 0.125 * seen(pace * 2.0) * cos(turn * 2.0);
    value = max(value, ring);
    sky = 0.3;
  }

  // The planet hides all of that, except the near half of the rings, which hides it. Both
  // edges are as wide as a pixel.
  float disc = clamp(0.5 + (RADIUS - away) * high, 0.0, 1.0);
  if (q.y > 0.0) disc *= clamp(0.5 - (reach - INNER * 1.005) / grain, 0.0, 1.0);
  // (Held down outside it: far out on a wide canvas it would overflow, and leave black.)
  float rim = smoothstep(0.1, 0.9, (d.x * 0.88 - d.y * 0.367) / (away + 0.0001)) * exp(min(0.1, away - RADIUS) * 70.0) * 1.2;
  value = mix(value, rim, disc);

  vec3 c = vec3(0.012, 0.004, 0.03) + value * (vec3(0.62, 0.36, 1.0) + value * vec3(0.3, 0.42, 0.0));
  ink = finish(c + stars() * sky * (1.0 - disc));
}`;

  // Orange clouds and a blue light behind a dark ridge, and all of it again upside down in
  // the water below, where slow waves push each row to the side.
  const MIRROR_SHADER = `${FIELD_HEAD}${STARS}
const float SHORE = 0.6;

// How high the ridge is above the shore at u, in a canvas this many times as wide as it's
// high, and how steep.
vec2 ridge(float u, float wide) {
  float x = u / wide - 0.5;
  float side = x > 0.0 ? 1.25 : -0.8;
  float rough = 0.13 + 0.05 * sin(u * 7.0 + 1.0) + 0.03 * sin(u * 17.0 + 2.2) + 0.015 * sin(u * 41.0);
  float bend = 0.35 * cos(u * 7.0 + 1.0) + 0.51 * cos(u * 17.0 + 2.2) + 0.615 * cos(u * 41.0);
  return vec2(0.012 + x * side * rough, side * (rough / wide + x * bend));
}

void main() {
  float t = uTime;
  float wide = uSize.x / uSize.y;
  vec2 p = place();
  float deep = p.y - SHORE;
  float up = abs(deep);
  bool water = deep > 0.0;

  // Where in the picture above the water this pixel shows, and how that changes with p.
  float u = p.x;
  vec2 change = vec2(1.0, 0.0);
  if (water) {
    float push = 0.012 + deep * 0.09;
    float wave = p.y * 64.0 - t * 1.4 + 2.0 * sin(p.x * 3.0 + t * 0.3);
    u += push * sin(wave);
    change = vec2(1.0 + push * cos(wave) * 6.0 * cos(p.x * 3.0 + t * 0.3), 0.09 * sin(wave) + push * 64.0 * cos(wave));
  }

  float x = u - wide * 0.5;
  float a = sin(x * 3.1 + up * 2.3 + t * 0.05 + 1.8 * sin(up * 4.1 - t * 0.04));
  float b = sin(up * 5.3 - x * 2.2 - t * 0.06 + 1.5 * sin(x * 4.7 + a + t * 0.03));
  float n = 0.5 + 0.22 * (a + b) + 0.1 * sin(x * 11.0 + up * 9.0 + a * 2.5 - t * 0.05) + 0.06 * sin(x * 23.0 - up * 19.0 + b * 2.0 + t * 0.07);
  float right = x - up * 0.6;
  float left = x + up * 0.9 + 0.28;
  float plume = (exp(-right * right * 3.2) + 0.55 * exp(-left * left * 7.0)) * smoothstep(0.0, 0.1, up) * exp(-up * 1.1);
  float cloud = smoothstep(0.48, 0.7, n) * plume;
  float rim = exp(-abs(n - 0.56) * 16.0) * plume;
  float core = 0.9 * exp(-(x * x * 12.0 + (up - 0.05) * (up - 0.05) * 34.0));
  vec3 c = vec3(0.008, 0.008, 0.05) + cloud * vec3(0.5, 0.22, 0.08) + rim * vec3(1.1, 0.72, 0.42)
    + core * vec3(0.3, 0.62, 1.3) + core * core * vec3(0.6, 0.5, 0.0);
  float sky = 1.0 - min(1.0, cloud * 1.5);

  // The ridge's edge is as wide as a pixel measured across it, however steep it is there.
  vec2 land = ridge(u, wide);
  vec2 slope = land.y * change - vec2(0.0, water ? 1.0 : -1.0);
  float dark = clamp(0.5 + (land.x - up) * uSize.y / max(0.05, length(slope)), 0.0, 1.0);
  c = mix(c, vec3(0.004, 0.004, 0.012), dark);
  sky *= 1.0 - dark;

  if (water) {
    c *= vec3(0.62, 0.62, 0.66);
    sky *= 0.5;
  }
  ink = finish(c + stars() * sky);
}`;

  // The plain ground for the overlay's colours: a soft light at the top, right of the middle.
  const OVERLAY_SHADER = `${HEAD}
uniform vec2 uSize;
uniform vec3 uRamp[2];
uniform float uNoise;
out vec4 ink;
${NOISE}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize;
  float far = length((p - vec2(0.72, 0.0)) / vec2(1.2, 0.9));
  vec3 c = mix(uRamp[0], uRamp[1], ${OVERLAY_LIGHT.toFixed(2)} * max(0.0, 1.0 - far / 0.62));
  ink = vec4(c + noise(uvec2(gl_FragCoord.xy)) * uNoise, 1.0);
}`;

  // The scenes that are one shader, by pattern, and what more each is given besides its size,
  // time, palette and noise. still: it looks the same at any time.
  const FIELDS = {
    horizon: { shader: HORIZON_SHADER },
    current: { shader: CURRENT_SHADER, more: (gl, at, size, t) => gl.uniform4fv(at.uTurns, currentTurns(t)) },
    haze: { shader: HAZE_SHADER, more: (gl, at, size, t) => gl.uniform4fv(at.uDiscs, hazeDiscs(size.w / size.h, t)) },
    flare: { shader: FLARE_SHADER },
    ember: { shader: EMBER_SHADER, more: (gl, at, size, t) => gl.uniform3fv(at.uShape, emberShapes(t, size.w / size.h)) },
    prism: { shader: REFRACTION_SHADER, more: starCells },
    dawn: { shader: DAYBREAK_SHADER, more: starCells },
    drift: { shader: DRIFT_SHADER, more: starCells },
    maelstrom: { shader: MAELSTROM_SHADER, more: starCells },
    halo: { shader: HALO_SHADER, more: starCells },
    mirror: { shader: MIRROR_SHADER, more: starCells },
    overlay: { shader: OVERLAY_SHADER, still: true },
  };

  // The picture at the size it's shown in (once for each size): a cubic filter, widened
  // where the picture is made smaller, so neither way leaves blocks or shimmer. (A box with a
  // width below 0 goes from its right edge to the left: the picture turned round.)
  const FIT_SHADER = `${HEAD}
uniform sampler2D uPicture;
uniform vec2 uSize;
uniform vec4 uBox;
out vec4 ink;

float cubic(float x) {
  x = abs(x);
  if (x < 1.0) return (1.5 * x - 2.5) * x * x + 1.0;
  if (x < 2.0) return ((-0.5 * x + 2.5) * x - 4.0) * x + 2.0;
  return 0.0;
}

void main() {
  vec2 full = vec2(textureSize(uPicture, 0));
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 s = (p - uBox.xy) / uBox.zw * full;
  float wide = max(1.0, full.x / abs(uBox.z));
  ivec2 from = ivec2(ceil(s - 2.0 * wide - 0.5));
  ivec2 to = ivec2(floor(s + 2.0 * wide - 0.5));
  ivec2 last = ivec2(full) - 1;
  vec3 sum = vec3(0.0);
  float all = 0.0;
  for (int y = from.y; y <= to.y; y++) {
    float wy = cubic((float(y) + 0.5 - s.y) / wide);
    for (int x = from.x; x <= to.x; x++) {
      float w = wy * cubic((float(x) + 0.5 - s.x) / wide);
      sum += texelFetch(uPicture, clamp(ivec2(x, y), ivec2(0), last), 0).rgb * w;
      all += w;
    }
  }
  ink = vec4(clamp(sum / all, 0.0, 1.0), 1.0);
}`;

  // A clip's frame in the same place, 30 times a second, so it's to cost little: as many looks each
  // way as there are of its pixels to one that's drawn, each between four of them.
  const FILM_SHADER = `${HEAD}
uniform sampler2D uPicture;
uniform vec2 uSize;
uniform vec4 uBox;
out vec4 ink;

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) - 0.5;
  int n = int(ceil(max(1.0, float(textureSize(uPicture, 0).x) / abs(uBox.z)) - 0.01));
  vec3 sum = vec3(0.0);
  for (int y = 0; y < n; y++) {
    for (int x = 0; x < n; x++) sum += texture(uPicture, (p + (vec2(x, y) + 0.5) / float(n) - uBox.xy) / uBox.zw).rgb;
  }
  ink = vec4(sum / float(n * n), 1.0);
}`;

  // The fitted picture with its rows moved, where it has water or sways, and the light that
  // moves over all of it: the sheen, a band that brightens what's bright (as "color-dodge"
  // does), and the glow.
  const PICTURE_SHADER = `${HEAD}
uniform sampler2D uFitted;
uniform vec2 uSize;
// The picture's top and its height.
uniform vec2 uTall;
uniform vec4 uSheen;
uniform vec4 uGlow;
uniform vec3 uGlowInk;
// Where it starts, over how much it grows, how far it goes, and the wave a pixel.
uniform vec4 uRipple;
uniform vec2 uRipplePhase;
uniform vec3 uSway;
// The shadows: how far they move, where they end on the right, over how much they grow, and
// the picture's left.
uniform vec4 uShade;
uniform vec2 uShadePhase;
out vec4 ink;

// How far to the right the row this far below the picture's top is moved.
float moved(float y) {
  float off = 0.0;
  if (uRipple.z > 0.0 && y > uRipple.x) {
    float a = y * uRipple.w;
    off = uRipple.z * min(1.0, (y - uRipple.x) / uRipple.y) * sin(a - uRipplePhase.x + 2.0 * sin(a * 0.23 + uRipplePhase.y));
  }
  if (uSway.x > 0.0) {
    float up = clamp(1.0 - y / uTall.y, 0.0, 1.0);
    off += uSway.x * pow(up, 1.4) * (uSway.y + 0.35 * sin(uSway.z + 3.0 * up));
  }
  return off;
}

// The fitted picture between its pixels along a row: a cubic filter, as sharp half way
// between two as it can be, so what moves by less than a pixel doesn't blur and clear.
vec3 along(float x, int y) {
  float at = floor(x - 0.5);
  float f = x - 0.5 - at;
  vec4 w = vec4(
    ((-0.5 * f + 1.0) * f - 0.5) * f,
    (1.5 * f - 2.5) * f * f + 1.0,
    ((-1.5 * f + 2.0) * f + 0.5) * f,
    (0.5 * f - 0.5) * f * f);
  int last = int(uSize.x) - 1;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) sum += w[i] * texelFetch(uFitted, ivec2(clamp(int(at) + i - 1, 0, last), y), 0).rgb;
  return clamp(sum, 0.0, 1.0);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  float off = moved(p.y - uTall.x);
  if (uShade.x > 0.0 && p.x < uShade.y) {
    vec2 at = (p - vec2(uShade.w, uTall.x)) / uTall.y;
    off += uShade.x * smoothstep(0.0, uShade.z, uShade.y - p.x) * (0.65 * sin(uShadePhase.x + at.y * 1.6 - at.x * 1.4) + 0.35 * sin(uShadePhase.y + at.y * 5.0 + at.x * 4.0));
  }
  vec3 c = off == 0.0 ? texelFetch(uFitted, ivec2(gl_FragCoord.xy), 0).rgb : along(p.x - off, int(gl_FragCoord.y));
  float s = uSheen.w * max(0.0, 1.0 - abs(dot(p, uSheen.xy) + uSheen.z) / 0.22);
  c = min(vec3(1.0), c / (1.0 - s));
  float near = max(0.0, 1.0 - distance(p, uGlow.xy) / uGlow.z);
  // It fades so slowly that its 256 levels would show as rings: up to half a level more or
  // less, the same for a pixel in every frame, hides them.
  if (near > 0.0) c += uGlowInk * uGlow.w * near + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  ink = vec4(c, 1.0);
}`;

  const SPRITE_VERTEX = `${HEAD}
layout(location = 0) in vec4 aPlace;
layout(location = 1) in vec4 aInk;
uniform vec2 uSize;
out vec2 vAt;
flat out float vRadius;
flat out vec4 vInk;

void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  // A pixel more all round, for its soft edge.
  vAt = corner * (aPlace.z + 1.0);
  vRadius = aPlace.z;
  vInk = aInk;
  float c = cos(aPlace.w), s = sin(aPlace.w);
  vec2 p = aPlace.xy + vec2(vAt.x * c - vAt.y * s, vAt.x * s + vAt.y * c);
  gl_Position = vec4(p.x / uSize.x * 2.0 - 1.0, 1.0 - p.y / uSize.y * 2.0, 0.0, 1.0);
}`;

  // A mote is a soft-edged disc; a glint a small round glow with two hairlines across it.
  const SPRITE_SHADER = `${HEAD}
in vec2 vAt;
flat in float vRadius;
flat in vec4 vInk;
out vec4 ink;

// How much of a hairline there is this far off its middle: soft at the sides, as wide as
// the glint is big, and where that's under a pixel, fainter in its place.
float hair(float off) {
  float w = vRadius / 32.0;
  float inner = 0.5 * w;
  float outer = max(1.5 * w, inner + 1.0);
  return min(1.0, 2.0 * w / (inner + outer)) * clamp((outer - abs(off)) / (outer - inner), 0.0, 1.0);
}

void main() {
  float a;
  if (vInk.w < 0.5) {
    a = clamp(vRadius + 0.5 - length(vAt), 0.0, 1.0);
  } else {
    float d = length(vAt) / (vRadius * 0.40625);
    a = d < 0.3 ? 1.0 - d / 0.6 : max(0.0, (1.0 - d) / 1.4);
    vec2 along = 0.7 * max(vec2(0.0), 1.0 - abs(vAt) / (vRadius * 0.8));
    a += (1.0 - a) * along.x * hair(vAt.y);
    a += (1.0 - a) * along.y * hair(vAt.x);
  }
  ink = vec4(vInk.rgb * a, 1.0);
}`;

  // A smooth noise between 0 and 1 over a grid of whole numbers. It comes round again after 256,
  // so what moves it can be brought down to that in script, where numbers are long.
  const VALUES = `
float pick(ivec2 p) {
  uint h = uint(p.x & 255) * 374761393u + uint(p.y & 255) * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return float((h ^ (h >> 16)) & 0xffffu) / 65535.0;
}
float smoothed(vec2 p) {
  vec2 c = floor(p), f = p - c;
  ivec2 i = ivec2(c);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(pick(i), pick(i + ivec2(1, 0)), f.x), mix(pick(i + ivec2(0, 1)), pick(i + 1), f.x), f.y);
}`;

  // The pond's water: dark, a little lighter in the middle, with soft light drifting over it. No
  // lines: the only ones on the water are the ripples that the fish leave behind (pondFloats).
  const POND_SHADER = `${HEAD}
uniform vec2 uSize;
uniform vec3 uWater[4];
// Where it's lightest, as a share of the window, and how far that reaches.
uniform vec3 uPool;
uniform vec4 uFlow;
uniform float uNoise;
out vec4 ink;
${NOISE}
${VALUES}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 p = px / uSize.y;
  vec2 mid = (px / uSize - uPool.xy) * vec2(1.15, 1.0);
  float far = length(mid) * 1.35 / uPool.z;
  float cloud = smoothed(p * vec2(1.6, 2.6) + uFlow.xy);
  vec3 c = mix(uWater[1], uWater[2], clamp(0.16 + 0.72 * smoothstep(0.25, 1.15, far) + 0.22 * (0.5 - cloud), 0.0, 1.0));
  c = mix(c, uWater[0], 0.8 * smoothstep(0.6, 0.95, cloud) * (1.0 - far));
  ink = vec4(c + noise(uvec2(gl_FragCoord.xy)) * uNoise, 1.0);
}`;

  // The fish. One mesh drawn twice for each: first its shadow, then itself. A corner's place is
  // worked out from the spine (a smooth curve through its points) and the fish's pose.
  const KOI_LONG = (2 / 0.225).toFixed(4);
  const KOI_VERTEX = `${HEAD}
layout(location = 0) in vec4 aAt;
layout(location = 1) in vec2 aRow;
uniform vec2 uSize;
uniform vec4 uSpine[36];
uniform vec4 uPose[12];
uniform vec4 uSheen[6];
uniform vec4 uShape[6];
// The first fish that's drawn.
uniform int uFirst;
#ifdef FINE
uniform vec4 uMarks[34];
#endif
flat out int vPart;
flat out int vFish;
flat out int vShade;
flat out float vHalf;
out vec2 vAt;
// How many pixels a fin is across its rays and along them. (Asked of each triangle with fwidth
// it would jump from one to the next, and the rays with it.)
out vec2 vWide;
out vec3 vSkin;
out vec2 vSide;

vec2 point(int fish, int i) {
  vec4 two = uSpine[fish * 6 + (i >> 1)];
  return (i & 1) == 0 ? two.xy : two.zw;
}

// The spine at u from 0 (nose) to 1 (where the tail starts), and which way is back there.
void spine(int fish, float u, out vec2 at, out vec2 back) {
  float s = u * 11.0;
  int i = clamp(int(floor(s)), 0, 10);
  float f = s - float(i);
  vec2 b = point(fish, i), c = point(fish, i + 1);
  vec2 a = i > 0 ? point(fish, i - 1) : 2.0 * b - c;
  vec2 d = i < 10 ? point(fish, i + 2) : 2.0 * c - b;
  vec2 k1 = c - a, k2 = 2.0 * a - 5.0 * b + 4.0 * c - d, k3 = 3.0 * b - a - 3.0 * c + d;
  at = b + 0.5 * f * (k1 + f * (k2 + f * k3));
  back = normalize(k1 + f * (2.0 * k2 + 3.0 * f * k3));
}

// A fin: rays from a root, each turning evenly on its way. q: which ray, r: how far out.
// Everything is said for the side of vec2 side; s puts it on the other.
vec2 finAt(int fish, int part, float q, float r, out vec2 side) {
  vec4 a = uPose[fish * 2], b = uPose[fish * 2 + 1];
  float R = a.x, s = (part & 1) == 0 ? 1.0 : -1.0;
  vec2 at, back;
  float turn, bend, reach;
  if (part < 2) {
    float big = b.z * s;
    spine(fish, 0.925, at, back);
    side = vec2(back.y, -back.x);
    at += side * s * mix(-0.05, 0.21, clamp(q, 0.0, 1.0)) * R;
    turn = b.x * 0.12 + s * mix(-0.05, 0.2 + 0.12 * big, q);
    reach = 4.1 * (1.0 + 0.2 * big) * mix(0.6, 1.0, smoothstep(-0.2, 0.75, q)) * (1.0 - 0.16 * smoothstep(0.72, 1.05, q));
    // The curl goes by how far out it is, not by the share of the ray, or the short outer rays
    // would cross the longer ones.
    bend = (b.y * 1.2 + b.x * 0.6) * reach / 4.1 + s * mix(-0.05, 0.52 + 0.3 * big, q);
  } else {
    float flap = s > 0.0 ? a.z : a.w;
    vec4 root = part < 4 ? vec4(0.69, 0.3, 0.42, 0.02) : part < 6 ? vec4(0.445, 0.6, 0.8 + 0.5 * flap, 0.1) : vec4(0.315, 0.86, 1.02 + flap, 0.1 + 0.5 * flap);
    spine(fish, root.x + (part < 6 ? 0.03 : 0.045) * q, at, back);
    side = vec2(back.y, -back.x);
    at += side * s * root.y * R;
    turn = s * mix(root.z, root.w, pow(clamp(q, -0.05, 1.05) + 0.05, 1.15));
    bend = -s * (part < 4 ? 0.12 : part < 6 ? mix(0.5, 0.0, q) : mix(0.95, 0.12, q));
    reach = (part < 4 ? 1.35 : part < 6 ? 1.95 : 2.65) * mix(0.86, 1.0, smoothstep(0.0, 0.3, q)) * mix(1.0, 0.5, pow(max(q, 0.0), 2.2));
  }
  float e = turn + bend * r * 0.2113, f = turn + bend * r * 0.7887;
  vec2 way = vec2(cos(e) + cos(f), sin(e) + sin(f)) * 0.5 * r;
  return at + (back * way.x + side * way.y) * reach * R;
}

void main() {
  int part = int(aAt.x + 0.5);
#ifdef FINE
  // (These have barbels of their own in the mesh, that bend in more places.)
  if (part >= 14) part -= 6;
#endif
  int fish = (gl_InstanceID >> 1) + uFirst;
  bool shade = (gl_InstanceID & 1) == 0;
  vec4 a = uPose[fish * 2], b = uPose[fish * 2 + 1];
  float R = a.x;
  vPart = part;
  vFish = fish;
  vShade = shade ? 1 : 0;
  vHalf = R;
  vAt = aAt.yz;
  // The rear of some is fuller than the mesh's.
  float fuller = part == 10 ? 0.13 * uShape[fish].z * smoothstep(0.42, 0.8, aAt.y) : 0.0;
  vSkin = vec3(aAt.w + fuller, aRow);
  vWide = vec2(1.0);
  vec2 at, back, side;
  if (part == 10) {
    spine(fish, aAt.y, at, back);
    side = vec2(back.y, -back.x);
    // Wider than the body: for its soft edge, the eyes, and more for the shadow.
    float off = aAt.z * (vSkin.x + (shade ? 0.7 : 0.16) + 1.5 / R);
    vAt.y = off;
    at += side * off * R;
  } else if (part == 8 || part == 9) {
    // A barbel: out from the corner of the mouth.
    float s = part == 8 ? 1.0 : -1.0;
    spine(fish, 0.03, at, back);
    side = vec2(back.y, -back.x);
    float r = aAt.z;
    // It leaves outward and a little forward, and only its end bends back: clear of the snout.
    float bent = 0.36 + 0.14 * sin(b.w * 3.0 + s + b.x * 2.0), out0 = s > 0.0 ? 0.62 : 0.5, long0 = uSheen[fish].w;
#ifdef FINE
    bent += 0.36;
#endif
    at += side * s * (0.42 + out0 * r * long0) * R + back * (r * r * bent - 0.34 * r) * long0 * R;
    vec2 along = normalize(side * s * out0 + back * (2.0 * r * bent - 0.34));
#ifdef FINE
    float wide = R * 0.054 * (1.0 - r * 0.93) * (1.0 - uMarks[1].z);
#else
    float wide = R * 0.052 * (1.0 - r * 0.82);
#endif
    vAt.x = aAt.y * (wide + 1.0);
    vSkin.x = wide;
    at += vec2(along.y, -along.x) * vAt.x;
  } else if (part >= 11) {
    // The back fin, folded: a long narrow ribbon (13) that leaves the ridge where the fin is
    // rooted and lies over to one side, its loose end past the body's edge; a shorter fold
    // beside it (12), and their shade (11). q: across it, r: along. It's nearly as wide whichever
    // way it lies, so it only slides over as the fish turns the other way; half way it stands
    // upright, and is narrower.
    float q = aAt.y, r = clamp(aAt.z, 0.0, 1.03);
    spine(fish, part == 13 ? 0.395 + 0.51 * r : part == 12 ? 0.405 + 0.3 * r : 0.41 + 0.42 * r, at, back);
    side = vec2(back.y, -back.x);
    float off = part == 13 ? 0.76 * pow(r, 1.7) : part == 12 ? 0.52 * pow(r, 1.25) : 0.62 * pow(r, 1.5);
    float wide = part == 13 ? 0.38 * smoothstep(-0.12, 0.62, r) : part == 12 ? 0.27 * pow(sin(3.14159 * (0.03 + 0.92 * min(r, 1.0))), 0.8) : 0.72 * smoothstep(-0.1, 0.6, r);
    wide *= mix(0.68, 1.0, smoothstep(0.0, 0.5, abs(a.y)));
    off = a.y * (off + (part == 11 ? 0.12 * r + 0.04 : 0.0)) + (q - 0.5) * wide;
    vWide = vec2(wide, (part == 13 ? 0.51 : part == 12 ? 0.3 : 0.42) * ${KOI_LONG}) * R;
    vSkin.y = off;
    at += side * off * R;
    if (part == 11) at += vec2(0.04, 0.07) * R;
  } else {
    vec2 other;
    at = finAt(fish, part, aAt.y, aAt.z, side);
    vec2 dq = (finAt(fish, part, aAt.y + 0.01, aAt.z, other) - at) * 100.0;
    vec2 dr = (finAt(fish, part, aAt.y, aAt.z + 0.01, other) - at) * 100.0;
    float all = abs(dq.x * dr.y - dq.y * dr.x);
    vWide = vec2(all / max(length(dr), 0.01), all / max(length(dq), 0.01));
  }
  vSide = side;
  if (shade) {
    at += vec2(0.3, 0.46) * R;
    if (part == 8 || part == 9 || part >= 11) at = vec2(-9.0);
  }
  gl_Position = vec4(at.x / uSize.x * 2.0 - 1.0, 1.0 - at.y / uSize.y * 2.0, 0.0, 1.0);
}`;

  // What a koi's body and its fins are coloured with: light and shade, rays, and two inks that play
  // over it like mother of pearl. (Needs VALUES, uBold and uFlow before it.)
  const SKIN = `
// A colour lit (up to 1) or in shade (down to -1): in shade it goes
// deeper, not greyer; in light first purer, then paler.
vec3 tone(vec3 c, float t) {
  float k = clamp(-t, 0.0, 1.0);
  vec3 deep = pow(c + 0.002, vec3(1.0 + 1.3 * k)) * (1.0 - 0.62 * k);
  float up = clamp(t, 0.0, 1.0);
  vec3 warm = pow(deep, vec3(1.0 - 0.27 * min(1.0, up * 2.0)));
  return mix(warm, vec3(1.0, 0.98, 0.9), 0.94 * up * sqrt(up));
}

float lightOf(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// A fin's rays at k, counted in rays; wide: how much of a ray a pixel is. Where they come
// closer together than about three pixels every second one is left out, and again, so that
// what's left is still rays down to the root, or in a small window. 0 between them, 1 on one.
float comb(float k, int salt) {
  float n = floor(k);
  return 0.5 + (0.5 + 0.5 * pick(ivec2(int(n) + 50, salt))) * 0.5 * cos((k - n - 0.5) * 6.2831853);
}
float combed(float k, float wide, int salt, float most) {
  float level = clamp(log2(max(wide, 1e-4) / 0.33), 0.0, most);
  float n = floor(level), few = exp2(-n);
  // (Each level has its own numbers, or where one goes over into the next there'd be a step.)
  int own = salt + int(n) * 3;
  float ray = mix(comb(k * few, own), comb(k * few * 0.5, own + 3), smoothstep(0.2, 0.8, level - n));
  return clamp(0.5 + (ray - 0.5) * (1.0 + 0.45 * min(level, 1.0)) * mix(1.0, uBold, 0.6), 0.0, 1.0);
}

// Somewhere between a and b: soft bands that drift over the skin.
vec3 played(vec3 a, vec3 b, vec2 p) {
  float n = 1.5 * smoothed(p * 0.8 + uFlow.xy) + 0.8 * smoothed(p * 1.9 + 30.0 - uFlow.xy);
  return mix(a, b, 0.5 + 0.5 * sin(6.2831853 * n));
}`;

  const KOI_SHADER = `${HEAD}
uniform vec2 uSize;
uniform vec3 uWater[4];
uniform vec3 uKoi[9];
uniform vec4 uPose[12];
uniform vec4 uPatches[48];
uniform int uBody[6];
// Of each fish: which ink its scales' rims shine in, how much (0: only paler), and how much it
// glows; the two inks that play over it, how strongly, and how long its barbels are.
uniform vec4 uRim[6];
uniform vec4 uSheen[6];
// How big its scales are, how dark its shadow, how much fuller its rear is, how bright its ridge.
uniform vec4 uShape[6];
// How strongly the scales are drawn: more in Dither, whose four levels swallow small steps.
uniform float uBold;
uniform vec4 uFlow;
// The shadows' colour, and how strong they are.
uniform vec4 uShade;
flat in int vPart;
flat in int vFish;
flat in int vShade;
flat in float vHalf;
in vec2 vAt;
in vec2 vWide;
in vec3 vSkin;
in vec2 vSide;
out vec4 ink;
${VALUES}
${SKIN}
const float LONG = ${KOI_LONG};
const vec3 SUN = vec3(-0.44, -0.5, 0.746);
#ifdef FINE
// What a skin's fine says of this fish (finely): the inks its light and its shade go towards, and how
// much; its hairline and its eyes' rings; its split, speckle, gaps and soft edges; its crest; the
// light along its back; its shimmer, collar, barbels, and how far aside the crest lies.
uniform vec4 uFine[6];
// Where its scales start, its blocks of colour, their inks and then each of them (marked).
uniform vec4 uMarks[34];
// How far this is in one of its blocks.
float gMark = 0.0;
vec3 fineTone(vec3 c, float t) {
  float k = clamp(-t, 0.0, 1.0), up = clamp(t, 0.0, 1.0);
  c = mix(tone(c, -k), uKoi[int(uFine[0].z)], uFine[0].w * (1.0 - 0.85 * gMark) * smoothstep(0.0, 0.7, k));
  return mix(c, uKoi[int(uFine[0].x)], 0.94 * up * sqrt(up) * uFine[0].y);
}
#define tone fineTone
#endif

// The water a part in the shade melts into: never lighter than the part itself, or a dark fish
// in pale water would be hollow.
vec3 murk(vec3 water, vec3 c) { return water * min(1.0, (lightOf(c) + 0.004) / max(lightOf(water), 0.001)); }

// No two fish are quite the same orange: each a little redder or yellower, lighter or darker.
#ifdef FINE
vec3 dressed(vec3 c) { return c; }
#else
vec3 dressed(vec3 c) {
  float n = float(vFish);
  c += 0.04 * (fract(n * 0.382 + 0.6) * 2.0 - 1.0) * (c.gbr - c.brg);
  return clamp(c * (1.02 - 0.09 * fract(n * 0.618 + 0.2)), 0.0, 1.0);
}
#endif

// How much of a pixel lies inside, d from the edge, where a pixel is this much of d.
float inside(float d, float pixel) { return clamp(0.5 + d / max(pixel, 1e-5), 0.0, 1.0); }

// How much of the part's two numbers a pixel is, and of the way to the body's edge. Only main
// asks for these, outside of every branch: the compiler would make both sides of one otherwise.
vec2 gAt;
float gEdge;

vec4 over(vec4 a, vec4 b) { return b + a * (1.0 - b.a); }

// The light that ripples throw on what's under them, coming and going.
float dapple() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / vHalf;
  float n = smoothed(p * 0.9 + uFlow.zw + 0.8 * smoothed(p * 1.3 - uFlow.xy));
  float d = abs(n - 0.5) * 2.0;
  return exp(-d * d * 16.0);
}

vec4 fin() {
  float q = vAt.x, r = vAt.y;
  vec3 own = dressed(uKoi[uBody[vFish]]);
  bool tail = vPart < 2;
  if (vShade == 1) {
    float a = smoothstep(0.0, 0.25, q) * smoothstep(1.0, 0.75, q) * smoothstep(1.0, 0.45, r);
    return vec4(uShade.rgb, 1.0) * uShade.a * a * 0.34 * smoothstep(0.0, 0.2, r);
  }
  float rays = tail ? 17.0 : vPart < 4 ? 9.0 : vPart < 6 ? 15.0 : 25.0;
  // Each ray wavers a little on its way out.
  float k = q * rays + 0.5 * (smoothed(vec2(q * rays * 0.35, r * 2.5 + float(vPart * 9 + vFish * 31))) - 0.5) * r;
  float wide = gAt.x * rays;
  float fine = 1.0 - smoothstep(0.3, 0.75, wide);
  float which = pick(ivec2(int(floor(k)), vPart * 7 + vFish * 17));
  float wave = 0.5 + 0.5 * cos((fract(k) - 0.5) * 6.2831853);
  // Further out every ray splits in two.
  float split = 0.5 + 0.5 * cos((fract(k * 2.0) - 0.5) * 6.2831853);
  float twice = smoothstep(0.45, 0.8, r) * (1.0 - smoothstep(0.3, 0.75, wide * 2.0));
  // Some rays stand out more than others, and they lie in loose bundles.
  float ray = combed(k, wide, vPart * 11 + vFish * 5, tail ? 2.0 : 2.4);
  ray = mix(ray, split * (0.4 + 0.6 * ray), twice * 0.6);
  float bundle = smoothed(vec2(k * 0.42, float(vPart * 3 + vFish * 7) + 0.5 + r * 0.8)) - 0.5;
  // The frayed end: some rays reach further, in tufts, with notches between.
  float tuft = smoothed(vec2(k / 3.0 + 0.4, float(vPart * 5 + vFish * 13 + 90)));
  float tip = 1.0 - 0.085 * tuft - (0.035 * which + 0.045 * (1.0 - wave)) * fine;
  float a = inside(tip - r, gAt.y + 0.16 * wide) * (0.35 + 0.65 * smoothstep(tip, tip - 0.2, r));
  a *= inside(q, gAt.x) * inside(1.0 - q, gAt.x);
  a *= clamp((0.55 - abs(q - 0.5)) / max(gAt.x, 1e-5), 0.0, 1.0);
  // From the leading edge: the front of a fin, the outside of the tail.
  float lead = tail ? 1.0 - q : q;
  float edge = exp(-lead * lead * (tail ? 420.0 : 600.0)) * (1.0 - 0.5 * r);
  // Thinner towards the end, and a front fin away from its front edge.
  float thick = tail ? mix(0.98, 0.3, smoothstep(0.1, 0.85, r)) : mix(0.97, 0.28, smoothstep(0.12, 0.85, r + 0.22 * (q - 0.25)));
  float strong = step(0.82, which) * (tail ? 0.6 : 0.25) * fine * wave;
  thick = clamp(thick * mix(1.0, 0.66 + 0.68 * ray + 0.5 * bundle, smoothstep(0.05, 0.5, r)) + 0.35 * edge + strong * 0.5 * (1.0 - r), 0.0, 1.0);
  float t = -0.12 + 0.42 * (ray - 0.5) * smoothstep(0.0, 0.2, r) + 0.3 * bundle + 0.3 * edge + 0.3 * strong;
  t += (tail ? 0.0 : -0.12) + 0.12 * dapple();
  // The side away from the light is darker, where the fin comes out from under the body.
  float s = (vPart & 1) == 0 ? 1.0 : -1.0;
  if (!tail) t -= smoothstep(0.35, 0.0, r) * 0.35 + 0.25 * clamp(dot(vSide * s, -SUN.xy), 0.0, 1.0);
  vec3 c = tone(mix(own, uKoi[0], 0.36 * smoothstep(0.4, 1.0, r)), t);
  return vec4(c, 1.0) * a * thick;
}

// The folded back fin: see the vertex shader.
vec4 ribbon() {
  float q = vAt.x, r = vAt.y, lean = uPose[vFish * 2].y;
  vec3 own = dressed(uKoi[uBody[vFish]]);
  if (vPart == 11) {
    float a = smoothstep(0.0, 0.35, q) * smoothstep(1.0, 0.65, q) * smoothstep(0.0, 0.2, r) * smoothstep(1.0, 0.55, r);
    // (On the body, and not on the water beside it.)
    return vec4(tone(own, -0.8), 1.0) * 0.5 * a * smoothstep(0.0, -0.08, abs(vSkin.y) - vSkin.x);
  }
  bool fold = vPart == 12;
  // Which of its edges is the inner one goes over from one to the other as it slides across; the
  // rays stay where they are, as many as before.
  float over0 = clamp(lean * 2.0, -1.0, 1.0), to = 0.5 + 0.5 * over0;
  float rays = fold ? 4.0 : 8.0, wide = gAt.x * rays;
  // Rays leave its inner edge one after another and run out along it.
  float k = q * rays + over0 * (fold ? 1.2 : 2.6) * r + 0.6 * (smoothed(vec2(q * 3.0, r * 4.0 + float(vFish * 31))) - 0.5) + 8.0;
  float ray = combed(k, wide, vPart * 11 + vFish * 5, fold ? 1.0 : 2.0);
  float which = pick(ivec2(int(floor(k)), vFish * 17 + vPart));
  float o = mix(1.0 - q, q, to);
  float tip = fold ? 1.0 : 1.0 - 0.17 * (1.0 - o) - 0.07 * which * (1.0 - smoothstep(0.3, 0.8, wide));
  float a = inside(tip - r, gAt.y + 0.02) * inside(q, gAt.x) * inside(1.0 - q, gAt.x) * smoothstep(0.0, 0.05, r);
  vec2 far = vec2(q, 1.0 - q) * vec2(q, 1.0 - q);
  vec2 in0 = exp(-far * (fold ? 30.0 : 70.0)), out0 = exp(-far * 60.0);
  float inner = mix(in0.y, in0.x, to), outer = mix(out0.x, out0.y, to);
  float edge = fold ? outer : max(0.75 * outer, inner * smoothstep(1.0, 0.5, r));
  // Half way over it stands upright, and its fold is a bright line down its middle.
  float up = smoothstep(0.42, 0.05, abs(lean)), crest = max(0.055, 0.8 * gAt.x);
  edge = max(edge * (1.0 - 0.4 * up), up * (fold ? 0.5 : 1.0) * exp(-(q - 0.5) * (q - 0.5) / (crest * crest)) * smoothstep(1.0, 0.7, r));
  float thick = fold ? mix(0.95, 0.75, r) : mix(0.94, 0.42, smoothstep(0.3, 1.0, r));
  thick = clamp(thick * (0.72 + 0.5 * ray) + 0.4 * edge, 0.0, 1.0);
  float t = (fold ? -0.3 : -0.16) + 0.4 * (ray - 0.5) * uBold + (fold ? 0.55 : 0.42) * edge + 0.1 * dapple();
  vec3 c = tone(mix(own, uKoi[0], (fold ? 0.06 : 0.24) + 0.22 * edge + 0.12 * r), t);
  return vec4(c, 1.0) * a * thick;
}

vec4 barbel() {
  float a = clamp(0.5 + vSkin.x - abs(vAt.x), 0.0, 1.0) * min(1.0, vSkin.x * 2.2);
#ifdef FINE
  if (uFine[5].z >= 0.0) return vec4(uKoi[int(uFine[5].z)] * (0.92 - 0.35 * vAt.x / (vSkin.x + 1.0)), 1.0) * a * (1.0 - 0.45 * vAt.y);
#endif
  return vec4(tone(dressed(uKoi[uBody[vFish]]), 0.12 - 0.5 * vAt.x / (vSkin.x + 1.0) - 0.25 * (1.0 - vAt.y)), 1.0) * a * (1.0 - 0.45 * vAt.y);
}

// How dark, light and pale the scales are here. l: rows from the nose back, x: scales from the
// back's middle out; dx and dl how much of those a pixel is. Each lies over the ones behind it, so what's seen is the first from the
// front whose round end is still ahead. Gives where on the skin that scale's middle is, too.
struct Scale { float dark; float rim; float glow; float end; vec2 at; float luck; };
Scale scaleAt(float x, float l, float dx, float dl, float fade) {
  float first = floor(l) - 3.0;
  float before = 9.0, ahead = 9.0;
  Scale s;
  for (int i = 0; i < 6; i++) {
    float j = first + float(i);
    float shift = mod(j, 2.0) * 0.5;
    float middle = floor(x - shift + 0.5) + shift;
    float off = x - middle;
    float u = min(1.0, abs(off) * 2.0);
    // Between a parabola and a half circle.
    float bow = sqrt(1.0 - 0.98 * u * u);
    float up = mix(u * u, 1.0 - bow, 0.62);
    float to = j + 2.0 * (1.0 - up) - l;
    vec2 slope = vec2(u * (3.04 + 2.48 / bow) * dx, dl);
    if (to > 0.0) {
      ahead = to / max(length(slope), 1e-5);
      s.end = 1.0 - up;
      s.at = vec2(middle, j + 1.0);
      s.luck = pick(ivec2(int(middle * 2.0) + 128, int(j)));
      break;
    }
    before = min(before, -to);
  }
  // A pale rim about a tenth of a scale wide at its end, thinner up its sides, never under a
  // pixel; and a soft light on the scale before it.
  float wide = (0.045 + 0.065 * s.end) / dx;
#ifdef FINE
  wide *= 1.0 - uMarks[1].w * smoothstep(20.0, 48.0, 1.0 / dx);
#endif
  wide = max(0.75, wide);
  // Its last pixel goes over into the dark of the next, so the edge isn't jagged.
  float last = smoothstep(0.0, 1.1, ahead);
  // (Not two alike.)
  wide *= 0.75 + 0.6 * pick(ivec2(int(s.at.y) + 31, int(s.at.x * 2.0) + 77));
  wide = max(wide, 0.7);
  s.rim = smoothstep(wide * 1.9, wide * 0.5, ahead) * last * (0.2 + 0.8 * s.end) * fade;
  s.glow = smoothstep(0.42 / dx, 0.0, ahead) * s.end * fade;
  s.dark = mix(1.0, exp(-before * 1.7), last) * fade;
  return s;
}

vec4 body() {
  float u = vAt.x, x = vAt.y, half0 = vSkin.x;
  if (vShade == 1) {
    float a = smoothstep(0.55, -0.45, abs(x) - half0) * smoothstep(-0.01, 0.05, u) * smoothstep(1.02, 0.85, u);
    return vec4(uShade.rgb, 1.0) * uShade.a * a * 0.62 * uShape[vFish].y;
  }
  float v = clamp(x / max(half0, 0.02), -1.0, 1.0);
  float wide = abs(v), s = x < 0.0 ? -1.0 : 1.0;
  float up = sqrt(max(0.0, 1.0 - v * v));
  float cover = half0 > 0.0 ? inside(half0 - abs(x), gEdge) : 0.0;
  // The body ends in the tail: no seam.
#ifdef FINE
  cover *= 1.0 - smoothstep(0.95, 1.03, u);
#else
  cover *= 1.0 - smoothstep(uShape[vFish].z > 0.0 ? 0.84 : 0.95, 1.01, u);
#endif

  // The gill plate: one large one behind the eye, its front edge wavy, its round back end at the
  // root of the front fin. off: how far outside it this is, in half widths.
  vec2 gill = (vec2(u, wide) - vec2(0.262, 1.09)) / vec2(0.066, 0.46);
  gill.x += smoothstep(0.1, -0.7, gill.x) * (0.17 * sin(wide * 15.0 + 0.6) + 0.3 * (smoothed(vec2(wide * 7.0, float(vFish) * 3.0 + s)) - 0.5));
  gill = abs(gill) * vec2(sign(gill.x), 1.0);
  float off = u > 0.15 && u < 0.38 ? (pow(pow(abs(gill.x), 2.3) + pow(gill.y, 2.3), 0.4348) - 1.0) * 0.44 : 1.0;

  // The scales are laid out on the round body, so they close up towards its sides. A row under
  // about four pixels deep would be a weave and not scales, so on a small fish they're larger.
  float big = clamp(4.2 / (0.1276 * vHalf), 1.0, 2.2);
  big *= uShape[vFish].x;
  float scale = vSkin.z * big;
  float round0 = asin(clamp(v, -0.985, 0.985)) * half0;
  float across = round0 / scale;
  // No two rows are laid quite alike; at the sides, where they're squeezed, they are, or some
  // would be cut to slivers.
  float row = vSkin.y / big, loose = smoothstep(0.9, 0.62, wide);
  across += 0.42 * loose * (smoothed(vec2(across * 0.8, row * 0.4) + float(vFish) * 23.0) - 0.5);
  row += 0.95 * loose * (smoothed(vec2(across * 0.9, row * 0.45) + float(vFish) * 11.0 + 60.0) - 0.5);
  float stepX = 1.0 / (scale * vHalf * max(up, 0.17)), stepL = 1.0 / (0.44 * scale * vHalf);
  float fade = smoothstep(0.55, 0.22, stepX) * smoothstep(0.62, 0.42, stepL);
  float nape = u - 0.245 - 0.085 * pow(wide, 1.7);
#ifdef FINE
  nape += uMarks[0].x;
#endif
  Scale sc = scaleAt(across, row, stepX, stepL, fade);
  sc.rim *= smoothstep(1.0, 0.9, wide);
  // Where the scales begin a whole scale is there or not, and the first ones are faint.
  float begun = u + (sc.at.y - row) * scale * 0.44 / LONG;
  float aside = min(1.0, abs(sin(sc.at.x * scale / max(half0, 0.1))));
  begun -= 0.242 + 0.085 * pow(aside, 1.7) + 0.03 * sc.luck;
#ifdef FINE
  begun += uMarks[0].x;
#endif
  float scaly = mix(smoothstep(-0.004, 0.012, nape), step(0.0, begun), fade) * (0.42 + 0.58 * smoothstep(0.0, 0.075, max(begun, 0.0)));
  scaly *= smoothstep(-0.01, 0.015, off);

  // The pattern: patches of colour with edges that follow the scales.
  vec3 own = uKoi[uBody[vFish]];
  vec2 at = vec2(u * LONG, x);
  if (scaly > 0.0) at += vec2((sc.at.y - row) * scale * 0.44, (sc.at.x - across) * scale) * 0.8 * fade;
  float rough = smoothed(at * 2.3 + float(vFish) * 19.0) + 0.5 * smoothed(at * 5.1) - 0.75;
  for (int i = 0; i < 8; i++) {
    vec4 one = uPatches[vFish * 8 + i];
    if (one.z < 0.0) break;
    float d = one.z * (0.45 + 0.55 * half0) - distance(at, vec2(one.x * LONG, one.y)) + 0.42 * rough;
#ifdef FINE
    own = mix(own, uKoi[int(one.w)], smoothstep(-0.03 - uFine[2].w, 0.03 + uFine[2].w, d));
#else
    own = mix(own, uKoi[int(one.w)], smoothstep(-0.03, 0.03, d));
#endif
  }
#ifdef FINE
  // Its blocks: how far this is from the nearest one's edge, inside below 0.
  if (uMarks[0].y > 0.0) {
    float far = 9.0;
    for (int i = 1; i <= int(uMarks[0].y); i++) {
      vec4 one = uMarks[i * 2], lean = uMarks[i * 2 + 1];
      vec2 d = at - vec2(one.x * LONG, one.y);
      d = abs(vec2(d.x * lean.x + d.y * lean.y, d.y * lean.x - d.x * lean.y)) - one.zw;
      float corner = 0.6 * min(one.z, one.w);
      d += corner;
      far = min(far, length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - corner);
    }
    far += 0.17 * rough;
    vec3 mark = mix(uKoi[int(uMarks[0].z)], uKoi[int(uMarks[0].w)], uMarks[1].x * smoothstep(-0.2, 0.0, far + 0.1 * rough));
    gMark = smoothstep(0.03 + uFine[2].w, -0.03 - uFine[2].w, far);
    own = mix(own, mark, gMark);
  }
#endif
  vec4 sheen = uSheen[vFish];
  if (sheen.z > 0.0) own = mix(own, played(uKoi[int(sheen.x)], uKoi[int(sheen.y)], vec2(u * 5.0 + float(vFish) * 9.0, x * 1.3)), sheen.z);
#ifdef FINE
  own = mix(own, uKoi[int(sc.luck < 0.5 ? sheen.x : sheen.y)], uFine[5].x * abs(sc.luck - 0.5) * 2.0 * scaly * fade);
#endif
  own = dressed(own);

  // Light from the upper left on a round back.
  vec2 fore = vec2(vSide.y, -vSide.x);
  vec3 n = normalize(vec3(vSide * v * 0.95 + fore * smoothstep(0.07, 0.0, u) * 0.6, up + 0.12));
  float sun = dot(n, SUN);
  float t = clamp(1.35 * (sun - 0.86), -0.95, 0.03);
  float caught = dapple();
  t += 0.1 * caught * up * up - 0.035;
  float ridge = 0.0;
#ifdef FINE
  // How far this is on the side of the back that's in the dark: a sharp line where the light comes
  // square from one side.
  float dark = uFine[2].x * smoothstep(-0.05, 0.05, -(x + 0.06) * dot(vSide, SUN.xy) * 1.5);
  t -= 0.45 * dark;
#endif

  if (scaly > 0.0) {
    float bright = (0.12 + 0.26 * sc.luck + 0.36 * smoothstep(0.84, 0.96, sc.luck)) * (0.3 + 0.85 * smoothstep(0.3, 0.85, sun));
    // Along the back the rims shine.
    float near = exp(-round0 * round0 * 26.0);
    bright += 0.34 * near + 0.14 * caught;
    float skin = -0.34 * sc.dark + 0.1 * sc.glow * (0.4 + sun) + 0.2 * (pick(ivec2(int(sc.at.x * 2.0) + 9, int(sc.at.y) + 9)) - 0.5) * fade + 0.04;
#ifdef FINE
    // Mottled, with fine lines along each scale, as far as there are pixels for it.
    float grain = 0.9 * smoothstep(0.3, 0.7, smoothed(at * vec2(30.0, 38.0) + 9.0)) + 0.7 * smoothed(vec2(at.x * 7.0, (sc.at.x - across) * 26.0 + sc.luck * 40.0)) - 0.85;
    skin += uFine[2].y * grain * smoothstep(0.05, 0.018, gEdge) * (0.5 + 0.5 * up);
    skin -= uFine[2].z * (0.8 * pow(sc.dark, 3.0) + 0.2 * sc.dark);
    skin *= 1.0 - uMarks[1].y;
    // (Its rims are finer.)
    sc.rim = pow(sc.rim, mix(1.2, 2.6, smoothstep(0.04, 0.012, gEdge)));
#endif
    skin = mix(skin, bright, sc.rim);
    t += skin * scaly * uBold;
  }
  // The ridge: the brightest thing on the fish, a pale line in a soft glow from the nape to the
  // tail without a break. It goes from rim to rim, less so once the back fin starts.
  {
    float free = smoothstep(0.46, 0.38, u);
    float zig = (abs(fract(row * 0.5) * 2.0 - 1.0) - 0.5) * 0.44 + 0.3 * (smoothed(vec2(row * 0.9, 8.0)) - 0.5);
    zig *= scale * (0.3 + 0.7 * free) * fade * smoothstep(0.24, 0.3, u);
    float on = smoothstep(0.2, 0.27, u) * (1.0 - 0.3 * smoothstep(0.85, 1.0, u));
    float d = (x - zig) * vHalf;
    float core = max(0.62, vHalf * 0.024);
    ridge = on * (0.46 + 0.26 * smoothed(vec2(vSkin.y / big * 0.7, 3.0))) * smoothstep(core * 1.9, core * 0.4, abs(d)) * mix(1.0, uBold, 0.4);
    t += on * 0.3 * exp(-x * x * 62.0) * mix(1.0, uBold, 0.5) + 0.13 * exp(-x * x * 9.0) * smoothstep(0.02, 0.2, u);
  }

  if (scaly < 1.0) {
    float bare = 1.0 - smoothstep(-0.004, 0.05, nape);
    // Soft bumps on the skull, and the light band down its middle.
    vec2 skull = at * vec2(1.7, 2.6) + float(vFish) * 7.0;
    t += bare * (0.3 * (smoothed(skull) - 0.5) + 0.2 * (smoothed(skull * 2.7) - 0.5) - 0.11);
#ifdef FINE
    // (Calmer than the others', with a fine grain.)
    t += bare * (0.13 * uFine[2].y * (smoothed(at * vec2(39.0, 47.0)) + smoothed(at * vec2(23.0, 19.0) + 50.0) - 1.0) * smoothstep(0.05, 0.018, gEdge) - 0.16 * (smoothed(skull) - 0.5) - 0.13 * (smoothed(skull * 2.7) - 0.5));
#endif
    float brow = (wide - 0.52 - 0.1 * sin(u * 22.0)) * half0;
    t += bare * 0.1 * exp(-brow * brow * 130.0) * smoothstep(0.03, 0.12, u);
    // The light on its middle, fading out between the eyes.
    t += bare * 0.13 * exp(-x * x * 40.0) * smoothstep(0.08, 0.2, u);
  }
  ridge *= uShape[vFish].w;
  // Towards the tail it gets thin, and the shade on it with it.
  t = mix(t, max(t, -0.12), smoothstep(0.87, 0.97, u));
  // The plate is darker inside, with a pale rolled rim that fades towards its back end, and a dark
  // crease behind it; the cheek's fold is a second, fainter line inside.
  if (off < 0.6) {
    float w = max(0.024, 0.65 * gEdge), thin = 0.024 / w, rear = smoothstep(-0.3, 0.75, gill.x);
    float fold = (off + 0.115 + 0.03 * sin(wide * 9.0)) / (w * 1.5);
    t -= 0.17 * smoothstep(0.0, -0.13, off);
    t += 0.4 * (1.0 - 0.75 * rear) * mix(thin, 1.0, 0.4) * exp(-off * off / (w * w)) * (0.75 + 0.25 * up);
    t += 0.09 * thin * exp(-fold * fold) * (1.0 - rear);
    t -= (0.08 + 0.3 * rear) * smoothstep(0.0, 0.025, off) * exp(-max(off, 0.0) * 15.0);
  }
  // Nostrils, and the pale lip.
  vec2 nose = (vec2(u, wide) - vec2(0.082, 0.42)) * vec2(LONG, half0);
  float hole = dot(nose, nose);
  t += 0.55 * exp(-hole * 1500.0) - 0.3 * exp(-dot(nose - vec2(0.045, 0.02), nose - vec2(0.045, 0.02)) * 700.0);
  // (How far in from the outline, square to it: the snout is an ellipse of these sizes.)
  float in0 = 0.53 * (1.0 - length(vec2(1.0 - u * LONG * 2.0, x / 0.575))), front = smoothstep(0.05, 0.024, u);
  float lip = front * smoothstep(0.085, 0.055, in0);
  t += 0.62 * lip - 0.3 * front * smoothstep(0.06, 0.1, in0) * smoothstep(0.19, 0.11, in0);

#ifdef FINE
  // Light on the back ahead of the crest, on the scales and not on what's between them.
  float lie = (x - uFine[4].w) / uFine[4].z;
  float glint = uFine[4].y * exp(-lie * lie) * smoothstep(-0.012, 0.02, nape) * smoothstep(uFine[3].w + 0.14, uFine[3].w, u) * (1.0 - 0.75 * sc.dark * scaly);
#endif
  // One that glows is lit from within: less shade on it, and it doesn't melt into the water.
  vec4 rim = uRim[vFish];
  t = mix(t, max(0.55 * t, -0.3) + 0.1, rim.z);
  vec3 c = tone(own, min(t, 0.5) + ridge * 0.6);
  if (rim.y > 0.0) {
    vec3 shine = uKoi[int(rim.x)];
#ifdef FINE
    shine = mix(shine, uKoi[int(uMarks[0].w)], gMark);
    shine *= (1.0 - 0.85 * dark) * (1.3 - 0.35 * sc.luck);
#endif
    if (scaly > 0.0) c = mix(c, shine * (0.55 + 0.6 * sc.luck), rim.y * sc.rim * scaly * (0.35 + 0.65 * up));
    c = mix(c, shine, min(1.0, 1.7 * rim.y * ridge));
  }
#ifdef FINE
  c = mix(c, uKoi[int(uFine[4].x)], min(0.95, glint) * mix(1.0, 0.55 + 0.6 * sc.luck, scaly * fade));
  if (uFine[5].y > 0.0) {
    float line = nape * LONG / max(0.034, 1.1 * gEdge);
    c = mix(c, uKoi[int(uFine[1].x)], uFine[5].y * exp(-line * line) * smoothstep(-0.01, 0.015, off) * (0.35 + 0.65 * up));
  }
  // The back fin, folded flat along the back: a band of fine rays with a bright edge on one side
  // and its shade on the other, that goes over into the tail.
  if (uFine[3].z > 0.0 && u > uFine[3].w - 0.02) {
    float on = smoothstep(uFine[3].w - 0.02, uFine[3].w + 0.2, u);
    float broad = max(uFine[3].z * (0.12 + 0.88 * on) * mix(1.0, 0.62, smoothstep(0.75, 1.0, u)), 1.2 * gEdge);
    float side = (x - uFine[5].w * on) / broad, k = (side * 0.5 + 0.5) * 7.0 + 0.7 * (smoothed(vec2(u * 9.0, side * 2.0 + 5.0)) - 0.5);
    float lines = combed(k, 3.5 * gEdge / broad, 77, 2.0), in1 = inside((1.0 - abs(side)) * broad, gEdge);
    vec3 band = mix(uKoi[int(uFine[3].x)] * (0.62 + 0.3 * up), uKoi[int(uFine[3].y)], 0.85 * lines * lines);
    float hem = (side + 0.86) * broad / max(0.022, 0.9 * gEdge);
    band = mix(band, uKoi[int(uFine[3].y)], exp(-hem * hem));
    c *= 1.0 - 0.3 * smoothstep(0.16, 0.0, (side - 1.0) * broad) * inside((side - 1.0) * broad, gEdge) * on;
    c = mix(c, band, in1 * smoothstep(uFine[3].w - 0.02, uFine[3].w + 0.03, u) * (1.0 - 0.6 * dark));
  }
#endif
  // The lit side has a thin paler edge; the other melts into the water.
  float flank = dot(vSide * v, SUN.xy);
#ifdef FINE
  float hair = (half0 - abs(x) - 0.4 * gEdge) / max(0.02, 0.9 * gEdge);
  c = mix(c, uKoi[int(uFine[1].x)], uFine[1].y * exp(-hair * hair) * (0.3 + 0.7 * smoothstep(-0.2, 0.45, flank)));
#else
  c = mix(c, mix(own, vec3(1.0, 0.86, 0.8), 0.45), 0.5 * smoothstep(0.82, 1.0, wide) * smoothstep(0.1, 0.5, flank));
#endif
  c = mix(c, murk(mix(uWater[1], uWater[2], 0.6), c), (1.0 - 0.7 * rim.z) * 0.52 * smoothstep(0.5, 1.0, wide) * smoothstep(0.0, -0.45, flank) * smoothstep(0.97, 0.87, u));
  vec4 all = vec4(c, 1.0) * cover;
  // A thin dark line in the water all round it: what's under it, another fish as orange as this
  // one, is parted from it on the lit side too, where its shadow doesn't show.
  float touch = smoothstep(0.13, 0.0, abs(x) - half0) * smoothstep(-0.012, 0.03, u) * smoothstep(0.94, 0.8, u);
  all = over(vec4(uShade.rgb, 1.0) * (0.34 * mix(1.0, uBold, 0.7) * touch * mix(0.35, 1.0, uShape[vFish].y)), all);

  // The eyes: a dome of the head's own skin, on the lit side a little out past the outline, on
  // the other just within it. One thin fold runs round its inner side; low on its outer side,
  // partly under the lid, is the pupil, a narrow dark slit.
  if (u > 0.07 && u < 0.195) {
    float lit = clamp(dot(vSide * s, SUN.xy) * 1.5, -1.0, 1.0);
    float deep = 0.1 - 0.035 * lit;
    vec2 e = vec2((u - 0.132) * LONG, abs(x) - half0 + deep);
    e.y -= 0.12 * e.x;
    vec2 b = e / vec2(0.205, 0.122);
    float ball = length(b), globe = inside(1.0 - ball, gEdge / 0.122);
    float inner = smoothstep(0.45, -0.35, b.y);
    // In a small window or in cells there's only the pupil: the folds and the light would be
    // stray bright dots.
    float near = smoothstep(0.075, 0.03, gEdge), line = max(0.01, 0.6 * gEdge);
    vec3 m = normalize(vec3(vec2(-vSide.y, vSide.x) * b.x + vSide * s * b.y, sqrt(max(0.0, 1.0 - ball * ball)) + 0.2));
    float g0 = clamp(1.0 * (dot(m, SUN) - 0.76), -0.6, 0.1) - 0.3 * max(0.0, -lit);
    float lid = e.y - 0.03 + 0.9 * e.x * e.x, ends = smoothstep(0.17, 0.08, abs(e.x));
    float rim = (ball - 0.88) * 0.122 / line, edge = (lid + 0.006) / line, crease = (lid + 0.032) / (line * 1.4);
    g0 += near * (0.11 + 0.06 * lit) * (inner * exp(-rim * rim) + 0.8 * ends * exp(-edge * edge)) - near * 0.26 * ends * exp(-crease * crease);
    vec3 g = tone(own, g0);
#ifdef FINE
    // Thin bright rings round the pupil, one inside the other.
    float rings = 0.0;
    for (int i = 0; i < 3; i++) {
      float one = (ball - 0.9 + 0.17 * float(i)) * 0.122 / max(0.007, 0.55 * gEdge);
      rings += exp(-one * one) * (1.0 - 0.2 * float(i));
    }
    g = mix(g, uKoi[int(uFine[1].z)], min(1.0, uFine[1].w * rings * mix(0.5, 1.0, near) * (0.55 + 0.45 * lit)));
#endif
    g = mix(g, murk(uWater[2], g), 0.3 * smoothstep(0.0, -0.8, lit) * smoothstep(-0.7, 0.8, b.y));
    // The socket it's sunk into.
    all.rgb *= 1.0 - 0.34 * all.a * smoothstep(1.35, 1.0, ball) * (1.0 - globe) * (0.35 + 0.65 * inner);
    all = over(all, vec4(g, 1.0) * globe);
    // (At least a pixel and a half wide, and then further in, on the head and not on the water.)
    vec2 size = max(vec2(0.108, 0.046), 0.82 * gEdge);
    vec2 slit = e - vec2(0.004, min(0.052, deep - min(0.44, mix(1.9, 1.15, near) * size.y)));
    float pupil = inside(1.0 - length(slit / size), gEdge / size.y) * mix(1.0, inside(lid, gEdge), near);
    vec2 star = slit - vec2(-0.04, -0.002);
    vec3 dark = uKoi[2] * 0.4 + near * (0.6 + 0.4 * lit) * vec3(0.26, 0.31, 0.33) * exp(-dot(star, star) * 7000.0);
    all.rgb = mix(all.rgb, dark * all.a, pupil);
  }
  return all;
}

void main() {
  gAt = 1.2 / max(vWide, 0.01);
  gEdge = fwidth(vSkin.x - abs(vAt.y));
  ink = vPart == 10 ? body() : vPart >= 11 ? ribbon() : vPart >= 8 ? barbel() : fin();
}`;

  // A koi's long fins: one ribbon drawn for each strand, along the path pondVeils gave it.
  const VEIL_VERTEX = `${HEAD}
layout(location = 0) in vec2 aAt;
uniform vec2 uSize;
uniform vec4 uPaths[119];
uniform vec4 uStrands[17];
out vec2 vAt;
// How many pixels wide it is here.
out float vAcross;
flat out int vOne;

vec2 point(int i) {
  int n = gl_InstanceID * 14 + clamp(i, 0, 13);
  vec4 two = uPaths[n >> 1];
  return (n & 1) == 0 ? two.xy : two.zw;
}

void main() {
  float r = aAt.y, s = r * 13.0;
  int i = clamp(int(floor(s)), 0, 12);
  float f = s - float(i);
  vec2 b = point(i), c = point(i + 1);
  vec2 a = i > 0 ? point(i - 1) : 2.0 * b - c;
  vec2 d = i < 12 ? point(i + 2) : 2.0 * c - b;
  vec2 k1 = c - a, k2 = 2.0 * a - 5.0 * b + 4.0 * c - d, k3 = 3.0 * b - a - 3.0 * c + d;
  vec2 at = b + 0.5 * f * (k1 + f * (k2 + f * k3));
  vec2 back = normalize(k1 + f * (2.0 * k2 + 3.0 * f * k3));
  vec4 own = uStrands[gl_InstanceID];
  // Narrow where it leaves the body, widest a little past the middle, ending in a point; and
  // it turns on itself on its way, so it's now seen flat, now nearly on its edge.
  float wide = (0.2 + 0.8 * smoothstep(0.0, 0.5, r)) * pow(max(0.0, 1.0 - r * r * r), 1.15);
  float over0 = sin(own.w - 6.0 * r);
  wide *= mix(0.92, 0.3 + 0.62 * smoothstep(-1.0, 0.5, over0), smoothstep(0.05, 0.45, r));
  float half0 = own.x * wide;
  vAt = aAt;
  vOne = gl_InstanceID;
  vAcross = 2.0 * half0;
  // (Its two hems wave a little, each on its own.)
  float hem = aAt.x > 0.5 ? sin(9.0 * r + own.z * 2.1 + own.w) : sin(11.0 * r + own.z * 1.3 - own.w);
  at += vec2(back.y, -back.x) * ((aAt.x - 0.5) * 2.0 * (half0 * (1.0 + 0.13 * hem * smoothstep(0.1, 0.5, r)) + 0.75));
  vAt.x = 0.5 + (aAt.x - 0.5) * (half0 + 0.75) / max(half0, 0.01);
  gl_Position = vec4(at.x / uSize.x * 2.0 - 1.0, 1.0 - at.y / uSize.y * 2.0, 0.0, 1.0);
}`;

  const VEIL_SHADER = `${HEAD}
uniform vec4 uStrands[17];
uniform vec3 uKoi[9];
uniform vec4 uFlow;
uniform float uBold;
// Which inks: at the body, at the end, along the rays; and how thick it is.
uniform vec4 uCloth;
// How bright the line down the tail's middle is.
uniform float uRib;
// The two inks that play over it, how strongly; and which fish it is.
uniform vec4 uSheen;
in vec2 vAt;
in float vAcross;
flat in int vOne;
out vec4 ink;
${VALUES}
${SKIN}

void main() {
  float q = vAt.x, r = vAt.y, across = max(vAcross, 0.01);
  vec4 own = uStrands[vOne];
  float rays = own.y * 2.4, seed = own.z;
  float edge0 = min(q, 1.0 - q) * across;
  float cover = clamp(edge0 + 0.5, 0.0, 1.0) * min(1.0, across * 0.6);
  // Each ray wavers on its way, and they lie closer to one side.
  float k = pow(clamp(q, 0.0, 1.0), 0.86) * rays + 2.2 * (smoothed(vec2(q * rays * 0.3 + seed * 3.0, r * 4.0 + seed)) - 0.5) * smoothstep(0.0, 0.25, r);
  float wide = rays / across;
  float ray = combed(k, wide, vOne * 5 + int(uSheen.w) * 3, 2.8);
  // Threads: finer than what lies between them, where there's room for that.
  float line = pow(ray, mix(6.0, 2.5, smoothstep(0.12, 0.34, wide)));
  // Folds: soft bands that run along it, and drift.
  float fold = smoothed(vec2(k * 0.16 + seed * 5.0, r * 2.4 + seed - uFlow.z)) - 0.5;
  float lit = smoothstep(0.02, 0.4, fold);
  float hem = exp(-edge0 * edge0 / (1.0 + 0.00016 * across * across)) * (1.0 - 0.45 * r);
  // Dense at the body, thin as glass further out; the ends fray, some rays further out than others.
  float dense = 1.0 - smoothstep(0.0, 0.5, r);
  float a = 0.13 + 0.66 * dense * dense + (0.55 * line + 0.7 * hem + 0.32 * lit) * (1.0 - 0.45 * r);
  float end = 1.0 - 0.16 * pick(ivec2(int(floor(k)) + 40, vOne * 7 + 3));
  a *= (1.0 - smoothstep(end - 0.35, end, r) * (1.0 - 0.35 * line * smoothstep(1.0, 0.9, r))) * smoothstep(1.0, 0.93, r);
  // The light down the fish's back goes on along the tail's middle strand, which lies on top.
  float mid = (q - 0.5) * across / max(0.8, 0.02 * across);
  float rib = vOne == 6 ? exp(-mid * mid) * (1.0 - smoothstep(0.25, 0.95, r)) * uRib : 0.0;
  a = clamp(max(a * uCloth.w, 0.9 * rib), 0.0, 1.0);
  vec3 c = mix(uKoi[int(uCloth.x)], uKoi[int(uCloth.y)], smoothstep(0.05, 0.75, r + 0.25 * fold));
  if (uSheen.z > 0.0) c = mix(c, played(uKoi[int(uSheen.x)], uKoi[int(uSheen.y)], vec2(r * 3.0 + seed * 0.37, k * 0.13)), uSheen.z);
  c = tone(c, -0.06 + 0.42 * fold + 0.06 * dense + 0.2 * (ray - 0.5) * uBold);
  c = mix(c, uKoi[int(uCloth.z)], clamp((0.5 * line + 0.8 * hem + 0.4 * lit * (0.3 + 0.7 * dense)) * mix(1.0, uBold, 0.4), 0.0, 1.0) * 0.9 * (1.0 - 0.25 * r));
  c = mix(c, uKoi[int(uCloth.z)], rib);
  // A little of what's behind shines through even where it covers.
  ink = vec4(c, 0.9) * a * cover;
}`;

  // Fins cut to measure (`fins.sheets`): one piece of cloth for each, between the two edges that
  // pondSheets gave it.
  const SHEET_VERTEX = `${HEAD}
layout(location = 0) in vec2 aAt;
uniform vec2 uSize;
uniform vec4 uEdges[182];
// The first sheet that's drawn.
uniform int uFrom;
out vec2 vAt;
// How many pixels it is across its rays here, and along them from start to end.
out vec2 vWide;
flat out int vOne;

vec2 point(int edge, int i) {
  int n = ((uFrom + gl_InstanceID) * 2 + edge) * 13 + clamp(i, 0, 12);
  vec4 two = uEdges[n >> 1];
  return (n & 1) == 0 ? two.xy : two.zw;
}

// A smooth curve through an edge's points, and which way it goes there.
vec2 along(int edge, float r, out vec2 way) {
  float s = r * 12.0;
  int i = clamp(int(floor(s)), 0, 11);
  float f = s - float(i);
  vec2 b = point(edge, i), c = point(edge, i + 1);
  vec2 a = i > 0 ? point(edge, i - 1) : 2.0 * b - c;
  vec2 d = i < 11 ? point(edge, i + 2) : 2.0 * c - b;
  vec2 k1 = c - a, k2 = 2.0 * a - 5.0 * b + 4.0 * c - d, k3 = 3.0 * b - a - 3.0 * c + d;
  way = 6.0 * (k1 + f * (2.0 * k2 + 3.0 * f * k3));
  return b + 0.5 * f * (k1 + f * (k2 + f * k3));
}

void main() {
  vec2 wa, wb;
  vec2 a = along(0, aAt.y, wa), b = along(1, aAt.y, wb);
  vec2 way = mix(wa, wb, aAt.x), over = b - a;
  float far = max(length(way), 0.01), wide = abs(over.x * way.y - over.y * way.x) / far;
  // (A pixel more on every side, for its soft edge.)
  vec2 q = vec2((aAt.x - 0.5) * (1.0 + 2.0 / max(wide, 2.0)) + 0.5, aAt.y);
  vAt = q;
  vWide = vec2(wide, far);
  vOne = uFrom + gl_InstanceID;
  vec2 at = mix(a, b, q.x);
  gl_Position = vec4(at.x / uSize.x * 2.0 - 1.0, 1.0 - at.y / uSize.y * 2.0, 0.0, 1.0);
}`;

  const SHEET_SHADER = `${HEAD}
uniform vec4 uCuts[14];
uniform vec4 uWeaves[14];
uniform vec4 uInks[14];
uniform vec4 uStreaks[14];
uniform vec4 uCloth;
uniform vec4 uHem;
uniform vec3 uKoi[9];
uniform vec4 uFlow;
uniform float uBold;
// The body's greatest width in pixels.
uniform float uWidth;
uniform vec4 uSheen;
in vec2 vAt;
in vec2 vWide;
flat in int vOne;
out vec4 ink;
${VALUES}
${SKIN}

// How far out the cloth ends at q: hollowed out, with teeth, and torn.
float ends(float q, float rays) {
  vec4 cut = uCuts[vOne];
  q = clamp(q, 0.0, 1.0);
  float inner = smoothstep(0.0, 0.09, q) * smoothstep(1.0, 0.94, q);
  float e = 1.0 - cut.x * pow(4.0 * q * (1.0 - q), 0.6);
  if (cut.y > 0.0) {
    float x = q * cut.y + 0.22 * sin(q * 9.0 + uWeaves[vOne].y), s = abs(sin(3.14159 * x));
    e -= abs(cut.z) * inner * (cut.z > 0.0 ? pow(s, 0.75) : 1.0 - pow(s, 0.45)) * (0.6 + 0.8 * pick(ivec2(int(floor(cut.z > 0.0 ? x : x + 0.5)), vOne + 90)));
  }
  return e - cut.w * inner * smoothstep(0.3, 0.7, smoothed(vec2(q * rays * 0.8, float(vOne) * 7.0 + 60.5)));
}

void main() {
  vec4 weave = uWeaves[vOne], inks = uInks[vOne], streak = uStreaks[vOne];
  float q = vAt.x, r = vAt.y, across = max(vWide.x, 0.01), rays = weave.x, seed = weave.y;
  // How many pixels inside its edge this is: its two sides, and its end.
  float e = ends(q, rays), slope = (ends(q + 0.004, rays) - ends(q - 0.004, rays)) * 125.0 * vWide.y / across;
  float end0 = (e - r) * vWide.y / sqrt(1.0 + slope * slope);
  float in0 = min(min(q, 1.0 - q) * across, end0);
  if (in0 < -0.6) { ink = vec4(0.0); return; }
  float cover = clamp(in0 + 0.5, 0.0, 1.0) * min(1.0, across * 0.7) * smoothstep(-0.02, 0.14, r * vWide.y / uWidth);
  // Its rays: each wavers a little, and they're in loose bundles. As many as there's room for.
  float loose = smoothstep(0.0, 0.3, r);
  float k = q * rays + (2.2 * (smoothed(vec2(q * rays * 0.22 + seed * 3.0, r * 3.0 + seed)) - 0.5) + 0.9 * (smoothed(vec2(q * rays * 0.85 + seed, r * 1.5 + 40.0)) - 0.5)) * loose;
  float wide = rays / across;
  float ray = combed(k, wide, vOne * 5 + 11, 2.8);
  float line = pow(ray, mix(6.0, 2.2, smoothstep(0.12, 0.34, wide)) * (1.0 - 0.4 * uHem.w));
  // How lucky each is, by which one it is of those that combed leaves here.
  float level = clamp(log2(max(wide, 1e-4) / 0.33), 0.0, 2.8), few = exp2(-floor(level));
  float luck = mix(pick(ivec2(int(floor(k * few)) + 20, vOne * 3 + 7)), pick(ivec2(int(floor(k * few * 0.5)) + 20, vOne * 3 + 7)), smoothstep(0.2, 0.8, fract(level)));
  float bold0 = smoothstep(0.74, 0.92, luck);
  bold0 = mix(bold0, 0.4 + 0.3 * bold0, uHem.w);
  // No two alike, and none the same all along; and finer ones that cross them here and there.
  line *= mix(0.25, 0.7, uHem.w) + mix(0.75, 0.3, uHem.w) * max(bold0, smoothstep(0.1, 0.8, 0.6 * luck + 0.6 * smoothed(vec2(luck * 97.0 + seed, r * 7.0))));
  float weft = combed(q * rays * 0.8 + 3.5 * (smoothed(vec2(q * rays * 0.12 + seed * 5.0 + 20.0, r * 4.5)) - 0.5) * loose, wide * 0.8, vOne * 5 + 50, 2.8);
  line = max(line, 0.55 * loose * pow(weft, mix(9.0, 4.0, smoothstep(0.12, 0.34, wide))));
  // Folds: soft bands of light that run along it, and drift.
  float fold = smoothed(vec2(k * 0.13 + seed * 5.0, r * 2.2 + seed - uFlow.z)) - 0.5;
  float lit = smoothstep(0.05, 0.4, fold);
  float hemmed = max(0.7, 0.008 * uWidth);
  float hem = smoothstep(hemmed * 2.0, hemmed * 0.6, in0) * uHem.y * (1.0 - 0.3 * r);
  float thin = weave.z;
  float film = mix(uCloth.x, uCloth.z, smoothstep(0.0, uCloth.y, r + 0.1 * fold)) * thin * (1.0 + 0.7 * fold);
  float threads = line * uCloth.w * (0.35 + 0.95 * bold0) * mix(1.0, 0.55, r) * mix(1.0, thin, 0.6);
  film = clamp(max(film, weave.w * smoothstep(1.0, 0.5, r)), 0.0, 1.0);
  vec3 root = uKoi[int(inks.x)], tip = uKoi[int(inks.y)], thread = mix(uKoi[int(inks.z)], uKoi[int(uHem.x)], 0.55 * bold0);
  vec3 c = mix(root, tip, smoothstep(0.05, 0.8, r + 0.3 * fold));
  // Where its rays are picked out in another ink.
  float on = streak.w * smoothstep(streak.x - 0.05, streak.x + 0.08, q) * smoothstep(streak.y + 0.05, streak.y - 0.08, q) * smoothstep(streak.z, streak.z * 0.35, r);
  if (uSheen.z > 0.0) {
    // (Mother of pearl: along the rays, in streaks.)
    vec3 play = played(uKoi[int(uSheen.x)], uKoi[int(uSheen.y)], vec2(k * 0.12 + seed, r * 1.5));
    float much = uSheen.z * smoothstep(0.1, 0.45, r + 0.5 * fold) * (1.0 - 0.6 * on);
    c = mix(c, play, much);
    thread = mix(thread, play, 0.5 * much);
  }
  // Between the rays it lies deeper, on a fold it's lighter.
  c *= 1.0 + (0.5 * fold - 0.36 * (1.0 - line) * smoothstep(1.1, 0.4, wide)) * mix(1.0, uBold, 0.5) * (1.0 - weave.w);
  if (streak.w > 0.0) {
    vec3 own = uKoi[int(inks.w)];
    c = mix(c, own, on * 0.7 * smoothstep(0.75 * streak.z, 0.0, r));
    thread = mix(thread, own * (0.9 + 0.35 * bold0), on * smoothstep(0.25, 0.6, luck));
    float picked = on * pow(ray, 1.6) * smoothstep(0.45, 0.6, luck);
    threads = max(threads, picked);
    line = max(line, picked);
  }
  c = mix(c, thread, clamp(line * (0.45 + 0.6 * bold0) + 0.24 * lit * (1.0 - 0.6 * r), 0.0, 1.0) * 0.85 * (1.0 - weave.w));
  c *= 1.0 + 0.25 * line * bold0;
  float a = film + (1.0 - film) * clamp(threads + 0.16 * lit * thin * (1.0 - 0.5 * r), 0.0, 1.0);
  // Sparks: here and there a tiny light on a ray, that comes and goes.
  if (uHem.z > 0.0) {
    vec2 cell = vec2(q * across, r * vWide.y) / (0.11 * uWidth), f = fract(cell) - 0.5;
    ivec2 id = ivec2(floor(cell)) + vOne * 31;
    float lucky = pick(id), size = max(0.6, 0.006 * uWidth) / (0.11 * uWidth);
    float glint = step(1.0 - 0.3 * uHem.z, lucky) * smoothstep(size * 1.8, size * 0.5, length(f - 0.6 * (vec2(pick(id + 77), pick(id + 141)) - 0.5)));
    glint *= smoothstep(0.35, 0.6, r) * smoothstep(0.3, 0.75, smoothed(vec2(uFlow.w * 3.0 + lucky * 91.0, lucky * 57.0)));
    c = mix(c, uKoi[0], glint);
    a = max(a, glint);
  }
  c = mix(c, uKoi[int(uHem.x)], hem);
  a = max(a, hem * mix(0.95, 0.75, r) * mix(1.0, thin, 0.35));
  ink = vec4(clamp(c, 0.0, 1.0), 0.94) * clamp(a, 0.0, 1.0) * cover;
}`;

  // What floats on the pond: lily pads, lotuses, loose petals and ripples, each on a square.
  const FLOAT_VERTEX = `${HEAD}
layout(location = 0) in vec4 aPlace;
layout(location = 1) in vec4 aKind;
uniform vec2 uSize;
out vec2 vAt;
flat out vec4 vKind;
flat out float vPixel;
flat out vec2 vSun;

void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  float r = aPlace.z + aKind.w + 1.5;
  vAt = corner * r / aPlace.z;
  vKind = aKind;
  vPixel = 1.0 / aPlace.z;
  float c = cos(aPlace.w), s = sin(aPlace.w);
  vSun = vec2(-0.66 * c - 0.75 * s, 0.66 * s - 0.75 * c);
  vec2 p = aPlace.xy + mat2(c, s, -s, c) * corner * r;
  gl_Position = vec4(p.x / uSize.x * 2.0 - 1.0, 1.0 - p.y / uSize.y * 2.0, 0.0, 1.0);
}`;

  // (more, its: further kinds, and the uniforms they take: see GARDEN_KINDS.)
  const floatShader = (more = "", its = "") => `${HEAD}
uniform vec3 uPads[7];
uniform vec3 uPetals[4];
uniform vec3 uWater[4];
uniform vec4 uShade;${its}
in vec2 vAt;
flat in vec4 vKind;
flat in float vPixel;
flat in vec2 vSun;
out vec4 ink;
${VALUES}
const float TURN = 6.2831853;

// How far inside a pad: round, with a wedge cut out from its middle.
float leaf(vec2 p) {
  float a = atan(p.y, p.x);
  float d = 1.0 - 0.007 * sin(a * 7.0 + vKind.y) - 0.005 * sin(a * 13.0) - length(p);
  float m = a - 0.14;
  float cut = p.x > 0.0 ? sin(abs(m) - 0.16) * length(p) : 1.0;
  return min(d, cut);
}

// A petal along x, this long and wide: how far inside it, across.
float petal(vec2 p, float long0, float wide) {
  float u = p.x / long0;
  if (u <= 0.0 || u >= 1.0) return -1.0;
  return wide * 0.86 * pow(sin(3.14159 * pow(u, 1.12)), 0.72) * (1.0 - 0.25 * u * u) - abs(p.y);
}

vec4 over(vec4 a, vec4 b) { return b + a * (1.0 - b.a); }

void main() {
  int kind = int(vKind.x + 0.5);
  vec2 p = vAt;
  float r = length(p);
  if (kind == 0) {
    float soft = vKind.w * vPixel;
    float d = vKind.y > 0.5 ? leaf(p) : 1.0 - r;
    ink = vec4(uShade.rgb, 1.0) * uShade.a * smoothstep(-soft, soft, d) * vKind.z;
  } else if (kind == 1) {
    float d = leaf(p);
    float a = clamp(0.5 + d / vPixel, 0.0, 1.0);
    int shade = int(vKind.y) % 3;
    float turn = atan(p.y, p.x);
    vec3 c = mix(uPads[shade * 2], uPads[shade * 2 + 1], smoothstep(0.0, 1.0, r));
    // Veins from the middle out, each forking once on its way.
    float n = (turn - 0.14) / TURN * 14.0;
    float w = max(vPixel, 0.011 * (1.15 - r));
    float off = abs(fract(n) - 0.5) / 14.0 * TURN;
    float vein = smoothstep(w * 1.6, w * 0.4, abs(off - max(0.0, r - 0.5) * 0.24) * r) * smoothstep(0.99, 0.8, r);
    // The leaf rises a little between them, and is mottled.
    float puff = cos((fract(n) - 0.5) * TURN) * smoothstep(0.1, 0.8, r);
    c *= 1.0 - 0.07 * puff + 0.13 * (smoothed(p * 5.0 + vKind.y * 11.0) - 0.5) + 0.1 * dot(p, vSun);
    c = mix(c, uPads[6], 0.4 * vein * min(1.0, 0.02 / vPixel));
    // A turned up edge.
    float edge = d / max(0.022, vPixel * 1.4);
    c = mix(c, uPads[6], 0.62 * smoothstep(1.3, 0.5, edge));
    c *= 1.0 - 0.13 * smoothstep(5.0, 1.5, edge) * smoothstep(0.9, 1.5, edge);
    ink = vec4(c, 1.0) * a * vKind.z;
  } else if (kind == 2) {
    vec4 all = vec4(0.0);
    for (int i = 0; i < 4; i++) {
      float many = i == 0 ? 10.0 : i == 1 ? 9.0 : i == 2 ? 7.0 : 5.0;
      float long0 = i == 0 ? 1.0 : i == 1 ? 0.8 : i == 2 ? 0.58 : 0.38;
      float wide = long0 * (i == 0 ? 0.3 : 0.36);
      float a = atan(p.y, p.x) / TURN * many + float(i) * 0.37;
      // The three that can reach here, each over the one before it.
      for (int j = -1; j <= 1; j++) {
        float off = (a - floor(a + 0.5) - float(j)) / many * TURN;
        vec2 q = vec2(cos(off), sin(off)) * r;
        float d = petal(q, long0, wide);
        float in0 = clamp(0.5 + d / vPixel, 0.0, 1.0);
        if (in0 <= 0.0 || q.x <= 0.0) continue;
        float u = q.x / long0;
        vec3 c = mix(uPetals[min(3, i + (i > 1 ? 1 : 0))], uPetals[max(0, i - 1)], smoothstep(0.35, 1.0, u));
        c = mix(c, uPetals[3], 0.3 * exp(-abs(q.y) / wide * 9.0) * (1.0 - u));
        float line = 0.5 + 0.5 * cos(q.y / wide * 17.0 / (0.3 + u));
        c *= 1.0 - 0.07 * line * smoothstep(3.0, 1.0, vPixel * 60.0) - 0.1 * smoothstep(0.5, 0.0, u);
        c = mix(c, uPetals[0], 0.5 * smoothstep(max(0.022, vPixel * 1.3), 0.0, d));
        all = over(all, vec4(c, 1.0) * in0);
      }
      // The ring inside throws a little shade on this one.
      float next = i == 0 ? 0.8 : i == 1 ? 0.58 : 0.38;
      if (i < 3) all.rgb *= 1.0 - 0.22 * smoothstep(next * 1.15, next * 0.7, r);
    }
    vec3 heart = mix(vec3(0.89, 0.58, 0.1), vec3(1.0, 0.83, 0.36), smoothstep(0.17, 0.04, r));
    float grain = smoothstep(0.045, 0.02, length(fract(p * 14.0) - 0.5) * 0.09);
    heart = mix(heart, vec3(0.75, 0.42, 0.06), 0.5 * grain * smoothstep(0.03, 0.01, vPixel));
    ink = over(all, vec4(heart, 1.0) * clamp(0.5 + (0.155 - r) / vPixel, 0.0, 1.0));
  } else if (kind == 3) {
    vec2 q = vec2((p.x + 0.85) / 1.7, p.y / 1.7);
    float a = clamp(0.5 + petal(q, 1.0, 0.4) * 1.7 / vPixel, 0.0, 1.0) * step(0.0, q.x) * step(q.x, 1.0);
    vec3 c = mix(uPetals[2], uPetals[1], vKind.y > 0.5 ? smoothstep(0.1, 1.0, q.x) : 0.4 * q.x);
    c *= 1.0 - 0.14 * exp(-abs(q.y) * 30.0);
    ink = vec4(c, 1.0) * a * vKind.z;
  } else if (kind == 13) {
    // A flake of food: a thin crumpled chip, no two alike, from cream to a pale rust.
    float own = fract(vKind.y * 7.31), a = atan(p.y, p.x);
    float d = 0.84 - 0.09 * sin(a * 3.0 + vKind.y * 20.0) - 0.06 * sin(a * 5.0 + vKind.y * 47.0) - length(p * vec2(1.0, 1.0 + 0.45 * own));
    vec3 c = mix(vec3(0.98, 0.9, 0.7), vec3(0.93, 0.68, 0.42), vKind.y);
    c *= 0.92 + 0.16 * dot(p, vSun) + 0.12 * smoothstep(-0.1, 0.1, p.y - 0.4 * p.x + 0.3 * own - 0.15);
    ink = vec4(min(c, 1.0), 1.0) * clamp(0.5 + d / vPixel, 0.0, 1.0) * vKind.z;${more}
  } else {
    // A ripple: one soft swell in an arc on the side the tail pushed to, not quite round, with
    // light on the slope that faces it and shade on the other. vKind.y: how wide the swell is.
    // (Its turn, which vSun goes by, makes every one different.)
    float turn = atan(p.y, p.x), crest = vKind.y * vPixel;
    float uneven = 0.022 * sin(turn * 3.0 + vSun.x * 9.0) + 0.012 * sin(turn * 5.0 + vSun.y * 11.0);
    float d = (r - 1.0 + 1.5 * crest + uneven * (1.0 - crest)) / crest;
    float on = smoothstep(0.1, 1.0, cos(turn)) * exp(-1.7 * d * d) * smoothstep(1.0, 1.0 - 0.6 * crest, r) * smoothstep(0.0, 0.3, r) * vKind.z;
    float slope = dot(p / max(r, 0.001), vSun);
    float lit = on * (0.45 * cos(d * TURN) + 0.75 * slope * sin(d * TURN));
    ink = vec4(uWater[3] * max(lit, 0.0) * 0.6 + uShade.rgb * max(-lit, 0.0) * 0.7, max(lit, 0.0) * 0.6 + max(-lit, 0.0) * 0.7);
  }
}`;
  const FLOAT_SHADER = floatShader();
  // More kinds of things that float, for the presets that have them.
  const GARDEN_KINDS = `
  } else if (kind >= 5) {
    int which0 = int(vKind.y);
    float own = fract(vKind.y), soft = max(vPixel, vKind.w * vPixel * 2.0);
    vec3 base = uGarden[which0];
    if (kind == 5) {
      // A ginkgo's leaf: a fan from its stem at -x, waved along its edge, with a cleft in it.
      vec2 q = p - vec2(-0.34, 0.0);
      float l = length(q), a = atan(q.y, q.x), cleft = (a - 0.06) / 0.045;
      float reach = 1.16 + 0.014 * sin(a * 13.0 + own * 40.0) + 0.012 * abs(sin(a * 15.0 + own * 9.0)) - 0.5 * exp(-cleft * cleft) - 0.13 * pow(abs(a) / 1.05, 4.0);
      float fan = min(reach - l, (1.12 - 0.25 * smoothstep(0.5, 0.0, l) - abs(a)) * l);
      float stem = min(0.016 + 0.012 * smoothstep(-0.35, -0.95, p.x) - abs(p.y - 0.1 * (p.x + 0.34) * (p.x + 0.34)), min(-0.3 - p.x, p.x + 0.97));
      // (Its veins fork on their way out, so there are twice as many at its edge.)
      float veins = pow(0.5 + 0.5 * cos(a * 44.0 + 0.6 * sin(l * 9.0)), 0.6) * mix(1.0, 0.55 + 0.45 * cos(a * 88.0), smoothstep(0.4, 0.8, l));
      vec3 c = base * (0.74 + 0.26 * smoothstep(0.1, 1.1, l) + 0.34 * (veins - 0.5) * smoothstep(0.03, 0.012, vPixel) + 0.3 * (smoothed(q * 4.0 + own * 60.0) - 0.5) + 0.16 * dot(p, vSun));
      c = mix(c, base * 1.25 + 0.06, 0.6 * smoothstep(0.03 + vPixel, 0.006, abs(fan)) * step(0.0, fan));
      ink = vec4(min(c, 1.0), 1.0) * smoothstep(-soft, soft, max(fan, stem)) * vKind.z;
    } else if (kind == 6) {
      // A maple's, off the owner's picture: eight pointed lobes with fine teeth, two along x the
      // longest, small ones round the stem; some lie the other way up.
      vec2 q = p - vec2(-0.2, 0.0);
      if (own > 0.45) q.y = -q.y;
      float d = -1.0, rib = 1.0, vein = 1.0, side = 0.0;
      for (int i = 0; i < 8; i++) {
        vec2 lobe = MAPLE[i], way = vec2(cos(lobe.x), sin(lobe.x)), e = vec2(dot(q, way), dot(q, vec2(-way.y, way.x)));
        float u = e.x / lobe.y, off = abs(e.y);
        if (u <= 0.0) continue;
        float wide = lobe.y * 0.19 * pow(sin(3.14159 * pow(min(u, 1.0), 0.78)), 0.95) * (1.0 - 0.13 * fract(u * 15.0) * smoothstep(0.3, 0.5, u));
        // (Past a lobe's tip there's nothing, or a hair would run on from it.)
        float in0 = wide - off - max(0.0, e.x - lobe.y);
        if (in0 > d) { d = in0; rib = off + 0.5 * step(0.93, u); vein = abs(fract(u * 8.0 - 3.6 * off / lobe.y) - 0.5) * lobe.y / 8.0; side = sign(e.y); }
      }
      float stem = min(0.014 + 0.012 * smoothstep(-0.7, -0.85, p.x) - abs(p.y - 0.12 * (p.x + 0.2)), min(-0.18 - p.x, p.x + 0.87));
      // (A shadow of one has no veins.)
      float close0 = smoothstep(0.035, 0.012, vPixel) * step(vKind.w, 0.01);
      vec3 c = base * (0.9 + 0.22 * (smoothed(q * 5.0 + own * 60.0) - 0.5) + 0.14 * dot(p, vSun) + 0.05 * side + 0.1 * smoothstep(0.75, 0.1, length(q)));
      c *= 1.0 - 0.14 * close0 * smoothstep(0.014 + 0.5 * vPixel, 0.002, vein);
      c = mix(c, base * 1.3 + 0.07, 0.6 * smoothstep(0.012 + vPixel, 0.003, rib) * step(stem, d) * step(vKind.w, 0.01));
      d = max(d, stem);
      ink = vec4(min(c, 1.0), 1.0) * smoothstep(-soft, soft, d) * vKind.z;
    } else if (kind == 7) {
      // A cherry blossom: five petals, each with a notch, pale, deeper towards a dark middle, with fine
      // threads round it. Some are seen from the side.
      p.y /= 1.0 - 0.4 * smoothstep(0.45, 0.9, own);
      r = length(p);
      float a = atan(p.y, p.x) / TURN * 5.0, off = (a - floor(a + 0.5)) / 5.0 * TURN;
      off *= 1.0 + 0.12 * sin(floor(a + 0.5) * 2.3 + own * 30.0);
      vec2 q = vec2(cos(off), abs(sin(off))) * r;
      float d = 0.4 - length((q - vec2(0.56, 0.0)) * vec2(0.95, 1.08));
      d = min(d, length(q - vec2(1.04, 0.0)) - 0.13);
      float gap = q.y * 0.6 - 0.36 * q.x + 0.02;
      vec3 c = mix(base, vec3(1.0), 0.28 * smoothstep(0.25, 0.85, r) + 0.12 * (smoothed(p * 4.0 + own * 60.0) - 0.5) + 0.08 * dot(p, vSun));
      float close0 = smoothstep(0.08, 0.03, vPixel), fan = smoothed(vec2(q.y * 26.0 + own * 40.0, r * 3.0 + floor(a + 0.5) * 7.0)) - 0.5;
      c *= 1.0 - 0.3 * smoothstep(-0.12, 0.02, gap) + 0.14 * fan * close0 * smoothstep(0.2, 0.5, r);
      c = mix(c, vec3(1.0), 0.35 * smoothstep(0.05 + vPixel, 0.0, d));
      vec3 heart = base * vec3(0.58, 0.32, 0.44);
      c = mix(c, heart, 0.85 * smoothstep(0.3, 0.05, r));
      // The threads, each with its dot.
      float n = a * 2.6 + own * 5.0, out0 = 0.32 + 0.16 * pick(ivec2(int(floor(n)) + 40, int(own * 90.0))), side = abs(fract(n) - 0.5) / 13.0 * TURN * r;
      float hair = smoothstep(0.012 + vPixel, 0.004, side) * step(r, out0) * 0.7 + smoothstep(0.04 + 0.5 * vPixel, 0.02, length(vec2(r - out0, side)));
      c = mix(c, heart * 0.85, min(1.0, hair) * close0);
      ink = vec4(clamp(c, 0.0, 1.0), 1.0) * smoothstep(-soft, soft, max(d, 0.2 - r)) * vKind.z;
    } else if (kind == 8) {
      // A piece of twig along x, this long each way, thinner towards its far end. How thick it is
      // comes in place of its softness; without it, a twentieth of its length.
      float thick = vKind.w > 0.0 ? vKind.w * vPixel : 0.05;
      soft = vPixel;
      float d = thick * (1.0 - 0.25 * p.x) * (0.86 + 0.3 * smoothed(vec2(p.x * 9.0 + own * 60.0, 0.5))) - abs(p.y - 0.05 * sin(p.x * 3.0 + own * 9.0) * (1.0 - p.x * p.x));
      d = min(d, thick * 0.8 + 1.0 - abs(p.x));
      vec3 c = base * (0.75 + 0.6 * smoothstep(-thick, thick, p.y * sign(vSun.y)) + 0.3 * (smoothed(p * vec2(18.0, 1.6 / thick) + own * 60.0) - 0.5));
      ink = vec4(min(c, 1.0), 1.0) * smoothstep(-soft, soft, d) * vKind.z;
    } else if (kind == 9) {
      // The full moon on the water: its seas up and to the left, fine pale cracks, a bright rim, and
      // lines that run round near it. Its face stirs a little, for the water isn't quite still.
      float l = length(p), round0 = atan(p.y, p.x);
      vec2 q = p + 0.014 * vec2(sin(p.y * 9.0 + uDrift * 1.3), sin(p.x * 8.0 - uDrift));
      q += 0.1 * vec2(smoothed(q * 3.0 + 40.0), smoothed(q * 3.0 + 80.0)) - 0.05;
      float cloud = smoothed(q * 2.6 + 4.0) * 0.5 + smoothed(q * 5.7 + 9.0) * 0.3 + smoothed(q * 13.0) * 0.2;
      float sea = smoothstep(0.4, 0.62, cloud + 0.16 * smoothstep(0.35, -0.75, q.y + 0.45 * q.x) - 0.1 * smoothstep(0.0, 0.8, q.y + q.x));
      float crack = abs(smoothed(q * 5.0 + 20.0) - 0.5) + 0.5 * abs(smoothed(q * 11.0 + 60.0) - 0.5);
      float lines = smoothed(vec2(l * 46.0, round0 * 1.6 + 9.0));
      vec3 c = base * (1.0 - 0.3 * sea - 0.1 * (smoothed(q * 27.0) - 0.5));
      c = mix(c, base * vec3(0.62, 0.7, 0.72), 0.35 * sea);
      c += base * (0.16 * smoothstep(0.09, 0.0, crack) + 0.22 * (lines - 0.5) * smoothstep(0.62, 0.95, l));
      c = mix(c * (1.0 - 0.16 * l * l), base * 1.02, 0.75 * smoothstep(0.05 + vPixel, 0.0, 1.0 - l));
      ink = vec4(min(c, 1.0), 1.0) * smoothstep(-soft, soft, 1.0 - l) * vKind.z;
    } else if (kind == 12) {
      // A loose cherry petal along x: a pointed oval with a fine grain and a paler edge; some are folded.
      float fold = 0.2 * smoothstep(0.6, 0.9, own), d = petal(vec2(p.x * 0.5 + 0.5, p.y * 0.5), 1.0, 0.36) * 2.0;
      vec3 c = base * (0.86 + 0.24 * (smoothed(vec2(p.x * 3.0 + own * 40.0, p.y * 22.0 / (1.2 - 0.6 * abs(p.x)))) - 0.5) - 0.18 * exp(-abs(p.y - fold) * 14.0) + 0.16 * dot(p, vSun));
      c = mix(c, base * 1.2 + 0.08, 0.7 * smoothstep(0.09 + vPixel, 0.0, d) + 0.6 * step(0.0, p.y - fold) * step(0.1, fold));
      ink = vec4(min(c, 1.0), 1.0) * smoothstep(-soft, soft, d) * vKind.z;
    } else if (kind == 10) {
      // Soft light, or with a dark ink soft shade.
      float l = max(0.0, 1.0 - r);
      ink = vec4(base, 1.0) * l * l * (3.0 - 2.0 * l) * vKind.z;
    } else {
      // A plain small leaf or a loose petal along x, folded down its middle.
      float d = petal(vec2(p.x * 0.5 + 0.5, p.y * 0.5), 1.0, 0.34) * 2.0;
      vec3 c = base * (0.82 + 0.3 * smoothstep(-0.2, 0.2, p.y * vSun.y + p.x * 0.2) - 0.2 * exp(-abs(p.y) * 22.0));
      ink = vec4(min(c, 1.0), 1.0) * smoothstep(-soft, soft, d) * vKind.z;
    }`;
  // (MAPLE: which way each lobe of a maple's leaf points from where they meet, and how long it is.)
  const GARDEN_SHADER = floatShader(GARDEN_KINDS, `
uniform vec3 uGarden[6];
uniform float uDrift;
const vec2 MAPLE[8] = vec2[8](vec2(-0.05, 1.15), vec2(0.65, 1.13), vec2(-0.75, 0.93), vec2(1.43, 0.95), vec2(-1.66, 0.58), vec2(2.04, 0.58), vec2(2.6, 0.33), vec2(-2.15, 0.3));`);

  // The pond's programs, for painter: start and program. A preset's garden and its long fins are
  // made only for a preset that has them.
  const FINE = `${HEAD}#define FINE\n`;
  const PONDS = [["pond", WHOLE, POND_SHADER], ["koi", KOI_VERTEX, KOI_SHADER], ["floats", FLOAT_VERTEX, FLOAT_SHADER], ["garden", FLOAT_VERTEX, GARDEN_SHADER], ["veils", VEIL_VERTEX, VEIL_SHADER],
    // (The same fish painted closer, for the presets whose skins have a `fine`, and fins cut to measure.)
    ["fine", KOI_VERTEX.replace(HEAD, FINE), KOI_SHADER.replace(HEAD, FINE)], ["sheets", SHEET_VERTEX, SHEET_SHADER]];
  const pondProgram = (name) => PONDS.find((one) => one[0] === name);
  const gardenOf = (preset) => (preset.garden && preset.garden.groups ? "garden" : "floats");
  const koiOf = (preset) => ((preset.school || []).some((k) => k.skin.fine) ? "fine" : "koi");
  const pondsOf = (preset) => ["pond", koiOf(preset), gardenOf(preset), ...["veils", "sheets"].filter((name) => (preset.school || []).some((k) => k.fins && (name === "sheets") === !!k.fins.sheets))].map(pondProgram);

  // The artworks' programs, for painter: start and program.
  const ARTWORKS = [["fit", WHOLE, FIT_SHADER], ["picture", WHOLE, PICTURE_SHADER], ["sprites", SPRITE_VERTEX, SPRITE_SHADER]];
  const FILM = ["film", WHOLE, FILM_SHADER];
  // Over how many of its frames a clip comes up over the still, which isn't its first frame to the
  // pixel.
  const FADE = 12;

  // Cells: each of the small drawing's pixels to four levels a channel, as ditherLevel does,
  // and as big as a cell on the screen. The first cell is at the top left.
  const CELL_SHADER = `${HEAD}
uniform sampler2D uSmall;
uniform ivec2 uSize;
uniform int uCell;
out vec4 ink;
const float ORDER[16] = float[16](${BAYER.map((v) => v.toFixed(1)).join(", ")});

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  ivec2 cell = ivec2(at.x, uSize.y - 1 - at.y) / uCell;
  vec3 c = texelFetch(uSmall, ivec2(cell.x, textureSize(uSmall, 0).y - 1 - cell.y), 0).rgb;
  float b = (ORDER[(cell.y & 3) * 4 + (cell.x & 3)] + 0.5) / 16.0;
  ink = vec4(clamp(floor(c * 3.0 + b), 0.0, 3.0) / 3.0, 1.0);
}`;

  // --- drawing with the graphics card ----------------------------------------------------

  // Everything made on one WebGL2 context. Programs are made when they're first needed and
  // kept; textures go as soon as the scene and style shown don't need them. A preview has a
  // painter of its own (its sizes and style differ) that shares the engine's programs: they're
  // what takes long to make.
  function painter(gl, programs, own = true) {
    const clock = own ? gl.getExtension("EXT_disjoint_timer_query_webgl2") : null;
    const parallel = gl.getExtension("KHR_parallel_shader_compile");
    const none = gl.createVertexArray();
    let small = null;
    let fitted = null;
    let fittedFor = "";
    let fittedFrom = null;
    let fittedAt = 0;
    let cloud = null;
    let asked = null;
    let warmed = false;

    gl.disable(gl.DITHER);

    // Hands a program's shaders over to be made, without waiting for them.
    function start(name, vertex, fragment) {
      const made = programs.get(name);
      if (made) return made;
      const p = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        gl.attachShader(p, s);
        gl.deleteShader(s);
      }
      gl.linkProgram(p);
      const out = { p, at: null };
      programs.set(name, out);
      return out;
    }

    function program(name, vertex, fragment) {
      const out = start(name, vertex, fragment);
      if (out.at) return out;
      const { p } = out;
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
        const why = gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join(" ");
        const said = `${name}: ${gl.getProgramInfoLog(p)} ${why}`;
        gl.deleteProgram(p);
        programs.delete(name);
        throw new Error(said);
      }
      const at = {};
      const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < count; i++) {
        const id = gl.getActiveUniform(p, i).name;
        at[id.replace("[0]", "")] = gl.getUniformLocation(p, id);
      }
      out.at = at;
      return out;
    }

    function target(w, h, format = gl.RGBA8) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, frame, w, h };
    }

    function free(t) {
      if (!t) return;
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.frame);
    }

    function whole(p) {
      gl.useProgram(p.p);
      gl.bindVertexArray(none);
    }

    function forget() {
      free(fitted);
      fitted = null;
      fittedFor = "";
      fittedFrom = null;
    }

    // The picture where it's to lie (x, y, width and height), once for each size, place and picture;
    // and the clip's newest frame over it (art.film: its texture and which of its frames that is).
    function fit(art, box, size) {
      const { image, film } = art;
      const n = film ? film.n : 0;
      const key = box.join();
      const kept = fitted && fitted.w === size.w && fitted.h === size.h && fittedFrom === image;
      // The clip's frame that's in it already; -1: none of it can be kept.
      const had = kept && fittedFor === key && fittedAt <= n ? fittedAt : -1;
      if (had === n) return;
      if (!kept) {
        forget();
        fitted = target(size.w, size.h);
        fittedFrom = image;
      }
      fittedFor = key;
      fittedAt = n;
      const lay = (p, tex) => {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        whole(p);
        gl.uniform2f(p.at.uSize, size.w, size.h);
        gl.uniform4f(p.at.uBox, ...box);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      gl.bindFramebuffer(gl.FRAMEBUFFER, fitted.frame);
      gl.viewport(0, 0, size.w, size.h);
      if (had < 0 && n < FADE) lay(program("fit", WHOLE, FIT_SHADER), image);
      if (!n) return;
      // It has come up as far as `was`; so much more of it brings it to where this frame has it.
      const was = Math.min(FADE, Math.max(0, had));
      if (n < FADE) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
        gl.blendColor(0, 0, 0, (n - was) / (FADE - was));
      }
      lay(program(...FILM), film.tex);
      gl.disable(gl.BLEND);
    }

    function drawField(pattern, palette, size, t, smooth) {
      const field = FIELDS[pattern];
      const p = program(pattern, WHOLE, field.shader);
      whole(p);
      gl.uniform2f(p.at.uSize, size.w, size.h);
      if (p.at.uTime) gl.uniform1f(p.at.uTime, t);
      if (palette) gl.uniform3fv(p.at.uRamp, [...palette].reverse().flatMap(rgbOf));
      gl.uniform1f(p.at.uNoise, smooth ? 0.9 / 255 : 0);
      if (field.more) field.more(gl, p.at, size, t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function drawPicture(pic, box, size, t) {
      const p = program("picture", WHOLE, PICTURE_SHADER);
      whole(p);
      gl.bindTexture(gl.TEXTURE_2D, fitted.tex);
      gl.uniform2f(p.at.uSize, size.w, size.h);
      const l = lightAt(pic, box, t, size.k);
      gl.uniform2f(p.at.uTall, box.y, box.h);
      gl.uniform4fv(p.at.uSheen, l.sheen);
      gl.uniform4fv(p.at.uGlow, l.glow);
      gl.uniform3fv(p.at.uGlowInk, l.glowInk);
      gl.uniform4fv(p.at.uRipple, l.ripple);
      gl.uniform2fv(p.at.uRipplePhase, l.ripplePhase);
      gl.uniform3fv(p.at.uSway, l.sway);
      gl.uniform4fv(p.at.uShade, l.shade);
      gl.uniform2fv(p.at.uShadePhase, l.shadePhase);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const q = program("sprites", SPRITE_VERTEX, SPRITE_SHADER);
      if (!cloud) {
        cloud = { vao: gl.createVertexArray(), buffer: gl.createBuffer(), data: new Float32Array(MOST_SPRITES * SPRITE) };
        gl.bindVertexArray(cloud.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, cloud.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, cloud.data.byteLength, gl.DYNAMIC_DRAW);
        for (const slot of [0, 1]) {
          gl.enableVertexAttribArray(slot);
          gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, SPRITE * 4, slot * 16);
          gl.vertexAttribDivisor(slot, 1);
        }
      }
      const count = sprites(pic, box, t, size.k, size.h, cloud.data);
      gl.useProgram(q.p);
      gl.bindVertexArray(cloud.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, cloud.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, cloud.data, 0, count * SPRITE);
      gl.uniform2f(q.at.uSize, size.w, size.h);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      gl.disable(gl.BLEND);
    }

    // The pond: the water, the fish and what floats on it. The meshes are kept with the
    // programs, for the previews draw with them too; the arrays are filled anew every frame.
    function pondParts() {
      const made = programs.get("pond parts");
      if (made) return made;
      const mesh = koiPond.mesh();
      const fish = { vao: gl.createVertexArray(), buffer: gl.createBuffer() };
      gl.bindVertexArray(fish.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, fish.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, koiPond.CORNER * 4, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, koiPond.CORNER * 4, 16);
      const floats = { vao: gl.createVertexArray(), buffer: gl.createBuffer(), data: new Float32Array(koiPond.MOST_FLOATS * koiPond.FLOATS) };
      gl.bindVertexArray(floats.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, floats.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, floats.data.byteLength, gl.DYNAMIC_DRAW);
      for (const slot of [0, 1]) {
        gl.enableVertexAttribArray(slot);
        gl.vertexAttribDivisor(slot, 1);
      }
      // Where in the mesh a fish starts whose fins are drawn as veils (its short ones come first),
      // and where one ends that has no fin along its back.
      const all = mesh.length / koiPond.CORNER;
      const partAt = (from) => { let n = 0; while (n < all && mesh[n * koiPond.CORNER] < from) n += 1; return n; };
      const corners = partAt(14);
      const out = {
        fish, floats, veils: null, all, corners, bare: partAt(8), body: partAt(10), noBack: partAt(11), cloth: 0,
        spines: new Float32Array(koiPond.FISH * koiPond.SPINE * 2),
        poses: new Float32Array(koiPond.FISH * koiPond.POSE),
        paths: new Float32Array(koiPond.VEILS.length * koiPond.PATH * 2),
        strands: new Float32Array(koiPond.VEILS.length * 4),
        edges: Array.from({ length: koiPond.FISH }, () => new Float32Array(koiPond.SHEETS * 2 * koiPond.EDGE * 2)),
        flow: new Float32Array(koiPond.DRIFT.length),
        skins: new Map(),
        drop() {
          for (const one of [fish, floats, out.veils]) {
            if (!one) continue;
            gl.deleteVertexArray(one.vao);
            gl.deleteBuffer(one.buffer);
          }
        },
      };
      programs.set("pond parts", out);
      return out;
    }

    // The mesh of a strand of a long fin, across it and along it, from the first fish that has some.
    function veilMesh(at) {
      if (at.veils) return at.veils;
      const strand = [];
      const [across, along] = [8, 60];
      for (let i = 0; i < across; i++) {
        for (let j = 0; j < along; j++) {
          const [a, b, c, d] = [[i, j], [i, j + 1], [i + 1, j], [i + 1, j + 1]].map(([q, r]) => [q / across, r / along]);
          strand.push(...a, ...b, ...c, ...c, ...b, ...d);
        }
      }
      at.cloth = strand.length / 2;
      at.veils = { vao: gl.createVertexArray(), buffer: gl.createBuffer() };
      gl.bindVertexArray(at.veils.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, at.veils.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(strand), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      return at.veils;
    }

    // What floats, from one number to another.
    function drawFloats(at, from, to) {
      if (to <= from) return;
      gl.bindVertexArray(at.floats.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, at.floats.buffer);
      for (const slot of [0, 1]) gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, koiPond.FLOATS * 4, (from * koiPond.FLOATS + slot * 4) * 4);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, to - from);
    }

    function drawPond(opts, size, smooth) {
      const preset = presetOf(opts);
      const pond = koiPond.now(preset);
      const { t } = pond;
      const ink = koiPond.inks(paletteOf(opts), preset);
      const at = pondParts();
      if (!at.skins.has(preset)) at.skins.set(preset, koiPond.skins(preset));
      const skins = at.skins.get(preset);
      koiPond.pose(pond, size.w, size.h, at.spines, at.poses);
      koiPond.flow(t, at.flow);

      const water = program(...pondProgram("pond"));
      whole(water);
      gl.uniform2f(water.at.uSize, size.w, size.h);
      gl.uniform3fv(water.at.uWater, ink.water);
      gl.uniform3fv(water.at.uPool, preset.pool || [0.54, 0.46, 1]);
      gl.uniform4fv(water.at.uFlow, at.flow);
      gl.uniform1f(water.at.uNoise, smooth ? 0.9 / 255 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const count = koiPond.floats(pond, size.w, size.h, at.floats.data, preset, !SPEED[opts.motion]);
      const { under } = koiPond.floats;
      gl.bindBuffer(gl.ARRAY_BUFFER, at.floats.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, at.floats.data, 0, count * koiPond.FLOATS);
      const float = program(...pondProgram(gardenOf(preset)));
      gl.useProgram(float.p);
      gl.uniform2f(float.at.uSize, size.w, size.h);
      gl.uniform3fv(float.at.uWater, ink.water);
      gl.uniform4fv(float.at.uShade, ink.shade);
      gl.uniform3fv(float.at.uPads, ink.pads);
      gl.uniform3fv(float.at.uPetals, ink.petals);
      if (float.at.uGarden) gl.uniform3fv(float.at.uGarden, ink.garden);
      // (Both waves it's in are round again after this long.)
      if (float.at.uDrift) gl.uniform1f(float.at.uDrift, t % (20 * Math.PI));
      drawFloats(at, 0, under);

      const koi = program(...pondProgram(koiOf(preset)));
      gl.useProgram(koi.p);
      gl.uniform2f(koi.at.uSize, size.w, size.h);
      gl.uniform4fv(koi.at.uSpine, at.spines);
      gl.uniform4fv(koi.at.uPose, at.poses);
      gl.uniform4fv(koi.at.uFlow, at.flow);
      gl.uniform4fv(koi.at.uShade, ink.shade);
      gl.uniform3fv(koi.at.uWater, ink.water);
      gl.uniform3fv(koi.at.uKoi, ink.koi);
      gl.uniform4fv(koi.at.uPatches, skins.patches);
      gl.uniform1iv(koi.at.uBody, skins.bodies);
      gl.uniform4fv(koi.at.uRim, skins.rims);
      gl.uniform4fv(koi.at.uSheen, skins.sheens);
      gl.uniform4fv(koi.at.uShape, skins.shapes);
      gl.uniform1f(koi.at.uBold, smooth ? 1 : 1.6);
      if (preset.school) drawSchool(at, koi, preset.school, pond, ink, skins, size, smooth);
      else {
        gl.uniform1i(koi.at.uFirst, 0);
        gl.bindVertexArray(at.fish.vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, at.corners, pond.fish.length * 2);
      }

      gl.useProgram(float.p);
      drawFloats(at, under, count);
      gl.disable(gl.BLEND);
    }

    // A preset's own fish: first all their long fins, then one after another its shadow, itself and the
    // fins along its back. (So no tail lies over another fish.)
    function drawSchool(at, koi, school, pond, ink, skins, size, smooth) {
      school.forEach((one, n) => {
        const { fins } = one;
        if (fins && fins.sheets) drawSheets(at, one, n, pond, ink, skins, size, smooth);
        else if (fins) {
          koiPond.veils(pond, size.w, size.h, n, fins, at.spines, at.paths, at.strands);
          const veil = program(...pondProgram("veils"));
          gl.useProgram(veil.p);
          gl.uniform2f(veil.at.uSize, size.w, size.h);
          gl.uniform4fv(veil.at.uPaths, at.paths);
          gl.uniform4fv(veil.at.uStrands, at.strands);
          gl.uniform3fv(veil.at.uKoi, ink.koi);
          gl.uniform4fv(veil.at.uFlow, at.flow);
          gl.uniform1f(veil.at.uBold, smooth ? 1 : 1.6);
          const { root = one.skin.body, tip = root, ray = tip, thick = 1 } = fins;
          gl.uniform4f(veil.at.uCloth, root, tip, ray, thick);
          gl.uniform1f(veil.at.uRib, Math.min(1, skins.shapes[n * 4 + 3]));
          gl.uniform4f(veil.at.uSheen, skins.sheens[n * 4], skins.sheens[n * 4 + 1], skins.sheens[n * 4 + 2], n);
          gl.bindVertexArray(veilMesh(at).vao);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, at.cloth, koiPond.VEILS.length);
        }
      });
      school.forEach((one, n) => {
        const { fins } = one;
        gl.useProgram(koi.p);
        if (skins.fine[n]) {
          gl.uniform4fv(koi.at.uFine, skins.fine[n]);
          gl.uniform4fv(koi.at.uMarks, skins.marks[n]);
        }
        const from = one.skin.fine && fins ? at.body : fins ? at.bare : 0;
        gl.uniform1i(koi.at.uFirst, n);
        gl.bindVertexArray(at.fish.vao);
        // (One that's painted closer has its barbels first, from the end of the mesh.)
        if (from === at.body) gl.drawArraysInstanced(gl.TRIANGLES, at.corners, at.all - at.corners, 2);
        gl.drawArraysInstanced(gl.TRIANGLES, from, (fins && fins.back === false ? at.noBack : at.corners) - from, 2);
        if (fins && fins.sheets && koiPond.sheetsOf(fins, one.skin.body).under < fins.sheets.length) drawSheets(at, one, n, pond, ink, skins, size, smooth, true);
      });
    }

    // The sheets of one fish's fins: those under the bodies, or (back) those over its own.
    function drawSheets(at, { fins, skin }, n, pond, ink, skins, size, smooth, back = false) {
      if (!back) koiPond.sheets(pond, size.w, size.h, n, fins, at.spines, at.edges[n]);
      const own = koiPond.sheetsOf(fins, skin.body);
      const cloth = program(...pondProgram("sheets"));
      gl.useProgram(cloth.p);
      gl.uniform2f(cloth.at.uSize, size.w, size.h);
      gl.uniform4fv(cloth.at.uEdges, at.edges[n]);
      gl.uniform4fv(cloth.at.uCuts, own.cuts);
      gl.uniform4fv(cloth.at.uWeaves, own.weaves);
      gl.uniform4fv(cloth.at.uInks, own.inks);
      gl.uniform4fv(cloth.at.uStreaks, own.streaks);
      gl.uniform4fv(cloth.at.uCloth, own.cloth);
      gl.uniform4fv(cloth.at.uHem, own.hem);
      gl.uniform3fv(cloth.at.uKoi, ink.koi);
      gl.uniform4fv(cloth.at.uFlow, at.flow);
      gl.uniform1f(cloth.at.uBold, smooth ? 1 : 1.6);
      // (A pose's first number is half its greatest width.)
      gl.uniform1f(cloth.at.uWidth, at.poses[n * koiPond.POSE] * 2);
      gl.uniform4fv(cloth.at.uSheen, own.play);
      gl.uniform1i(cloth.at.uFrom, back ? own.under : 0);
      gl.bindVertexArray(veilMesh(at).vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, at.cloth, back ? own.count - own.under : own.under);
    }

    // The graphics card says what a frame took some time after it: one is asked about at a
    // time, and the answer goes to that frame's entry.
    function answer() {
      if (!asked || !gl.getQueryParameter(asked.query, gl.QUERY_RESULT_AVAILABLE)) return;
      const ns = gl.getQueryParameter(asked.query, gl.QUERY_RESULT);
      if (!gl.getParameter(clock.GPU_DISJOINT_EXT) && asked.entry) asked.entry.gpu = ns / 1e6;
      gl.deleteQuery(asked.query);
      asked = null;
    }

    return {
      // Draws one frame. Returns a function to hand the frame's entry in the meter to.
      frame(opts, size, t, art) {
        if (clock) answer();
        const query = clock && !asked ? gl.createQuery() : null;
        if (query) {
          asked = { query, entry: null };
          gl.beginQuery(clock.TIME_ELAPSED_EXT, query);
        }
        const pic = pictureOf(opts);
        const ready = pic && art;
        const pattern = patternOf(opts);
        if (!ready) forget();
        const dither = styleOf(opts) === "dither" && (ready || opts.scene === "pond" || !!FIELDS[pattern]);
        if (small && (!dither || small.w !== size.w || small.h !== size.h)) {
          free(small);
          small = null;
        }
        // Ten bits a channel: in eight, a dark colour is rounded enough to light twice the
        // cells it should.
        if (dither && !small) small = target(size.w, size.h, gl.RGB10_A2);
        const box = ready ? cover(size.w, size.h, art.w, art.h, pic.focus, pic.across, pic.zoom, pic.top) : null;
        if (ready) fit(art, pic.mirror ? [box.x + box.w, box.y, -box.w, box.h] : [box.x, box.y, box.w, box.h], size);

        gl.bindFramebuffer(gl.FRAMEBUFFER, dither ? small.frame : null);
        gl.viewport(0, 0, size.w, size.h);
        if (opts.scene === "pond") {
          drawPond(opts, size, !dither);
        } else if (ready) {
          drawPicture(pic, box, size, t);
        } else if (FIELDS[pattern]) {
          drawField(pattern, paletteOf(opts), size, t, !dither);
        } else {
          gl.clearColor(...rgbOf(NIGHT), 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
        if (dither) {
          const p = program("cells", WHOLE, CELL_SHADER);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, size.W, size.H);
          whole(p);
          gl.bindTexture(gl.TEXTURE_2D, small.tex);
          gl.uniform2i(p.at.uSize, size.W, size.H);
          gl.uniform1i(p.at.uCell, size.cell);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        if (!query) return () => {};
        gl.endQuery(clock.TIME_ELAPSED_EXT);
        const mine = asked;
        return (entry) => { mine.entry = entry; };
      },
      // Whether what this scene is drawn with has been made. The pond's shaders are long: the
      // first time on a computer the driver takes about a second for them (later it has them
      // kept), and it does that in the background as long as nobody asks for the result.
      // An artwork's are made while its picture loads. (A browser that can't say how far it is
      // has to be waited for, as for the other scenes.)
      ready(opts) {
        const pic = PICTURES[opts.scene];
        const own = opts.scene === "pond" ? pondsOf(presetOf(opts)) : pic ? [...ARTWORKS, ...(pic.clip ? [FILM] : [])] : null;
        if (!own || !parallel) return true;
        const all = [...own, ...(styleOf(opts) === "dither" ? [["cells", WHOLE, CELL_SHADER]] : [])];
        // (A lost card never finishes: what's drawn then finds out.)
        return all.map((one) => start(...one)).every((one) => one.at || gl.getProgramParameter(one.p, parallel.COMPLETION_STATUS_KHR) || gl.isContextLost());
      },
      // The shaders the other presets of the pond need, made in the background too, so that the
      // first of those to be picked comes at once. (Where they'd have to be waited for, not.)
      warm() {
        if (warmed || !parallel) return;
        warmed = true;
        for (const one of new Set(POND.flatMap(pondsOf))) start(...one);
      },
      answer() {
        if (clock) answer();
      },
      drop() {
        forget();
        free(small);
        small = null;
        if (own) {
          for (const p of programs.values()) {
            if (p.drop) p.drop();
            else gl.deleteProgram(p.p);
          }
          programs.clear();
        }
        if (cloud) {
          gl.deleteVertexArray(cloud.vao);
          gl.deleteBuffer(cloud.buffer);
          cloud = null;
        }
        if (asked) gl.deleteQuery(asked.query);
        asked = null;
        gl.deleteVertexArray(none);
      },
    };
  }

  // --- a picture ---------------------------------------------------------------------------

  const imageFrom = (src) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("the picture didn't load"));
    image.src = src;
  });

  // A picture onto the graphics card, as { image: its texture, w, h }, from its strips. One a
  // turn, so the page goes on between them (all of a 4K picture at once holds it up for 70 to
  // 100 ms), and by way of a 2D canvas (the image itself takes twice as long to hand over). The
  // browser keeps what it drew on that canvas on the card, about 35 MB a picture, and lets go of
  // it by itself within a minute. By way of createImageBitmap it keeps nothing, but the pictures
  // came 35 to 45% later, with longer gaps between frames: it decodes them on the page's own time.
  // `wanted` says whether it's still to be had; if not, null comes back and nothing's kept.
  async function pictureOnCard(gl, files, wanted) {
    const strips = await Promise.all(files.map(imageFrom));
    if (!wanted()) return null;
    const w = strips[0].naturalWidth;
    const h = strips.reduce((sum, s) => sum + s.naturalHeight, 0);
    const flat = new OffscreenCanvas(w, Math.max(...strips.map((s) => s.naturalHeight)));
    const x = flat.getContext("2d", { alpha: false });
    const image = gl.createTexture();
    let whole = false;
    try {
      gl.bindTexture(gl.TEXTURE_2D, image);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      let y = 0;
      for (const s of strips) {
        if (y) await new Promise((r) => setTimeout(r, 0));
        if (!wanted()) return null;
        x.drawImage(s, 0, 0);
        gl.bindTexture(gl.TEXTURE_2D, image);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, w, s.naturalHeight, gl.RGBA, gl.UNSIGNED_BYTE, flat);
        gl.flush();
        y += s.naturalHeight;
      }
      whole = true;
      return { image, w, h };
    } finally {
      if (!whole) gl.deleteTexture(image);
      // (Its memory goes at once, not when it's collected.)
      flat.width = 1;
      flat.height = 1;
    }
  }

  // --- a clip ------------------------------------------------------------------------------------

  // How fast a clip plays. (At the 0.4 the other scenes have in Subtle, 30 of its frames a second are
  // twelve, and it goes in steps.)
  const RATE = { full: 1, subtle: 0.6 };

  // Whether the browser says it plays a clip by the graphics card. On the processor this one took most
  // of a core. One that can't say is one that doesn't. (What it says of `smooth` isn't asked after:
  // that's its own record of how such clips went before on this PC. Once a busy PC had dropped some
  // frames, the clip was off for good, for only playing it well mends the record.)
  async function decodes({ type, width, height, bitrate, framerate }) {
    try {
      const said = await navigator.mediaCapabilities.decodingInfo({ type: "file", video: { contentType: type, width, height, bitrate, framerate } });
      return said.supported && said.powerEfficient;
    } catch {
      return false;
    }
  }

  // --- the engine -----------------------------------------------------------------------------

  function create(canvas, options) {
    let opts = settle(options, DEFAULTS);
    let resting = false;
    let gone = false;
    let note = "";
    let clock = CLOCK_START;
    let last = 0;
    let size = null;
    // The artwork's picture on the graphics card, the files it's from or is to come from, why
    // it hasn't come, and how many were asked for: only the last one counts.
    let art = null;
    let artFrom = "";
    let artNote = "";
    let artAsked = 0;
    // The clip of an artwork that has one (roll(), below), and why it isn't played.
    let film = null;
    let filmNote = "";
    let paint = null;
    let programs = null;
    let plain = null;
    let others = [];
    // Whether the graphics card was ever lost and given back.
    let regained = false;
    let turn = 0;
    // The scene that was last drawn.
    let drawn = "";
    // Whether a pond is what's on the canvas: it stays there while another's shaders are made.
    let ponding = false;
    // Standing still: looks again whether the shaders are made, or draws what was held back.
    let soon = 0;
    // Without the graphics card: when the last picture was done, and what it took.
    let drewAt = 0;
    let took = 0;
    const screen = canvas.getContext("bitmaprenderer");
    const sheet = new OffscreenCanvas(1, 1);
    const asked = { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power" };
    // (Refused where the processor would have to draw it.)
    const card = sheet.getContext("webgl2", { ...asked, failIfMajorPerformanceCaveat: true });
    const gl = card || sheet.getContext("webgl2", asked);
    const soft = !card && !!gl;
    const cost = meter();
    const pace = pacer((now) => {
      const seconds = last ? Math.min(0.1, (now - last) / 1000) : 0;
      clock += seconds * SPEED[opts.motion];
      if (opts.scene === "pond") koiPond.tick(now, seconds, SPEED[opts.motion], presetOf(opts));
      last = now;
      draw();
    });

    // The gradient from here on, and why.
    function giveUp(why) {
      note = why;
      paint = null;
      dropArt();
      pace.stop();
    }

    function connect() {
      note = soft ? "drawn without the graphics card, so it stands still" : "";
      // The shaders, for the scene and its previews alike. (Those before were made on a
      // context that was lost.)
      programs = new Map();
      paint = painter(gl, programs);
      for (const p of others) p.paint = null;
    }

    // What's drawn. (Without the graphics card nothing moves, whatever was chosen.)
    const asShown = () => (soft ? { ...opts, motion: "still" } : opts);

    // The previews: drawn on the same sheet once the scene's own frame has been handed over,
    // in its lower left corner, and copied from there. While it moves, one of them a frame.
    const EVERY = 3;
    function drawOther(p) {
      if (!paint || !p || !size || !(p.box.width > 0 && p.box.height > 0)) return;
      const own = { ...asShown(), style: p.style };
      if (!paint.ready(own)) return;
      const s = sizesFor(p.box.width, p.box.height, window.devicePixelRatio, styleOf(own), opts.scale);
      // (The sheet is the window's size, and a preview is never bigger. For "none" it's one pixel.)
      if (s.W > sheet.width || s.H > sheet.height) return;
      if (p.canvas.width !== s.W) p.canvas.width = s.W;
      if (p.canvas.height !== s.H) p.canvas.height = s.H;
      if (!p.paint) p.paint = painter(gl, programs, false);
      p.paint.frame(own, s, clock, art);
      // (After a crash of the browser's whole graphics process, what's copied from the sheet
      // itself is black, and a picture handed over isn't.)
      const from = regained ? sheet.transferToImageBitmap() : sheet;
      p.to.drawImage(from, 0, sheet.height - s.H, s.W, s.H, 0, 0, s.W, s.H);
      if (regained) from.close();
    }
    function drawOthers() {
      try {
        // Standing still there are no more frames to come: all at once.
        if (moving()) drawOther(others[turn % EVERY]);
        else others.forEach(drawOther);
        turn += 1;
      } catch (e) {
        // The scene itself goes on without them.
        console.warn("scene: previews:", e);
        others = [];
      }
    }
    function forgetOthers() {
      for (const p of others) if (p.paint && !gl.isContextLost()) p.paint.drop();
      others = [];
    }

    function drawPlain() {
      if (!plain) plain = new OffscreenCanvas(1, 1).getContext("2d");
      const { width, height } = canvas;
      plain.canvas.width = width;
      plain.canvas.height = height;
      const g = plain.createLinearGradient(0, 0, 0, height);
      for (const [at, colour] of plainStops(opts)) g.addColorStop(at, colour);
      plain.fillStyle = g;
      plain.fillRect(0, 0, width, height);
      try {
        screen.transferFromImageBitmap(plain.canvas.transferToImageBitmap());
      } catch {
        // The browser's whole graphics process is down, for a moment: nothing can be handed
        // over. An empty canvas shows what's set behind it (shell.css has a gradient there).
        screen.transferFromImageBitmap(null);
      }
    }

    function draw() {
      drawn = opts.scene;
      const began = performance.now();
      let tell = null;
      // The plain gradient while the shaders are made, or the pond that's there if it's only
      // another preset's that are; then the scene. (A picture that isn't there yet is the
      // dark, which needs none.)
      const early = !!paint && (!!art || !PICTURES[opts.scene]) && !paint.ready(opts);
      clearTimeout(soon);
      // Standing still there's no next frame to look again in, so a timer does; at rest nothing.
      const more = early || (!!paint && others.some((p) => !paint.ready({ ...opts, style: p.style })));
      soon = more && !moving() && !resting ? setTimeout(refresh, 40) : 0;
      if (paint && !early) {
        takeFrame();
        try {
          tell = paint.frame(asShown(), size, clock, art);
          screen.transferFromImageBitmap(sheet.transferToImageBitmap());
        } catch (e) {
          console.warn("scene:", e);
          for (const p of others) {
            if (p.paint) p.paint.drop();
            p.paint = null;
          }
          paint.drop();
          giveUp("the scene can't be drawn");
        }
      }
      const pond = opts.scene === "pond";
      const held = early && pond && ponding;
      if (!paint || (early && !held)) drawPlain();
      ponding = !!paint && pond && (held || !early);
      if (ponding && !early && !resting && !soft) paint.warm();
      if (others.length) drawOthers();
      drewAt = performance.now();
      took = drewAt - began;
      const entry = cost.add(began, took);
      if (tell) tell(entry);
    }

    // Whether a canvas was given another size, which empties it.
    function measure() {
      const box = canvas.getBoundingClientRect();
      if (!(box.width > 0 && box.height > 0)) {
        size = null;
        return false;
      }
      size = sizesFor(box.width, box.height, window.devicePixelRatio, styleOf(opts), opts.scale);
      for (const p of others) p.box = p.canvas.getBoundingClientRect();
      // One colour needs one pixel; the page stretches it.
      const bare = opts.scene === "none";
      const W = bare ? 1 : size.W;
      const H = bare ? 1 : size.H;
      const other = canvas.width !== W || canvas.height !== H;
      if (other) ponding = false;
      for (const c of [canvas, sheet]) {
        if (c.width !== W) c.width = W;
        if (c.height !== H) c.height = H;
      }
      return other;
    }

    function moving() {
      if (!paint || !size || resting || soft || !SPEED[opts.motion]) return false;
      const field = FIELDS[patternOf(opts)];
      if (PICTURES[opts.scene] && PICTURES[opts.scene].clip) return !!film && film.going && film.n > 0;
      return field ? !field.still : opts.scene === "pond" || !!art;
    }

    // The clip. It's a <video> that's never put in the page, made only once its scene is worn, its
    // still is up and the browser has said that it can; its frames go to a texture of their own, so
    // the still is there to go back to. It's what the loop goes by while it plays: each new frame of
    // it is drawn as it comes (two clocks of 30 a second missed up to a quarter of them). It plays
    // only while the scene would move, and otherwise waits where it is; in Still, or with another
    // scene, it's let go. (It's never sought in: the app's own files come whole, and a time set there
    // is 0.) Whatever goes wrong with it, the still stays.
    function roll() {
      if (film && !SPEED[opts.motion]) dropFilm();
      const clip = art && PICTURES[opts.scene].clip;
      if (!clip || filmNote || !paint || !size || resting || soft || !SPEED[opts.motion]) {
        holdFilm();
        return;
      }
      if (!film) {
        film = { video: null, tex: null, n: 0, going: false, fresh: false, next: 0, at: -1 };
        const mine = film;
        decodes(clip).then((can) => {
          if (film !== mine) return;
          if (!can) failFilm("its still is shown: the graphics card doesn't play its clip");
          else {
            mine.video = videoFrom(clip.file, (why) => film === mine && failFilm(why));
            refresh();
          }
        });
      }
      if (!film.video) return;
      film.video.playbackRate = RATE[opts.motion];
      if (film.going) return;
      const mine = film;
      film.going = true;
      // (Paused again before it got going, it says so too: that's no fault.)
      film.video.play().catch((e) => film === mine && e.name !== "AbortError" && failFilm(`its still is shown: the clip didn't play (${e.message})`));
      listen(film);
    }

    function videoFrom(file, fail) {
      const video = document.createElement("video");
      Object.assign(video, { muted: true, loop: true, playsInline: true, preload: "auto" });
      video.addEventListener("error", () => fail("its still is shown: the clip didn't load"));
      video.src = file;
      return video;
    }

    // Draws the clip's next frame when it comes. (Without a word from the browser the loop looks.)
    function listen(mine) {
      if (!mine.video.requestVideoFrameCallback) return;
      mine.next = mine.video.requestVideoFrameCallback(() => {
        if (film !== mine || !mine.going) return;
        mine.fresh = true;
        listen(mine);
        // (Dither just picked, and its shader still being made: refresh() is waiting for that.)
        if (paint.ready(opts)) draw();
      });
    }

    // The clip's new frame, if there's one, onto the graphics card.
    function takeFrame() {
      if (!film || !film.going) return;
      const { video } = film;
      if (!video.requestVideoFrameCallback) film.fresh = video.readyState > 1 && video.currentTime !== film.at;
      const { videoWidth: w, videoHeight: h } = video;
      if (!film.fresh || !w || !h) return;
      film.fresh = false;
      film.at = video.currentTime;
      try {
        if (!film.tex) {
          film.tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, film.tex);
          gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
          for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
          for (const way of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, way, gl.LINEAR);
        }
        gl.bindTexture(gl.TEXTURE_2D, film.tex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, video);
        film.n += 1;
        art.film = film;
      } catch (e) {
        failFilm(`its still is shown: the clip can't be drawn (${e.message})`);
      }
    }

    function holdFilm() {
      if (!film || !film.going) return;
      film.going = false;
      const { video, next } = film;
      if (video.requestVideoFrameCallback) video.cancelVideoFrameCallback(next);
      video.pause();
    }

    function dropFilm() {
      if (!film) return;
      holdFilm();
      const { video, tex } = film;
      film = null;
      if (art) art.film = null;
      if (tex) gl.deleteTexture(tex);
      if (!video) return;
      // (Without its file it lets go of what plays it at once, not when it's collected.)
      video.removeAttribute("src");
      video.load();
    }

    // The still from here on, till the scene is picked anew.
    function failFilm(why) {
      console.warn("scene:", why);
      filmNote = why;
      dropFilm();
      refresh();
    }

    // After any change: one frame at once, then the loop if there's to be one. In the middle
    // of the loop a change of the same scene waits for its next frame: a colour dragged in its
    // picker changes well over a hundred times a second. Without the graphics card there's no
    // loop, and a picture that took long would make the picker lag behind the mouse: then the
    // changes are drawn four times a second, and the last one always.
    // While a picture is on its way, or its shaders are, what was drawn last stays.
    const SLOW_MS = 20;
    const HOLD_MS = 250;
    function refresh() {
      if (gone) return;
      fetchArt();
      const emptied = measure();
      const same = !emptied && opts.scene === drawn;
      if (artFrom && !artNote && !emptied && drawn && !(art && paint.ready(opts))) {
        clearTimeout(soon);
        soon = art && !resting ? setTimeout(refresh, 40) : 0;
        pace.stop();
        return;
      }
      roll();
      const hold = soft && same && !resting && took > SLOW_MS ? drewAt + HOLD_MS - performance.now() : 0;
      if (size && hold > 0) {
        clearTimeout(soon);
        soon = setTimeout(refresh, hold);
      } else if (size && (!same || !pace.running() || !moving())) {
        draw();
      }
      // (A clip whose frames say when they come draws by itself.)
      if (film ? film.going && !film.video.requestVideoFrameCallback : moving()) {
        if (!pace.running()) last = 0;
        pace.start();
      } else {
        pace.stop();
      }
    }

    // Lets go of the picture there is and of one on its way.
    function dropArt() {
      dropFilm();
      filmNote = "";
      if (art) gl.deleteTexture(art.image);
      art = null;
      artFrom = "";
      artNote = "";
      artAsked += 1;
    }

    // The scene's picture, if it has one and there's a graphics card to draw it.
    function fetchArt() {
      const files = paint && PICTURES[opts.scene] ? opts.art[opts.scene] : [];
      if (files.join() === artFrom) return;
      dropArt();
      artFrom = files.join();
      if (!artFrom) return;
      const mine = artAsked;
      paint.ready(opts);
      const wanted = () => !gone && mine === artAsked && !gl.isContextLost();
      pictureOnCard(gl, files, wanted).then((got) => {
        if (!got) return;
        art = got;
        refresh();
      }, (e) => {
        if (!wanted()) return;
        console.warn("scene:", artFrom, e);
        artNote = "the picture didn't load";
        refresh();
      });
    }

    function onLost(e) {
      // Without this the browser never gives it back.
      e.preventDefault();
      if (gone || !paint) return;
      giveUp("the graphics card dropped the scene");
      if (size) draw();
    }

    function onBack() {
      if (gone) return;
      regained = true;
      connect();
      refresh();
    }

    if (gl) {
      sheet.addEventListener("webglcontextlost", onLost);
      sheet.addEventListener("webglcontextrestored", onBack);
      connect();
    } else {
      note = "no WebGL2 here";
    }
    refresh();

    return {
      set(change) {
        const { scene } = opts;
        opts = settle(change, opts);
        // One that couldn't be drawn says nothing about the next.
        if (!paint && gl && opts.scene !== scene && !gl.isContextLost()) connect();
        refresh();
      },
      resize: refresh,
      rest(on) {
        if (resting === !!on) return;
        resting = !!on;
        if (!resting) {
          refresh();
          return;
        }
        pace.stop();
        holdFilm();
        clearTimeout(soon);
        soon = 0;
      },
      accents: () => accentsOf(opts),
      feeds: () => opts.scene === "pond" && moving(),
      feed(part) {
        if (opts.scene !== "pond" || !moving()) return 0;
        const preset = presetOf(opts);
        const pond = koiPond.now(preset);
        return koiPond.feed(pond, koiPond.open(pond, size.w, size.h, preset, part));
      },
      previews(list) {
        if (gone) return;
        forgetOthers();
        if (!gl) return;
        others = list.slice(0, EVERY).map(({ canvas: c, style }) => ({ canvas: c, style, to: c.getContext("2d", { alpha: false }), box: c.getBoundingClientRect(), paint: null }));
        if (others.length) refresh();
      },
      stats() {
        if (paint) paint.answer();
        return { ...cost.read(), running: pace.running() || (!!film && film.going), webgl: !!paint, soft, note: note || artNote || filmNote };
      },
      statsReset: () => cost.reset(),
      destroy() {
        if (gone) return;
        gone = true;
        clearTimeout(soon);
        pace.stop();
        if (gl) {
          sheet.removeEventListener("webglcontextlost", onLost);
          sheet.removeEventListener("webglcontextrestored", onBack);
        }
        forgetOthers();
        dropArt();
        if (paint) paint.drop();
        paint = null;
        // A page may only have so many contexts, and one let go is there until it's collected.
        const lose = gl && gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
      },
    };
  }

  // The scenes, as copies. pattern: what a preset is drawn as (Ash is Haze).
  // clip: this one is a clip that plays, and costs about twice what a still picture does.
  const list = () => SCENES.map(({ id, name, kind, presets, labels }) => (presets ? {
    id,
    name,
    kind,
    ...(PICTURES[id] && PICTURES[id].clip ? { clip: true } : {}),
    presets: presets.map((p) => ({
      id: p.id,
      name: p.name,
      pattern: p.pattern || id,
      colours: [...p.colours],
      labels: [...(p.labels || labels || RAMP_LABELS)],
      // The pond's: the first fish as its tile shows them, 1 for a bright body, 0 for a light one;
      // and for a preset with a school of its own what's on its tile (koiPond.tile).
      ...(id === "pond" ? { fish: [...koiPond.skins(p).bodies].slice(0, koiPond.schoolOf(p).length), ...(p.school ? { tile: koiPond.tile(p) } : {}) } : {}),
      accents: accentsOf({ scene: id, preset: p.id }),
    })),
  } : { id, name, kind, accents: accentsOf({ scene: id }) }));

  const GCScene = { list, create, accents: (options) => accentsOf(settle(options, DEFAULTS)) };
  if (typeof window === "object") window.GCScene = GCScene;
  if (typeof module === "object" && module.exports) {
    module.exports = {
      ...GCScene,
      parts: {
        settle, presetOf, pictureOf, patternOf, paletteOf, accentsOf, lift, plainStops, ditherLevel, sizesFor, pacer,
        cover, sprites, lightAt, currentTurns, hazeDiscs, emberShapes, koiPond,
        FIELDS, GENERATED, PICTURES, POND, PONDS, DEFAULTS, BAYER, SPRITE, MOST_SPRITES, FPS,
      },
    };
  }
})();
