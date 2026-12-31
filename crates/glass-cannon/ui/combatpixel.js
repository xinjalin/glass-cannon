// The pixel style's drawings (combattext.js draws its numbers with them, and combattextsettings.js
// the style's tile): the figures, the star behind a critical hit and the streaks behind a double
// one. All of it was drawn for Glass Cannon, by hand, in this file: there's no font and no picture.
//
// The figures and the star are on one grid of cells. A drawing is a canvas with a pixel for a cell,
// filled once and never again, which the page shows a whole number of the screen's pixels a cell and
// without smoothing (combatstyles.css: image-rendering), so every edge is hard and the star has the
// figures' own grain. How many that is, is the number's --p (combattext.js, cellAt). The streaks come
// in three looks (LINE_LOOKS): one is on that grid too, the other two are drawn smooth.

// A figure's body, rows from the top: 15 to the line it stands on, the comma's tail under it.
// Strokes are three cells: two lit and, along their right and lower edges, one in shade (paint).
const BODIES = {
  0: `.#######. ######### ######### ###...### ###...### ###...### ###...### ###...### ###...### ###...### ###...### ###...### ######### ######### .#######.`,
  1: `...###. ..####. .#####. ######. ######. ...###. ...###. ...###. ...###. ...###. ...###. ...###. ####### ####### #######`,
  2: `.#######. ######### ######### ###...### ......### ......### .....#### ....####. ...####.. ..####... .####.... ####..... ######### ######### #########`,
  3: `.#######. ######### ######### ###...### ......### ......### ..######. ..#####.. ..######. ......### ......### ###...### ######### ######### .#######.`,
  4: `.....#### ....##### ...###### ...###### ..####### ..###.### .####.### .###..### ####..### ######### ######### ######### ......### ......### ......###`,
  5: `######### ######### ######### ###...... ###...... ########. ######### ######### ......### ......### ......### ###...### ######### ######### .#######.`,
  6: `.#######. ######### ######### ###...### ###...... ###...... ########. ######### ######### ###...### ###...### ###...### ######### ######### .#######.`,
  7: `######### ######### ######### ###...### ......### .....#### .....###. ....####. ....###.. ...####.. ...###... ...###... ...###... ...###... ...###...`,
  8: `.#######. ######### ######### ###...### ###...### ###...### .#######. .#######. .#######. ###...### ###...### ###...### ######### ######### .#######.`,
  9: `.#######. ######### ######### ###...### ###...### ###...### ######### ######### .######## ......### ......### ###...### ######### ######### .#######.`,
  ",": `.... .... .... .... .... .... .... .... .... .... .... .### .### .### .### ###. ##..`,
  ".": `... ... ... ... ... ... ... ... ... ... ... ... ### ### ###`,
  K: `###...### ###...### ###..#### ###.####. #######.. ######... #####.... #####.... #####.... ######... #######.. ###.####. ###..#### ###...### ###...###`,
  M: `###.....### ####...#### #####.##### ########### ########### ########### ###.###.### ###..#..### ###.....### ###.....### ###.....### ###.....### ###.....### ###.....### ###.....###`,
  B: `########. ######### ######### ###...### ###...### ###...### ########. ########. ########. ###...### ###...### ###...### ######### ######### ########.`,
  "+": `......... ......... ......... ...###... ...###... ...###... ######### ######### ######### ...###... ...###... ...###... ......... ......... .........`,
  "-": `........ ........ ........ ........ ........ ........ ######## ######## ######## ........ ........ ........ ........ ........ ........`,
  "%": `.###....### ####...#### ####..####. ####.####.. .###.###... ....####... ...####.... ...####.... ...####.... ..####..... ..###.###.. .####.####. ####..####. ###...####. ##.....##..`,
  x: `......... ......... ......... ......... ###...### ####.#### ######### .#######. ..#####.. .#######. ######### ####.#### ###...### ......... .........`,
};
BODIES["\u2212"] = BODIES["-"];
BODIES["\u00d7"] = BODIES.x;
const FIGURE = Object.fromEntries(Object.entries(BODIES).map(([k, v]) => [k, v.trim().split(/\s+/)]));
// Between one body and the next: an outline each, and four clear cells. A comma or a point stands
// nearer. Then the canvas: the cells over the figures, all of them, and what a line counts as high.
const APART = 6;
const APART_MARK = 3;
const OVER_FIGURES = 2;
const FIGURE_ROWS = 22;
const FIGURE_TALL = 18;

