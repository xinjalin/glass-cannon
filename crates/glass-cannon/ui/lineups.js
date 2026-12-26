// Where a widget dragged or resized while arranging the overlay goes, and the guides that
// show what it lines up with. Only sums, in CSS pixels: hud.js gathers the boxes, asks here,
// and draws what it's told.
//
// A box is { id, left, top, w, h }. An axis is "x" (left to right) or "y" (top to bottom).
// `on` says which kinds of guide are on (each is, unless it's false):
// - edges: the screen's centre and edges, and every other box's edges and centre;
// - mirror: the same distance from the screen's middle as another box, on its other side;
// - spacing: a gap to the box beside it as wide as another gap in its row (or column);
// - sizes: as wide or as high as another box (resizing);
// - measure: how far it is to what's beside it.
// The lines you've put there yourself always count.
//
// On each axis by itself a box goes to the nearest place within ALIGN_PX: one of your own
// lines first, then edges and mirrors (or sizes), then spacing; with none, to the grid. An
// edge and a mirror go by which is nearer: with a few widgets on the screen there's an edge
// within reach of nearly every mirror, and it would never be got to. The mirror of a box
// that's level with it counts as half as far: that's the one it's most often meant for, and
// a box far off may have an edge on either side of it.
//
// What comes back has every guide that's met where the box ends up, whichever put it there:
// - { kind: "screen", axis, at, from, to, centre }: the screen's centre line, or its edge;
// - { kind: "own", axis, at, from, to, line }: your own line, by its number;
// - { kind: "edge", axis, at, from, to, marks: [{ id, at }] }: a line from the far end of
//   one box to the far end of the other, and where along it each box is;
// - { kind: "mirror", axis, at, gap, across, parts, reach }: the two distances to the middle
//   (`parts`, each { from, to }), `across` the way; `reach`, on to a box that isn't level;
// - { kind: "spacing", axis, gap, parts: [{ from, to, across }] }: the gaps that are equal;
// - { kind: "size", axis, size, parts: [{ id, from, to, across }] }: the boxes as big.
// Each has `ids`, the other boxes it's about; the moved box itself has the id null.
const LineUps = (() => {
  // How close (CSS pixels) a line comes before it's snapped to.
  const ALIGN_PX = 8;
  // As near as counts as met.
  const MET = 0.01;
  // A gap narrower than this isn't one.
  const LEAST_GAP = 1;
  // How far apart two marks beside each other are kept.
  const CLEAR_PX = 16;
  const KINDS = ["edges", "mirror", "spacing", "sizes", "measure"];
  const AXES = ["x", "y"];

  const across = (axis) => (axis === "x" ? "y" : "x");
  const length = (screen, axis) => (axis === "x" ? screen.w : screen.h);
  const within = (v, least, most) => Math.max(least, Math.min(v, most));
  const same = (a, b) => Math.abs(a - b) <= MET;
  const middle = (s) => (s.a + s.b) / 2;
  const isOn = (q, kind) => !(q.on && q.on[kind] === false);
  const gridded = (q, v) => (q.grid ? Math.round(v / q.grid) * q.grid : v);

  // A box along an axis (a to b), and across it (c to d).
  function span(box, axis, id = box.id) {
    const [x, y] = [
      [box.left, box.left + box.w],
      [box.top, box.top + box.h],
    ];
    const [[a, b], [c, d]] = axis === "x" ? [x, y] : [y, x];
    return { id, a, b, c, d };
  }
  // A box's three lines on an axis, and how far along it each of them is.
  const linesOf = (s) => [s.a, middle(s), s.b];
  const offsets = (size) => [0, size / 2, size];
  const beside = (s, o) => o.c < s.d && o.d > s.c;
  // Where across an axis a mark from one place to another goes: the middle of what its two
  // boxes share (c to d), or beside it where another mark is there already.
  function clearOf(marks, from, to, c, d) {
    const taken = (at) => marks.some((m) => m.from < to && m.to > from && Math.abs(m.across - at) < CLEAR_PX);
    return [0.5, 0.25, 0.75].map((k) => c + (d - c) * k).find((at) => !taken(at)) ?? (c + d) / 2;
  }
  const marksOf = (g) => g.parts.map((p) => ({ across: g.across, ...p }));
  // The middle of what two boxes share across an axis, or null.
  const shared = (s, o) => (beside(s, o) ? (Math.max(s.c, o.c) + Math.min(s.d, o.d)) / 2 : null);

  // The nearest of the spots ({ pos, rank, half }) within reach of `asked`: the lowest rank
  // first, and of two as near, the first. A `half` one counts as half as far, but only
  // against the nearest on its other side: going past a spot never goes back to one before.
  function nearest(spots, asked, allowed) {
    const sides = [null, null];
    for (const [i, s] of spots.entries()) {
      const d = Math.abs(s.pos - asked);
      if (d > ALIGN_PX || !allowed(s.pos)) continue;
      const side = s.pos > asked ? 1 : 0;
      const best = sides[side];
      if (!best || s.rank < best.rank || (s.rank === best.rank && d < best.d - MET)) sides[side] = { ...s, d, i, far: s.half ? d / 2 : d };
    }
    const [one, two] = sides;
    if (!one || !two) return one || two;
    if (one.rank !== two.rank) return one.rank < two.rank ? one : two;
    if (Math.abs(one.far - two.far) > 1e-9) return one.far < two.far ? one : two;
    return one.i < two.i ? one : two;
  }

  // The gaps in a row of boxes with nothing in them, each between two of them.
  function gapsIn(row) {
    const out = [];
    let last = null;
    for (const s of [...row].sort((p, q) => p.a - q.a)) {
      if (last && s.a - last.b >= LEAST_GAP) out.push({ p: last, q: s, from: last.b, to: s.a, size: s.a - last.b });
      if (!last || s.b > last.b) last = s;
    }
    return out;
  }
  // The sets of equal gaps the box is part of, as it stands.
  function equalGaps(row, me) {
    const gaps = gapsIn([...row, me]);
    const sets = [];
    for (const g of gaps) {
      if ((g.p !== me && g.q !== me) || sets.some((set) => same(set[0].size, g.size))) continue;
      const set = [g, ...gaps.filter((o) => o !== g && same(o.size, g.size))];
      if (set.length > 1) sets.push(set);
    }
    return sets;
  }

  // Where the moved box (as it was asked for) can go on an axis, but for the spacing.
  function movedSpots(q, axis, me, others) {
    const screen = length(q.screen, axis);
    const size = me.b - me.a;
    const spots = [];
    // Its mirrors: the other's near edge, over the middle.
    const mirrors = [];
    for (const s of isOn(q, "mirror") ? others : []) {
      const half = beside(me, s);
      if (s.a - screen / 2 >= LEAST_GAP) mirrors.push({ pos: screen - s.a - size, rank: 1, half });
      else if (screen / 2 - s.b >= LEAST_GAP) mirrors.push({ pos: screen - s.b, rank: 1, half });
    }
    spots.push(...mirrors.filter((m) => m.half));
    const add = (rank, line, offset) => spots.push({ pos: line - offset, rank });
    for (const line of (q.lines && q.lines[axis]) || []) for (const o of offsets(size)) add(0, line, o);
    if (isOn(q, "edges")) {
      for (const o of offsets(size)) add(1, screen / 2, o);
      add(1, 0, 0);
      add(1, screen, size);
      for (const s of others) for (const line of linesOf(s)) for (const o of offsets(size)) add(1, line, o);
    }
    spots.push(...mirrors.filter((m) => !m.half));
    return spots;
  }

  // Where it would have equal gaps, by where it is across the axis.
  function spacedSpots(me, others) {
    const row = others.filter((o) => beside(me, o));
    if (row.length < 2) return [];
    const size = me.b - me.a;
    const gaps = gapsIn(row);
    const near = new Set();
    const add = (pos) => Math.abs(pos - me.a) <= ALIGN_PX && near.add(pos);
    for (const g of gaps) if (g.size > size) add((g.from + g.to - size) / 2);
    for (const g of gaps) {
      for (const s of row) {
        add(s.b + g.size);
        add(s.a - g.size - size);
      }
    }
    // (Something may be in the way of the gap, or the box itself in the other one.)
    return [...near].filter((pos) => equalGaps(row, { ...me, a: pos, b: pos + size }).length).map((pos) => ({ pos, rank: 2 }));
  }

  // ---- what's met

  // Lines the box's own (`ats`) meet: the screen's, your own, and the other boxes'.
  function metLines(q, axis, ats, me, others) {
    const guides = [];
    const screen = length(q.screen, axis);
    const full = { from: 0, to: length(q.screen, across(axis)) };
    const [first, last] = [ats[0], ats[ats.length - 1]];
    if (isOn(q, "edges")) {
      if (ats.some((at) => same(at, screen / 2))) guides.push({ kind: "screen", axis, at: screen / 2, ...full, centre: true, ids: [] });
      if (same(first, 0)) guides.push({ kind: "screen", axis, at: 0, ...full, centre: false, ids: [] });
      if (same(last, screen)) guides.push({ kind: "screen", axis, at: screen, ...full, centre: false, ids: [] });
    }
    ((q.lines && q.lines[axis]) || []).forEach((line, i) => {
      if (ats.some((at) => same(at, line))) guides.push({ kind: "own", axis, at: line, ...full, line: i, ids: [] });
    });
    if (!isOn(q, "edges")) return guides;
    for (const at of new Set(ats)) {
      const met = others.filter((s) => linesOf(s).some((line) => same(line, at)));
      if (!met.length) continue;
      const all = me ? [me, ...met] : met;
      guides.push({
        kind: "edge",
        axis,
        at,
        from: Math.min(...all.map((s) => s.c)),
        to: Math.max(...all.map((s) => s.d)),
        marks: all.map((s) => ({ id: s === me ? null : s.id, at: (s.c + s.d) / 2 })),
        ids: met.map((s) => s.id),
      });
    }
    return guides;
  }

  function metMirrors(q, axis, me, others) {
    if (!isOn(q, "mirror")) return [];
    const at = length(q.screen, axis) / 2;
    const guides = [];
    for (const s of others) {
      const [low, high] = me.b < s.a ? [me, s] : [s, me];
      const [one, two] = [at - low.b, high.a - at];
      if (Math.min(one, two) < LEAST_GAP - MET || !same(one, two)) continue;
      const level = shared(me, s);
      const way = level ?? (me.c + me.d) / 2;
      const guide = { kind: "mirror", axis, at, gap: one, across: way, parts: [{ from: low.b, to: at }, { from: at, to: high.a }], reach: null, ids: [s.id] };
      // Not level with it: on to its nearest corner.
      if (level === null) guide.reach = { at: s === high ? high.a : low.b, from: way, to: s.c >= me.d ? s.c : s.d };
      guides.push(guide);
    }
    return guides;
  }

  function metSpacing(q, axis, me, others, mirrors) {
    if (!isOn(q, "spacing")) return [];
    const row = others.filter((o) => beside(me, o));
    const marks = mirrors.flatMap(marksOf);
    const way = (g) => {
      const [c, d] = beside(g.p, g.q) ? [Math.max(g.p.c, g.q.c), Math.min(g.p.d, g.q.d)] : [me.c, me.d];
      return clearOf(marks, g.from, g.to, c, d);
    };
    return equalGaps(row, me).map((set) => ({
      kind: "spacing",
      axis,
      gap: set[0].size,
      parts: set.map((g) => ({ from: g.from, to: g.to, across: way(g) })),
      ids: [...new Set(set.flatMap((g) => [g.p, g.q]).filter((s) => s !== me).map((s) => s.id))],
    }));
  }

  // How far it is from the box to what's on each side of it: the nearest box there, or the
  // screen's edge. Not where a guide says so already, and beside a guide's own mark.
  function distancesOf(q, box, others, guides) {
    if (!isOn(q, "measure")) return [];
    const out = [];
    for (const axis of AXES) {
      const me = span(box, axis, null);
      const row = others[axis].filter((o) => beside(me, o));
      const screen = length(q.screen, axis);
      const before = row.filter((o) => o.b <= me.a + MET).reduce((n, o) => (!n || o.b > n.b ? o : n), null);
      const after = row.filter((o) => o.a >= me.b - MET).reduce((n, o) => (!n || o.a < n.a ? o : n), null);
      // What's drawn already along this way: the guides' own distances, and the lines met on
      // the other axis (a box in the middle is on the centre line, and so would these be).
      const marks = guides.flatMap((g) => {
        if (g.kind === "mirror" || g.kind === "spacing") return g.axis === axis ? marksOf(g).map((m) => ({ ...m, kind: g.kind })) : [];
        return g.kind !== "size" && g.axis !== axis ? [{ from: g.from, to: g.to, across: g.at }] : [];
      });
      for (const [side, from, to, other] of [
        [axis === "x" ? "left" : "top", before ? before.b : 0, me.a, before],
        [axis === "x" ? "right" : "bottom", me.b, after ? after.a : screen, after],
      ]) {
        if (to - from < LEAST_GAP) continue;
        if (marks.some((m) => m.kind === "spacing" && same(m.from, from) && same(m.to, to))) continue;
        const [c, d] = other ? [Math.max(me.c, other.c), Math.min(me.d, other.d)] : [me.c, me.d];
        out.push({ side, axis, from, to, px: to - from, across: clearOf(marks, from, to, c, d), id: other ? other.id : null });
      }
    }
    return out;
  }

  // ---- what's asked

  const spansOf = (q) => {
    const others = q.others.filter((o) => !q.box || o.id !== q.box.id);
    return { x: others.map((o) => span(o, "x")), y: others.map((o) => span(o, "y")) };
  };
  // The guides on an axis for a box where it ends up.
  function met(q, box, others) {
    return AXES.flatMap((axis) => {
      const me = span(box, axis, null);
      const mirrors = metMirrors(q, axis, me, others[axis]);
      return [...metLines(q, axis, linesOf(me), me, others[axis]), ...mirrors, ...metSpacing(q, axis, me, others[axis], mirrors)];
    });
  }

  // A box dragged to `box`. `most`: the furthest its left and top may be (as far as keeps it
  // on the screen, unless given); `free`: no snapping, not even to the grid; `still`: the
  // axes it stays put on. Returns { left, top, guides, distances }.
  function move(q) {
    const others = spansOf(q);
    const { box, screen } = q;
    const size = { x: box.w, y: box.h };
    const most = { x: Math.max(0, q.most ? q.most.left : screen.w - box.w), y: Math.max(0, q.most ? q.most.top : screen.h - box.h) };
    const to = { x: box.left, y: box.top };
    const asked = { x: within(to.x, 0, most.x), y: within(to.y, 0, most.y) };
    const at = { ...asked };
    const boxAt = (p = at) => ({ ...box, left: p.x, top: p.y });
    // Nowhere off the screen, where it wasn't asked to be off it.
    const allowed = (axis) => (pos) => pos >= -1e-9 && pos <= most[axis] + 1e-9 && (pos + size[axis] <= length(screen, axis) + 1e-9 || asked[axis] + size[axis] > length(screen, axis));
    const loose = AXES.filter((axis) => !q.free && !(q.still && q.still[axis]));
    const unmet = [];
    for (const axis of loose) {
      const spot = nearest(movedSpots(q, axis, span(boxAt(asked), axis, null), others[axis]), asked[axis], allowed(axis));
      if (!spot) unmet.push(axis);
      at[axis] = within(spot ? spot.pos : gridded(q, to[axis]), 0, most[axis]);
    }
    // The row it's in is by where it now is the other way. With equal gaps one way already,
    // it doesn't go where it would be out of their row.
    if (isOn(q, "spacing")) {
      const evenly = (axis, p) => {
        const me = span(boxAt(p), axis, null);
        return equalGaps(others[axis].filter((o) => beside(me, o)), me).length > 0;
      };
      let had = null;
      for (const axis of unmet) {
        const me = { ...span(boxAt(), axis, null), a: asked[axis], b: asked[axis] + size[axis] };
        const keeps = (pos) => !had || evenly(had, { ...at, [axis]: pos });
        const spot = nearest(spacedSpots(me, others[axis]), asked[axis], (pos) => allowed(axis)(pos) && keeps(pos));
        if (!spot) continue;
        at[axis] = within(spot.pos, 0, most[axis]);
        had = axis;
      }
    }
    const end = boxAt();
    const guides = met(q, end, others);
    return { left: at.x, top: at.y, guides, distances: distancesOf(q, end, others, guides) };
  }

  // A box resized by its bottom right corner to `box`. `change`: which way its size can
  // change (both, unless given); `least`: its least w and h; `free` as above. Returns
  // { w, h, guides, distances }.
  function resize(q) {
    const others = spansOf(q);
    const { box, screen } = q;
    const start = { x: box.left, y: box.top };
    const size = { x: box.w, y: box.h };
    const least = { x: (q.least && q.least.w) || 0, y: (q.least && q.least.h) || 0 };
    const loose = AXES.filter((axis) => !(q.change && q.change[axis] === false));
    for (const axis of loose) {
      const edge = length(screen, axis);
      // As wide as there's room for: one wider would be moved back in by its own width.
      const most = axis === "x" ? Math.max(edge, start.x + least.x) : Infinity;
      const to = start[axis] + size[axis];
      const asked = within(to, start[axis] + least[axis], most);
      const spots = [];
      for (const line of (q.lines && q.lines[axis]) || []) spots.push({ pos: line, rank: 0 });
      if (isOn(q, "edges")) for (const line of [edge / 2, edge, ...others[axis].flatMap(linesOf)]) spots.push({ pos: line, rank: 1 });
      if (isOn(q, "sizes")) for (const s of others[axis]) spots.push({ pos: start[axis] + s.b - s.a, rank: 1 });
      const allowed = (pos) => pos >= start[axis] + least[axis] && pos <= most && (pos <= edge || asked > edge);
      const spot = q.free ? null : nearest(spots, asked, allowed);
      const end = spot ? spot.pos : q.free ? to : gridded(q, to);
      size[axis] = Math.max(least[axis], Math.min(end, most) - start[axis]);
    }
    const end = { ...box, w: size.x, h: size.y };
    const guides = [];
    for (const axis of loose) {
      const me = span(end, axis, null);
      // Only what the corner's edge meets: the others stay where they were.
      guides.push(...metLines(q, axis, [me.b], me, others[axis]));
      if (!isOn(q, "sizes")) continue;
      const alike = others[axis].filter((s) => same(s.b - s.a, size[axis]));
      // The width's mark in the upper part of the box, the height's to its right, so that
      // neither is on the other.
      const way = (s) => s.c + (s.d - s.c) * (axis === "x" ? 0.25 : 0.75);
      if (alike.length) guides.push({ kind: "size", axis, size: size[axis], parts: [me, ...alike].map((s) => ({ id: s.id, from: s.a, to: s.b, across: way(s) })), ids: alike.map((s) => s.id) });
    }
    return { w: size.x, h: size.y, guides, distances: distancesOf(q, end, others, guides) };
  }

  // One of your own lines dragged to `at` on its axis. Returns { at, guides }.
  function line(q) {
    const others = spansOf(q)[q.axis];
    const edge = length(q.screen, q.axis);
    const asked = within(q.at, 0, edge);
    let at = asked;
    if (!q.free) {
      const spots = isOn(q, "edges") ? [edge / 2, 0, edge, ...others.flatMap(linesOf)].map((pos) => ({ pos, rank: 1 })) : [];
      const spot = nearest(spots, asked, (pos) => pos >= 0 && pos <= edge);
      at = within(spot ? spot.pos : gridded(q, asked), 0, edge);
    }
    return { at, guides: metLines({ ...q, lines: null }, q.axis, [at], null, others) };
  }

  return { ALIGN_PX, KINDS, move, resize, line };
})();