const INK = [12, 8, 10];
const YELLOW = "#ffdc2e";
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
// The shade beside a colour: cooler and darker; an ochre for the yellow, whose plain darker is olive.
const shadeOf = (hex) => (hex === YELLOW ? [206, 132, 16] : rgb(hex).map((v, i) => Math.round(v * [0.6, 0.61, 0.7][i])));

// How many cells wide a text is, its outline with it (an even number, as every canvas here has: a
// middle is then between two cells, and never in half a pixel of the screen).
function figuresWide(text) {
  let x = 0;
  let before = null;
  for (const c of text) {
    const rows = FIGURE[c];
    if (!rows) continue;
    if (before != null) x += c === "," || c === "." || before === "," || before === "." ? APART_MARK : APART;
    x += rows[0].length;
    before = c;
  }
  return 2 * Math.ceil((x + 2) / 2);
}

function blank(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  // (Kept in memory: one the graphics card draws has a layer of its own in the page.)
  return [canvas, canvas.getContext("2d", { willReadFrequently: true })];
}
function sheet(w, h) {
  const [canvas, g] = blank(w, h);
  const picture = g.createImageData(w, h);
  const put = (x, y, [r, gr, b], a = 255) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    picture.data.set([r, gr, b, a], 4 * (y * w + x));
  };
  return { canvas, put, done: () => (g.putImageData(picture, 0, 0), canvas) };
}

// Draws a text's figures, their outline's corner at `left`, `top`.
function paint(put, text, hex, left, top) {
  const face = rgb(hex);
  const shade = shadeOf(hex);
  const body = new Set();
  const at = (x, y) => body.has(y * 4096 + x);
  let x = 1;
  let before = null;
  for (const c of text) {
    const rows = FIGURE[c];
    if (!rows) continue;
    if (before != null) x += c === "," || c === "." || before === "," || before === "." ? APART_MARK : APART;
    rows.forEach((row, y) => [...row].forEach((on, i) => { if (on === "#") body.add((y + 1) * 4096 + x + i); }));
    x += rows[0].length;
    before = c;
  }
  const cells = [...body].map((n) => [n % 4096, Math.floor(n / 4096)]);
  for (const [cx, cy] of cells) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (!at(cx + dx, cy + dy)) put(left + cx + dx, top + cy + dy, INK);
  for (const [cx, cy] of cells) put(left + cx, top + cy, at(cx + 1, cy) && at(cx, cy + 1) && at(cx + 1, cy + 1) ? face : shade);
}

// The star: twelve points no two alike, as [the way it points (degrees, from the right, down), how
// far], and the notch after each. Three sizes, by how wide the number on it is.
const POINTS = [[-9, 0.96, 0.58], [25, 0.96, 0.57], [50, 1.02, 0.55], [76, 0.88, 0.57], [99, 1, 0.55], [124, 0.95, 0.56], [150, 1, 0.58], [184, 1, 0.57], [214, 1.02, 0.54], [246, 0.88, 0.56], [275, 1, 0.55], [318, 1.05, 0.55]];
const DEEP = 4;
const STARS = [[56, 46], [64, 52], [74, 60]];
const starFor = (wide) => STARS[wide <= 44 ? 0 : wide <= 74 ? 1 : 2];
const FLAT = [224, 80, 47];
const LIP = [243, 121, 78];
const SIDE = [178, 58, 34];
const SIDE_DARK = [146, 42, 26];

function paintStar(put, [w, h], left, top) {
  const edge = [];
  POINTS.forEach(([deg, far, notch], i) => {
    const next = POINTS[(i + 1) % POINTS.length][0] + (i === POINTS.length - 1 ? 360 : 0);
    for (const [d, r] of [[deg, far], [(deg + next) / 2, notch]]) edge.push([w / 2 + (w / 2) * r * Math.cos((d * Math.PI) / 180), h / 2 + (h / 2) * r * Math.sin((d * Math.PI) / 180)]);
  });
  const inside = (x, y) => {
    let is = false;
    for (let i = 0, j = edge.length - 1; i < edge.length; j = i++) {
      const [xi, yi] = edge[i];
      const [xj, yj] = edge[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) is = !is;
    }
    return is;
  };
  // Whether the edge under a cell looks to the right: down to the left, along the points' own sides.
  const facesRight = (x, y) => {
    let under = Infinity;
    let right = false;
    for (let i = 0, j = edge.length - 1; i < edge.length; j = i++) {
      const [[xi, yi], [xj, yj]] = [edge[i], edge[j]];
      if (xi > x === xj > x) continue;
      const slope = (yj - yi) / (xj - xi);
      const there = yi + slope * (x - xi);
      if (there >= y && there < under) [under, right] = [there, slope < 0];
    }
    return right;
  };
  const on = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => inside(x + 0.5, y + 0.5)));
  const at = (x, y) => !!(on[y] && on[y][x]);
  for (let y = 0; y < h + DEEP; y++) for (let x = 0; x < w; x++) {
    // Its thickness is under every lower edge, darker where that looks away from the light.
    if (at(x, y)) put(left + x, top + y, at(x, y + 1) ? FLAT : LIP);
    else {
      let up = 1;
      while (up <= DEEP && !at(x, y - up)) up++;
      if (up <= DEEP) put(left + x, top + y, facesRight(x + 0.5, y - up + 0.5) ? SIDE_DARK : SIDE);
    }
  }
}

// A number's figures, on the star if it's to have one. The canvas goes past the figures' own box by
// as much on both sides, and is placed in it by the page's sheet (--w, --h, --x, --y: cells).
function pixelNumber(text, hex, star) {
  const wide = figuresWide(text);
  const size = star ? starFor(wide) : [0, 0];
  const w = Math.max(wide, size[0]);
  const h = star ? size[1] + DEEP : FIGURE_ROWS;
  const { canvas, put, done } = sheet(w, h);
  // (Its middle's the figures', without its thickness.)
  const top = star ? size[1] / 2 - FIGURE_TALL / 2 : OVER_FIGURES;
  if (star) paintStar(put, size, (w - size[0]) / 2, 0);
  paint(put, text, hex, (w - wide) / 2, top);
  placed(canvas, w, h, (wide - w) / 2, -top);
  canvas.className = "ct-fig";
  // (The same drawing's left as it is when a number's filled again: panel.js, morph.)
  canvas.iconKey = `${text} ${hex} ${star}`;
  return done();
}

function placed(canvas, w, h, x, y) {
  for (const [k, v] of [["--w", w], ["--h", h], ["--x", x], ["--y", y]]) canvas.style.setProperty(k, String(v));
}

// The streaks behind a double hit, in three looks (setup.line_look), all to one plan: a second canvas
// behind the number, drawn once, which then only grows and fades (`way`: moments as [share of the
// time, its size, how solid of the most it is], in `ms`). Each has its own size, in cells each way
// from its middle: `much` is made of them (0 to 1), `half` the number's half width, `past` what a
// star has them go further; `far` is how much of that size they go to, each way. All are the same
// ones every time: chance goes by a number of its own.
//   fine:   a few long thin ones, uneven, a point at both ends, every other with a thinner beside it
//   blocky: bold ones in the figures' own cells
//   smooth: brush strokes, white in the middle and lavender to their ends
const LINE_LOOKS = {
  fine: { size: fineSize, draw: fineLines, most: (much) => 0.45 + 0.5 * much, ms: 480, way: [[0, 0.4, 1], [0.25, 1, 1], [0.55, 1.06, 0.8], [1, 1.14, 0]], far: () => [1, 1] },
  blocky: { size: blockySize, draw: blockyLines, most: (much) => 0.75 + 0.25 * much, ms: 480, way: [[0, 0.35, 1], [0.2, 0.9, 1], [0.6, 1, 1], [1, 1, 0]], far: () => [1, 1], cells: true },
  smooth: { size: smoothSize, draw: smoothLines, most: (much) => 0.8 + 0.2 * much, ms: 500, way: [[0, 0.3, 1], [0.24, 0.94, 1], [0.6, 1, 1], [1, 1.06, 0]], far: (much) => [(112 / 120) * smoothReach(much), Math.min(1, 1.12 * smoothReach(much))] },
};
// (One it doesn't know, or none, is the first.)
const lineLook = (name) => (Object.hasOwn(LINE_LOOKS, name) ? name : "fine");

function dice() {
  let seed = 11;
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

// `g` has its middle at 0, 0 and a cell for its unit.
function fineSize(much, half, past) {
  const out = 44 + 46 * much + past;
  return [Math.max(1.3 * out, half + 24), out];
}
function fineLines(g, much, rx, ry) {
  const roll = dice();
  // (In shares of the way out from here on: the ones to the sides reach further, as the number does.)
  g.scale(rx, ry);
  const ink = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  ink.addColorStop(0.55, "#ffffff");
  ink.addColorStop(1, "#c9bcff");
  g.fillStyle = ink;
  const streak = (a, from, to, half) => {
    const fat = from + (to - from) * 0.42;
    const at = (r, off) => [r * Math.cos(a) - off * Math.sin(a), r * Math.sin(a) + off * Math.cos(a)];
    g.beginPath();
    g.moveTo(...at(from, 0));
    for (const point of [at(fat, half), at(to, 0), at(fat, -half)]) g.lineTo(...point);
    g.fill();
  };
  const n = Math.round(6 + 8 * much);
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.8 * (roll() - 0.5)) / n) * 2 * Math.PI + 0.2;
    const from = 0.26 + 0.14 * roll();
    const to = i % 3 === 1 ? 0.6 + 0.14 * roll() : 0.8 + 0.2 * roll();
    const half = (0.008 + 0.015 * roll()) * (0.8 + 0.5 * much);
    streak(a, from, to, half);
    if (i % 2) streak(a + 0.075 * (roll() < 0.5 ? -1 : 1), from + 0.1, from + (to - from) * (0.55 + 0.25 * roll()), half * 0.5);
  }
}

// (A size of its own, more or less: how far they reach is what's made of them.)
function smoothSize(much, half) {
  return [Math.max(120, half + 24), 100];
}
const smoothReach = (much) => 0.74 + 0.26 * much;
function smoothLines(g, much, rx, ry) {
  const roll = dice();
  const ink = g.createLinearGradient(0, 0, 1, 0);
  for (const [at, colour] of [[0, "rgba(169, 154, 240, 0.5)"], [0.3, "#ffffff"], [0.62, "#fbf9ff"], [1, "rgba(179, 164, 245, 0.75)"]]) ink.addColorStop(at, colour);
  g.fillStyle = ink;
  const n = Math.round(6 + 8 * much);
  for (let i = 0; i < n; i++) {
    const turn = ((i + 0.3 + 0.62 * (roll() - 0.5)) / n) * 2 * Math.PI;
    // (Long and short by turns, more or less, or chance has all the long ones on one side.)
    const long = (i % 2 ? 0.5 + 0.22 * roll() : 0.78 + 0.22 * roll()) * smoothReach(much) * 112;
    const from = 20 + 10 * roll();
    const wide = (2.2 + 3.2 * roll()) * (0.8 + 0.35 * much);
    // A broad stroke and two finer ones beside it.
    for (const [start, off, to, w] of [[from, 0, long, wide], [from + 4, wide * 0.55, from + (long - from) * (0.6 + 0.25 * roll()), wide * 0.4], [from + 9, -wide * 0.6, from + (long - from) * (0.68 + 0.25 * roll()), wide * 0.34]]) {
      g.save();
      g.scale(rx / 120, ry / 100);
      g.rotate(turn);
      g.translate(start, off);
      g.scale(to - start, w);
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(0.2, -0.42, 0.4, -0.5);
      g.quadraticCurveTo(0.7, -0.36, 1, 0);
      g.quadraticCurveTo(0.7, 0.36, 0.4, 0.5);
      g.quadraticCurveTo(0.2, 0.42, 0, 0);
      g.fill();
      g.restore();
    }
  }
}

function blockySize(much, half, past) {
  return [Math.max(half + 6, 42) + 20 + 40 * much + past, 46 + 38 * much + past];
}
function blockyLines(put, much, rx, ry, past) {
  const roll = dice();
  const n = Math.round(6.5 + 7.5 * much);
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.2 + 0.62 * (roll() - 0.5)) / n) * 2 * Math.PI;
    const [dx, dy] = [Math.cos(a), Math.sin(a)];
    // How far the edge is that way, and from where to where this one goes.
    const edge = 1 / Math.hypot(dx / rx, dy / ry);
    const to = edge * (i % 3 === 1 ? 0.62 + 0.12 * roll() : 0.84 + 0.16 * roll());
    const from = Math.min(to * 0.5, 14 + 12 * roll() + past);
    const thick = (1.1 + 1.5 * roll()) * (0.75 + 0.5 * much);
    for (let y = 0; y < 2 * ry; y++) for (let x = 0; x < 2 * rx; x++) {
      const [px, py] = [x + 0.5 - rx, y + 0.5 - ry];
      const along = (px * dx + py * dy - from) / (to - from);
      if (along < 0 || along > 1) continue;
      const off = Math.abs(px * dy - py * dx);
      // Thickest a little past its middle.
      const taper = along < 0.55 ? along / 0.55 : (1 - along) / 0.45;
      if (off > Math.max(0.5, thick * taper)) continue;
      put(x, y, taper > 0.45 ? [255, 255, 255] : taper > 0.2 ? [236, 232, 255] : [206, 198, 250], taper > 0.2 ? 255 : 200);
    }
  }
}

// The streaks for a number `wide` cells wide, in the look `name`; a cell is `cell` of the screen's
// pixels, and `room` the cells there are from its middle to the frame's edge, across and down: at
// their biggest they end within them. (What isn't drawn in cells is drawn in the screen's pixels, up
// to so many a cell: with the largest text that's a picture of several megabytes for half a second,
// and streaks that thin don't show it.)
const FINEST = 3;
// The last few drawn: most numbers have the ones another had.
const drawn = new Map();
function pixelLines(name, much, wide, star, cell, room = [Infinity, Infinity]) {
  const look = LINE_LOOKS[name];
  const past = star ? 10 : 0;
  const dots = look.cells ? 1 : Math.min(FINEST, cell);
  // (By eights, or every length of number would have streaks of its own.)
  const most = look.far(much).map((far) => far * Math.max(...look.way.map(([, size]) => size)));
  const [rx, ry] = look.size(much, 8 * Math.ceil(wide / 16), past).map((r, i) => Math.round(Math.min(r, Math.max(8, 4 * Math.floor(room[i] / most[i] / 4)))));
  const key = [name, much, rx, ry, dots].join(" ");
  if (!drawn.has(key)) {
    if (drawn.size > 11) drawn.clear();
    if (look.cells) {
      const { put, done } = sheet(2 * rx, 2 * ry);
      look.draw(put, much, rx, ry, past);
      drawn.set(key, done());
    } else {
      const [canvas, g] = blank(2 * rx * dots, 2 * ry * dots);
      g.scale(dots, dots);
      g.translate(rx, ry);
      look.draw(g, much, rx, ry);
      drawn.set(key, canvas);
    }
  }
  const of = drawn.get(key);
  const [canvas, g] = blank(of.width, of.height);
  g.drawImage(of, 0, 0);
  canvas.className = "ct-lines";
  canvas.dataset.look = name;
  canvas.iconKey = `lines ${key}`;
  placed(canvas, 2 * rx, 2 * ry, wide / 2 - rx, FIGURE_TALL / 2 - ry);
  return canvas;
}
