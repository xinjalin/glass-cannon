// The meter's newer row styles (settings → row style, beyond blocks and bars): what they
// share, and the few lines each has of its own. Their looks are in rowstyles.css.
//
// Blocks and bars are not here, and nothing here runs for them: `before` answers null at
// its first line when the row style has no entry below, and the meter then draws exactly
// as it always has. The same goes if anything here ever throws: it turns itself off for
// the session and the rows carry on plain.
//
// What a style may have:
//
//   mode "slide"    when places change, each row that moved starts from where it was and
//                   travels to where it is (opaque rows, passing over one another);
//        "settle"   it appears in its new place a little off toward where it came from
//                   and settles (see-through rows, which shouldn't cross each other);
//        none       rows change place at once, as blocks and bars do.
//   write(ctx)      its own few lines, run after every redraw of a fight's rows: text,
//                   data- attributes and custom properties on the elements a row already
//                   has (never new elements), written through ctx.update so that what
//                   hasn't changed isn't written again.
//
// The motion keeps to what the overlay can afford (every widget shares one thread, on a
// 120 Hz screen): only transform and opacity move, which the browser does without
// drawing anything again; every move is short, started by a change of places and over
// before the next can start; nothing moves while places hold. No move at all with reduced
// motion (Windows' setting), with "rows move when places change" off, while a fight's
// rows are first drawn or the view switches, when someone joins or leaves, when more than
// a dozen rows would move at once, or within a moment of the last move (two players
// trading places on every update would otherwise never stand still).
//
// A row that moves has data-move="up" or "down" for as long as it does.
//
// (A var, not a const: were this ever to throw while the page loads, app.js would find
// it undefined and draw plainly, where a const would leave a name it can't even ask
// about, and the meter would stop.)
var RowStyles = (() => {
  const styles = new Map();
  const root = document.documentElement;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  // The most rows that move at once, and the least time between two moves.
  const MOST_MOVERS = 12;
  const DWELL_MS = 400;
  let broken = false;
  let scene = "";
  let movedAt = 0;

  function fail(e) {
    broken = true;
    console.error("row styles turned off:", e);
  }
  const allowed = () => !calm.matches && !root.classList.contains("row-still") && !document.hidden;

  // Before the rows are put in their new order: the style's entry, and (only when the
  // same players are about to change places, and may move) where each row is now.
  function before(list, cache, players, shown) {
    if (broken) return null;
    const style = styles.get(root.dataset.rowStyle);
    if (!style) return null;
    try {
      const token = { style, first: null, top: 0 };
      // (A fight's first rows, another fight or another view: nothing to move from.)
      const fresh = shown !== scene;
      scene = shown;
      if (fresh || !style.mode || !allowed()) return token;
      // (Too soon after the last move: it would be dropped, so nothing is measured.)
      if (performance.now() - movedAt < DWELL_MS) return token;
      const order = [];
      const rowOf = new Map();
      for (const [id, r] of cache) rowOf.set(r.row, id);
      for (const child of list.children) if (rowOf.has(child)) order.push(rowOf.get(child));
      if (order.length !== players.length || order.every((id, i) => id === players[i].id) || players.some((p) => !cache.has(p.id))) return token;
      // (Measured from the list's own top, so a line appearing over the rows isn't a move.)
      token.top = list.getBoundingClientRect().top;
      token.first = new Map();
      for (const id of order) token.first.set(id, cache.get(id).row.getBoundingClientRect().top - token.top);
      return token;
    } catch (e) {
      fail(e);
      return null;
    }
  }

  // After they are: the style's own lines, then the move.
  function after(token, ctx) {
    if (!token || broken) return;
    try {
      if (token.style.write) token.style.write(ctx);
      if (token.first) move(token, ctx);
    } catch (e) {
      fail(e);
    }
  }

  function move(token, ctx) {
    const rows = [];
    for (const id of token.first.keys()) {
      const r = ctx.row(id);
      if (!r) continue;
      // (A row still on its way from the last change starts from where it has got to.)
      if (r.moving) r.moving.cancel();
      rows.push([id, r]);
    }
    const top = ctx.list.getBoundingClientRect().top;
    const box = ctx.list.getBoundingClientRect();
    const movers = [];
    for (const [id, r] of rows) {
      const rect = r.row.getBoundingClientRect();
      const dy = Math.round(token.first.get(id) - (rect.top - top));
      if (!dy) continue;
      // (Out of sight before and after: it has nothing to show.)
      if ((rect.bottom < box.top && rect.bottom + dy < box.top) || (rect.top > box.bottom && rect.top + dy > box.bottom)) continue;
      movers.push([r, dy, rect.height]);
    }
    const now = performance.now();
    if (!movers.length || movers.length > MOST_MOVERS || now - movedAt < DWELL_MS) return;
    movedAt = now;
    // Shorter than the time to the next update (the "live" rate counted as five a second).
    const most = 0.6 * Math.max(200, ctx.interval || 500);
    const slide = token.style.mode === "slide";
    const duration = Math.round(Math.min(slide ? token.style.duration || 220 : 160, most));
    for (const [r, dy, height] of movers) {
      const off = slide ? dy : Math.max(-height * 0.4, Math.min(height * 0.4, dy));
      const frames = slide ? [{ transform: `translateY(${dy}px)` }, { transform: "none" }] : [{ transform: `translateY(${Math.round(off)}px)`, opacity: 0.6 }, { transform: "none", opacity: 1 }];
      const moving = r.row.animate(frames, { duration, easing: slide ? "cubic-bezier(0.22, 0.8, 0.26, 1)" : "ease-out" });
      r.moving = moving;
      r.row.dataset.move = dy > 0 ? "up" : "down";
      const done = () => {
        if (r.moving !== moving) return;
        r.moving = null;
        delete r.row.dataset.move;
      };
      moving.finished.then(done, done);
    }
  }

  return {
    // A style's entry: { mode, duration, write }.
    define: (name, style) => styles.set(name, style || {}),
    before,
    after,
    // Whether going from one row style to another needs the rows made again: when either
    // is one of these (what it wrote on the rows must go, or isn't there yet).
    switched: (was, now) => !broken && (styles.has(was) || styles.has(now)),
  };
})();

// ---------------------------------------------------------------- cards

// Cards: every player a plate of its own, sliding to its new place when places change, the
// one going up passing over the others. Its fill is the meter's own --pct, drawn at once
// (as bars). Its own lines: how long this slide lasts, so the backing under a sliding card
// (rowstyles.css) fades for exactly that long, at any update rate; and which cards going
// down pass over a card that does not go up (several places changing at once), so they
// get a backing too and their text never lies over another card's.
RowStyles.define("cards", {
  mode: "slide",
  duration: 220,
  write(ctx) {
    // (The same sum as the slide's own length: never more than 0.6 of the time to the next update.)
    const ms = `${Math.round(Math.min(220, 0.6 * Math.max(200, ctx.interval || 500)))}ms`;
    // Each card's place at the last redraw (kept on the row, so a remade row starts afresh)
    // and now; only cards seen at both count.
    const places = [];
    let moved = false;
    ctx.rows.forEach((p, i) => {
      const r = ctx.row(p.id);
      if (!r) return;
      const was = r.shown["cards-at"];
      const known = typeof was === "number";
      places.push([r, known ? was : i, i, known]);
      if (known && was !== i) moved = true;
    });
    for (const [r, was, now, known] of places) {
      ctx.update(r, "cards-ms", ms, (v) => r.row.style.setProperty("--cards-ms", v));
      // (Only when places changed: a redraw between changes leaves the marks as they are.)
      if (moved) {
        // Going down past a card that was under it and ends over it without going up.
        const over = known && now > was && places.some(([, w, n, k]) => k && w > was && n < now && n >= w);
        ctx.update(r, "cards-cross", over, (v) => {
          if (v) r.row.dataset.cardsCross = "";
          else delete r.row.dataset.cardsCross;
        });
      }
      ctx.update(r, "cards-at", now, () => {});
    }
  },
});

// ---------------------------------------------------------------- hairline

// Hairline: its look is all in the stylesheet (the row's --pct places the line), so it has
// no lines of its own to write. Rows are see-through, so they settle rather than slide.
RowStyles.define("hairline", { mode: "settle" });

// ---------------------------------------------------------------- tower

// Timing tower: in the damage view, how far each player is behind the leader in the last
// cell (the leader keeps its share, and so do the healing and taken views, where a gap
// reads oddly); and an arrow on a row for a moment after it gained or lost a place. An
// arrow that has had its time is taken off at the next redraw (a running fight redraws
// on every update, and a fight that ends is another scene, which takes them all off): no
// timer. When someone joins or leaves, everyone below shifts a place; that is no
// overtake, so that redraw marks nobody.
RowStyles.define(
  "tower",
  (() => {
    const HOLD_MS = 1200;
    // The fight and view the places were last noted for, and how many rows it had.
    let scene = "";
    let count = 0;
    // At most five characters with its sign ("−999", "−1.6K", "−36K", "−1.2M", "−12M"),
    // so the column never needs more room than a share does.
    const short = (g) => {
      if (g >= 9.95e12) return `${Math.min(999, Math.round(g / 1e12))}T`;
      if (g >= 999.5e9) return `${(g / 1e12).toFixed(1)}T`;
      if (g >= 9.95e9) return `${Math.round(g / 1e9)}B`;
      if (g >= 999.5e6) return `${(g / 1e9).toFixed(1)}B`;
      if (g >= 9.95e6) return `${Math.round(g / 1e6)}M`;
      if (g >= 999500) return `${(g / 1e6).toFixed(1)}M`;
      if (g >= 9950) return `${Math.round(g / 1e3)}K`;
      if (g >= 999.5) return `${(g / 1e3).toFixed(1)}K`;
      return String(Math.round(g));
    };
    return {
      mode: "slide",
      duration: 200,
      write(ctx) {
        const now = performance.now();
        const key = `${ctx.enc.start_us}/${ctx.view}/${ctx.live}`;
        const all = ctx.rows.map((p) => ctx.row(p.id));
        const fresh = key !== scene;
        // The same players as at the last redraw of this fight: only then is a new place
        // an overtake.
        const same = !fresh && all.length === count && all.every((r) => r && r.shown["tower-place"] != null);
        scene = key;
        count = all.length;
        // (The leader's own rate, not ctx.top, which is 1 while nobody has dealt any.)
        const lead = ctx.view === "damage" && ctx.rows.length ? ctx.rows[0].dps || 0 : 0;
        ctx.rows.forEach((p, i) => {
          const r = all[i];
          if (!r) return;
          // (A row level with the leader, to the whole point, is a joint leader: it keeps
          // its share as the leader does, rather than showing "−0".)
          const behind = lead - p.dps;
          ctx.update(r, "tower-gap", i && lead > 0 && behind >= 0.5 ? `−${short(behind)}` : "", (v) => {
            if (v) r.share.dataset.towerGap = v;
            else delete r.share.dataset.towerGap;
          });
          const was = r.shown["tower-place"];
          r.shown["tower-place"] = i;
          if (fresh) r.shown["tower-until"] = 0;
          else if (same && was !== i) {
            r.shown["tower-to"] = i < was ? "up" : "down";
            r.shown["tower-until"] = now + HOLD_MS;
          }
          ctx.update(r, "tower-arrow", now < (r.shown["tower-until"] || 0) ? r.shown["tower-to"] : "", (v) => {
            if (v) r.row.dataset.towerArrow = v;
            else delete r.row.dataset.towerArrow;
          });
        });
      },
    };
  })(),
);

// ---------------------------------------------------------------- podium

// Podium: the first three on plinths, the rest a compact list (rowstyles.css). Rows slide
// to their new places. Its own lines: which view each row is drawn for, so the plinths'
// numerals can be quiet ones where first is no prize (damage taken).
RowStyles.define("podium", {
  mode: "slide",
  duration: 220,
  write(ctx) {
    const view = String(ctx.view || "damage");
    for (const p of ctx.rows || []) {
      const r = p && ctx.row(p.id);
      if (!r) continue;
      ctx.update(r, "podium-view", view, (v) => {
        r.row.dataset.podiumView = v;
      });
    }
  },
});

// ---------------------------------------------------------------- rival

// Rival: every row measured against you, or against the leader when you are not in the
// list or have done nothing yet (a difference from nothing means nothing). Not in the
// damage-taken view (there the one above you is nobody to catch): its rows keep plain
// bars and their share, as do a fight's rows before anyone has a rate.
RowStyles.define("rival", {
  mode: "settle",
  write(ctx) {
    const { rows, row, update } = ctx;
    // A player's rate, or 0 when it is missing, not a number or not above nothing.
    const rate = (p) => (p && Number.isFinite(p.dps) && p.dps > 0 ? p.dps : 0);
    const mine = ctx.self && rate(ctx.self) ? ctx.self : null;
    const ref = ctx.view === "taken" ? null : mine || rows.find((p) => rate(p) > 0) || null;
    const at = ref ? rows.indexOf(ref) : -1;
    const base = rate(ref);
    // How far each player is from the reference, as a part of its rate (1 = twice it).
    const off = (p) => (base ? Math.max(-1, Math.min(9.99, rate(p) / base - 1)) : 0);
    // A full bar is the largest difference in view, and never less than a quarter: a few
    // percent apart stays a short bar, even when nobody is further off.
    let most = 0.25;
    if (ref) for (const p of rows) most = Math.max(most, Math.abs(off(p)));
    rows.forEach((p, i) => {
      const r = row(p.id);
      if (!r) return;
      const you = p === ref;
      const d = ref && !you ? off(p) : 0;
      const gap = Math.abs(d);
      // Which way: by the numbers; level with the reference, by the place in the list.
      const ahead = d > 0 || (d === 0 && i < at);
      // The bar: 0 for the reference, up to 1 for a player ahead, down to -1 for one behind.
      update(r, "rival-rel", !ref ? "" : you ? "0" : ((ahead ? 1 : -1) * Math.max(0.02, gap / most)).toFixed(2), (v) => (v ? r.meter.style.setProperty("--rel", v) : r.meter.style.removeProperty("--rel")));
      // The last cell: "+12%" ahead, "−8%" behind ("+0.4%" under one percent, "=" for
      // level, never "−0%"); the reference's own row keeps its share.
      const by = gap < 0.00995 ? (gap * 100).toFixed(1) : Math.min(999, Math.round(gap * 100));
      update(r, "rival-gap", !ref || you ? "" : gap < 0.0005 ? "=" : `${ahead ? "+" : "−"}${by}%`, (v) => (v ? (r.share.dataset.gap = v) : delete r.share.dataset.gap));
      // Where the row stands: yours, the one to catch, ahead, behind ("free": measured
      // against the leader, and nobody steps back).
      update(r, "rival-vs", !ref ? "" : !mine ? "free" : you ? "you" : i === at - 1 ? "catch" : i < at ? "ahead" : "behind", (v) => (v ? (r.row.dataset.vs = v) : delete r.row.dataset.vs));
    });
    // You gained a place in a running fight (nobody left the list, and not the first rows
    // of another fight or view): your row is marked for half a second of the fight's
    // clock, and not again for a few seconds; not at all when updates come faster than
    // the flash is long, nor while you are not the one everything is measured against.
    const me = ctx.self && row(ctx.self.id);
    if (me) {
      const s = me.shown;
      const place = rows.indexOf(ctx.self);
      const scene = `${ctx.enc.start_us}/${ctx.view}`;
      const same = s.rivalScene === scene;
      const calm = ctx.live && mine && ref === mine && ctx.interval >= 400;
      if (!same || !calm) s.rivalAt = undefined;
      else if (s.rivalPlace > place && s.rivalCount <= rows.length && !(ctx.clock - s.rivalAt < 3)) s.rivalAt = ctx.clock;
      s.rivalScene = scene;
      s.rivalPlace = place;
      s.rivalCount = rows.length;
      const since = ctx.clock - s.rivalAt;
      update(me, "rival-gain", since >= 0 && since < 0.45, (on) => (on ? (me.row.dataset.gain = "") : delete me.row.dataset.gain));
    }
  },
});

// ---------------------------------------------------------------- tiles

// Tiles: no lines of its own. A tile that changes line settles into its new place (the
// shared kit: a short way up or down, never sideways); a swap inside one line is at once.
RowStyles.define("tiles", { mode: "settle" });

// ---------------------------------------------------------------- ladder

// Ladder: where a run of lights starts and ends on each row whose count changed (so one
// light changing fades at once, and several run from the first to the last), and when
// there is no run at all: at the fast update rates (it would never rest), in a saved
// fight, when another fight or view is drawn over the same rows or someone joins or
// leaves (a scope switch), and when a great many lights change in one update (the leader
// spiking). Also the size of one screen pixel, which the lights' width is rounded to.
// Counted from what was last drawn.
RowStyles.define("ladder", {
  mode: "settle",
  write(ctx) {
    const segments = ctx.SEGMENTS || 12;
    const scene = `${ctx.enc.start_us}/${ctx.view}/${ctx.live ? 1 : 0}/${ctx.rows.length}`;
    const dp = `${Math.round(1e5 / (window.devicePixelRatio || 1)) / 1e5}px`;
    const drawn = [];
    let changed = 0;
    let fresh = false;
    for (const p of ctx.rows) {
      const r = ctx.row(p.id);
      if (!r) continue;
      drawn.push(r);
      // (The meter's own count of lit lights; a row with no figure counts as none lit.)
      const lit = Number.isFinite(r.shown.lit) ? r.shown.lit : 0;
      const had = r.shown["ladder-lit"];
      ctx.update(r, "ladder-dp", dp, (v) => r.row.style.setProperty("--ladder-dp", v));
      ctx.update(r, "ladder-scene", scene, () => {
        if (had != null) fresh = true;
      });
      ctx.update(r, "ladder-lit", lit, () => {
        if (had == null) return;
        changed += Math.abs(lit - had);
        ctx.update(r, "ladder-a", Math.min(had, lit), (v) => r.row.style.setProperty("--ladder-a", String(v)));
        ctx.update(r, "ladder-b", Math.max(had, lit) - 1, (v) => r.row.style.setProperty("--ladder-b", String(v)));
      });
    }
    // (About two and a half rows' worth of lights at once is the most that run: a whole
    // party's lights running down when the leader spikes, but not a raid's.)
    const snap = fresh || !ctx.live || !(ctx.interval >= 400) || changed > 2.5 * segments;
    for (const r of drawn) ctx.update(r, "ladder-snap", snap, (on) => r.row.toggleAttribute("data-ladder-snap", on));
  },
});

// ---------------------------------------------------------------- stigma

// Stigma stones: the stone at the edge of a row's charge fades to its new state (the fade
// itself is in rowstyles.css). These lines only say when it must not: rows marked
// data-stigma-snap switch their stones at once. That is every row when the fight or the
// view has just changed (the same rows, drawn for other numbers) or someone has joined,
// when more than six rows change in one update (the leader spiking: no burst of fades), at
// the fastest update rate, and in a saved fight. Counted from the blocks the meter itself
// last lit; what was last drawn is kept on the rows.
RowStyles.define("stigma", {
  mode: "settle",
  write(ctx) {
    // (Live or saved is part of the scene: the same fight seen the other way is drawn anew.)
    const scene = `${ctx.enc.start_us}/${ctx.view}/${ctx.live}`;
    let fresh = false;
    let changed = 0;
    const seen = [];
    for (const p of ctx.rows) {
      const r = ctx.row(p.id);
      if (!r) continue;
      ctx.update(r, "stigmaScene", scene, () => {
        fresh = true;
      });
      ctx.update(r, "stigmaLit", r.shown.lit, () => {
        changed += 1;
      });
      seen.push(r);
    }
    const snap = fresh || !ctx.live || ctx.interval < 250 || changed > 6;
    for (const r of seen) ctx.update(r, "stigmaSnap", snap, (on) => r.row.toggleAttribute("data-stigma-snap", on));
  },
});

// ---------------------------------------------------------------- pulse

// Pulse: each row's twelve blocks as a chart of that player's last minute. One column is
// one closed 5 s stretch of the fight's own clock, the newest on the right; the heights
// share one scale across the rows shown.
//
// The meter only ever has totals, so the chart is kept here: at every redraw, what each
// player has gained since the last one goes into the stretches that time covers. All
// three views are kept at once (the fight carries them all), so switching view shows a
// chart straight away. What was not watched (the fight before this style was chosen, the
// time spent in the party view or on a saved fight) is only known as a sum: it is spread
// evenly over the stretches it covers and those columns are marked (data-pulse="est",
// drawn fainter), as are the columns from before the fight began. (The fight's clock
// stops while nobody hits; what a watched redraw finds after such a lull is put in the
// last moments, not spread over the lull.)
//
// Nothing is written between rolls: a row's columns are written again only when a stretch
// closes, the scale changes or the block size does (at most 12 heights and 12 marks a row,
// each only if it changed: 240 heights for 20 players, once every 5 s). No timer; a roll
// happens in the redraw that first sees the fight's clock past the mark.
//
// A fight the chart was not kept for (a saved one) gets no data-hist, and its rows show
// the blocks as they are.
RowStyles.define(
  "pulse",
  (() => {
    // Seconds in a column.
    const STRETCH = 5;
    // Where each view's rows are in the fight.
    const VIEWS = { damage: "players", healing: "healing", taken: "taken" };
    // Someone first seen with more hits than this was there before (the scope widened):
    // their sum is from the fight's start, not from the last redraw.
    const FEW = 12;
    // The fight the charts are of (its start), its clock at the last redraw, the stretch
    // that is open, and each view's players: { total, at, sum[], est[] }, sum[n] the open
    // stretch and sum[0..n-1] the closed ones shown.
    let fight = null;
    let seen = 0;
    let head = 0;
    let kept = null;
    // Counts the changes to closed stretches, so the rows are written again after one.
    let rev = 0;
    // When this fight was last recorded (performance.now()), or null.
    let lastWall = null;

    function begin(start) {
      fight = start;
      seen = 0;
      lastWall = null;
      head = 0;
      rev++;
      kept = { damage: new Map(), healing: new Map(), taken: new Map() };
    }

    // Whether the fight's figures were counted again (another scope, other targets): a
    // total or the clock went down.
    function recounted(enc, clock) {
      if (clock < seen) return true;
      for (const view in VIEWS) {
        for (const p of enc[VIEWS[view]] || []) {
          const s = kept[view].get(p.id);
          if (s && p.damage < s.total) return true;
        }
      }
      return false;
    }

    function record(enc, clock, n) {
      // Seconds on the wall since the last redraw of this fight (none yet: as long as it
      // takes).
      const t = performance.now();
      const wall = lastWall === null ? Infinity : (t - lastWall) / 1000;
      lastWall = t;
      const now = Math.floor(clock / STRETCH);
      const by = now - head;
      if (by > 0) {
        for (const view in VIEWS) {
          for (const s of kept[view].values()) {
            for (let k = 0; k <= n; k++) {
              s.sum[k] = k + by <= n ? s.sum[k + by] : 0;
              s.est[k] = k + by <= n ? s.est[k + by] : false;
            }
          }
        }
        head = now;
      }
      // (Whether a closed stretch, one that is drawn, got anything.)
      let changed = false;
      for (const view in VIEWS) {
        for (const p of enc[VIEWS[view]] || []) {
          let s = kept[view].get(p.id);
          // (Someone who was there before we saw them: from the fight's start.)
          if (!s) {
            const before = p.hits > FEW;
            s = { total: 0, at: before ? 0 : seen, sum: new Array(n + 1).fill(0), est: new Array(n + 1).fill(false) };
            kept[view].set(p.id, s);
          }
          const more = p.damage - s.total;
          if (more > 0) {
            // The fight's clock is its first counted hit to its last: it stands still
            // while nobody hits (a boss's untargetable phase) and jumps when they start
            // again. What came in since the last redraw came in since then, so while
            // the rows are being watched it can't be older than that time on the wall
            // (and a second's slack): the lull stays empty and the burst after it is
            // where it was. (Only for someone who was in the list at the last redraw: one
            // who was out of it for a while, say while the scope was narrower, has their
            // damage from all that time, which is spread over it.)
            const from = s.at === seen ? Math.max(s.at, clock - wall - 1) : s.at;
            const span = clock - from;
            // Longer than a column: nobody was watching, the shape isn't known.
            const rough = span > STRETCH;
            if (span <= 0) s.sum[n] += more;
            else {
              for (let b = Math.max(Math.floor(from / STRETCH), now - n); b <= now; b++) {
                const part = Math.min(clock, (b + 1) * STRETCH) - Math.max(from, b * STRETCH);
                if (part <= 0) continue;
                const k = n - (now - b);
                s.sum[k] += (more * part) / span;
                if (rough) s.est[k] = true;
                if (k < n) changed = true;
              }
            }
            s.total = p.damage;
          }
          s.at = clock;
        }
      }
      if (changed) rev++;
      seen = clock;
    }

    return {
      mode: "settle",
      write(ctx) {
        const enc = ctx.enc;
        const n = ctx.SEGMENTS;
        const clock = ctx.clock;
        // Every fight's rows (a saved one's too): the death count, copied from the name
        // (where the meter keeps it) onto the name's box, where the mark is drawn so that
        // a cut name doesn't take it with it.
        for (const p of ctx.rows) {
          const r = ctx.row(p.id);
          if (!r) continue;
          const box = r.name.parentElement;
          const deaths = r.name.dataset.deaths;
          ctx.update(r, "pulse-deaths", deaths === undefined ? null : deaths, (v) => {
            if (v === null) delete box.dataset.pulseDeaths;
            else box.dataset.pulseDeaths = v;
          });
        }
        // A running fight is kept from its first redraw; one that has ended keeps the chart
        // it had, as long as its figures are the ones it was kept for (not counted again
        // for another scope or other targets); any other fight has none. An ended fight
        // only takes in what came with its clock moving on (its last hits).
        if (ctx.live && (enc.start_us !== fight || recounted(enc, clock))) begin(enc.start_us);
        const mine = kept !== null && enc.start_us === fight && (ctx.live || !recounted(enc, clock));
        if (mine && (ctx.live || clock > seen)) record(enc, clock, n);
        if (!mine) {
          for (const p of ctx.rows) {
            const r = ctx.row(p.id);
            if (r) ctx.update(r, "pulse-hist", "", () => delete r.row.dataset.hist);
          }
          return;
        }

        // The scale: the largest closed stretch of any row shown.
        const cols = kept[ctx.view] || kept.damage;
        let most = 1;
        for (const p of ctx.rows) {
          const s = cols.get(p.id);
          if (s) for (let k = 0; k < n; k++) if (s.sum[k] > most) most = s.sum[k];
        }
        // A column's full height in device pixels (two blocks and a gap, the sizes the meter
        // set on the root), so every height written is a whole number of them.
        const root = document.documentElement;
        const dpr = window.devicePixelRatio || 1;
        const size = (name, or) => parseFloat(root.style.getPropertyValue(name)) || or;
        const tall = Math.max(2, Math.round((2 * size("--seg-h", 8) + size("--seg-gap", 2)) * dpr));
        const stub = Math.min(tall, Math.max(1, Math.round(dpr)));
        const roll = `${fight}/${ctx.view}/${head}/${most}/${tall}/${rev}`;
        for (const p of ctx.rows) {
          const r = ctx.row(p.id);
          if (!r) continue;
          ctx.update(r, "pulse-hist", "1", () => (r.row.dataset.hist = ""));
          ctx.update(r, "pulse-roll", roll, () => {
            const s = cols.get(p.id);
            for (let k = 0; k < n; k++) {
              // (Before the fight began, or a row with nothing kept: a faint foot.)
              const blank = !s || head - n + k < 0;
              // Eased a little (the power), so the lower rows keep a shape.
              const h = blank ? stub : Math.max(stub, Math.round(Math.pow(s.sum[k] / most, 0.75) * tall));
              ctx.update(r, "pulse-h" + k, h / tall, (v) => r.segs[k].style.setProperty("--pulse-h", v));
              ctx.update(r, "pulse-est" + k, blank || s.est[k] ? "est" : "", (v) => {
                if (v) r.segs[k].dataset.pulse = v;
                else delete r.segs[k].dataset.pulse;
              });
            }
          });
        }
      },
    };
  })(),
);

// ---------------------------------------------------------------- ledger

// Ledger: each row's own figures, written into the first blocks of its strip (this style
// shows them as table cells), each with its column's name, and a mark on the highest of
// each column (every player whose figure reads the same as the highest one's). Which
// figures, and in what order, is chosen in the settings (columns), for the damage view:
// crit, back and max unless changed. Attributes only, and only when a value changed. Rates
// count hits, as the analysis window's do. Healing and damage taken carry no crits or
// positions, so those views show the total, the biggest one, and how many, whatever was
// chosen. A figure the fight doesn't carry (one saved before outcomes were kept: hits, but
// not one outcome) is left empty, never shown as 0%.
// Rows change places at once: this style has no motion.
{
  // A number in five characters at most, and a count in four, however large (nothing for one
  // that isn't a number at all). From a thousand on in three figures: 1.23M, 12.3M, 123M, 1.23B.
  const SIGNS = [[999.5e9, 1e12, "T"], [999.5e6, 1e9, "B"], [999500, 1e6, "M"]];
  const wide = (n) => {
    if (!n || !Number.isFinite(n)) return "";
    for (const [from, one, sign] of SIGNS) if (n >= from) return (n / one).toFixed(n >= 99.95 * one ? 0 : n >= 9.995 * one ? 1 : 2) + sign;
    return n >= 99950 ? `${Math.round(n / 1e3)}K` : n >= 10000 ? `${(n / 1e3).toFixed(1)}K` : Math.round(n).toLocaleString("en-US");
  };
  const count = (n) => {
    if (!Number.isFinite(n)) return "";
    for (const [from, one, sign] of SIGNS) if (n >= from) return (n / one).toFixed(n >= 9.95 * one ? 0 : 1) + sign;
    return n >= 10000 ? `${Math.round(n / 1e3)}K` : String(Math.round(n));
  };
  const rate = (x) => (!Number.isFinite(x) ? "" : `${Math.round(x * 100)}%`);
  // How many of a row's hits (or casts) were something; null when the fight doesn't say.
  const told = (p, key) => {
    const o = p.outcomes || {};
    const kept = p.hits > 0 && !!(o.casts || o.crits || o.back || o.front || o.perfect || o.double || o.multi || o.multi_hits);
    return kept ? o[key] || 0 : null;
  };
  const of = (key) => (p) => {
    const n = told(p, key);
    return n === null ? null : n / p.hits;
  };
  // The columns there are, by the settings' names for them: heading, figure, how it's
  // written, and which of the three widths it needs.
  const FIGURES = {
    crit: ["crit", of("crits"), rate, "rate"],
    back: ["back", of("back"), rate, "rate"],
    front: ["front", of("front"), rate, "rate"],
    perfect: ["perf", of("perfect"), rate, "rate"],
    double: ["dbl", of("double"), rate, "rate"],
    multi: ["multi", of("multi"), rate, "rate"],
    hits: ["hits", (p) => p.hits, count, "count"],
    casts: ["casts", (p) => told(p, "casts"), count, "count"],
    // (Casts a minute of the fight. Not before its first seconds are over: they'd say hundreds.)
    cpm: ["cpm", (p, ctx) => (told(p, "casts") === null || !(ctx.clock >= 5) ? null : (told(p, "casts") * 60) / ctx.clock), count, "count"],
    avg: ["avg", (p) => (p.hits > 0 ? p.damage / p.hits : null), wide, "wide"],
    max: ["max", (p) => p.max_hit, wide, "wide"],
    landed: ["land", (p) => (told(p, "missed") === null ? null : p.hits / (p.hits + told(p, "missed"))), rate, "rate"],
    damage: ["dmg", (p) => p.damage, wide, "wide"],
  };
  const TOTAL = ["total", (p) => p.damage, wide, "wide"];
  const flow = { healing: [TOTAL, FIGURES.max, ["ticks", FIGURES.hits[1], count, "count"]], taken: [TOTAL, FIGURES.max, FIGURES.hits] };
  const USUAL = "crit,back,max";
  // The most each kind can be. A number past it, or under nothing, is a fault somewhere: it is
  // left out, or it would be the column's highest and what every other bar is measured by.
  const MOST = { rate: 9.995, count: 999.5e12, wide: 999.5e12 };

  RowStyles.define("ledger", {
    write(ctx) {
      const { look, columns } = ctx.ledger || { look: "table", columns: USUAL.split(",") };
      const damage = ctx.view === "damage";
      const cols = damage ? columns.filter((id) => Object.hasOwn(FIGURES, id)).slice(0, ctx.SEGMENTS).map((id) => FIGURES[id]) : flow[ctx.view] || flow.taken;
      // The table with its three usual figures has steps of its own as it narrows. Any other
      // set, and any other look, is marked as such: its cells are laid out by their kind,
      // and told how many of each kind there are up to them, which is what the sheet of
      // styles needs to drop those off the end that there's no room for.
      const usual = look === "table" && (!damage || columns.join() === USUAL);
      const bars = look === "bars";
      const upTo = cols.map((_, i) => cols.slice(0, i + 1).filter((c) => c[3] === "wide").length);
      // The rate column's name: what it is a rate of.
      const unit = { damage: "dps", healing: "hps", taken: "dtps" }[ctx.view] || "dps";
      const values = ctx.rows.map((p) =>
        cols.map(([, get, , kind]) => {
          const n = get(p, ctx);
          return n >= 0 && n < MOST[kind] ? n : null;
        }),
      );
      const most = cols.map((_, i) => Math.max(0, ...values.map((v) => v[i] || 0)));
      const best = cols.map(([, , show], i) => show(most[i]));
      ctx.rows.forEach((p, n) => {
        const r = ctx.row(p.id);
        if (!r) return;
        // Sets an attribute, or takes it off again (undefined).
        const put = (key, el, name, value) =>
          ctx.update(r, key, value, (v) => {
            if (v === undefined) delete el.dataset[name];
            else el.dataset[name] = v;
          });
        // The same for a custom property.
        const set = (key, el, name, value) =>
          ctx.update(r, key, value, (v) => {
            if (v === undefined) el.style.removeProperty(name);
            else el.style.setProperty(name, v);
          });
        put("ledger-rate", r.dps, "k", unit);
        put("ledger-set", r.row, "figures", usual ? undefined : String(cols.length));
        // (The cells past the last column too: they may have been in use a moment ago.)
        r.segs.forEach((cell, i) => {
          const col = cols[i];
          const value = col && values[n][i];
          const text = col && col[2](value);
          put(`ledger-k${i}`, cell, "k", col && col[0]);
          put(`ledger-v${i}`, cell, "v", text);
          put(`ledger-b${i}`, cell, "best", col && ctx.rows.length > 1 && !!value && text === best[i] ? "" : undefined);
          put(`ledger-t${i}`, cell, "kind", col && !usual ? col[3] : undefined);
          set(`ledger-n${i}`, cell, "--lg-n", col && !usual ? String(i + 1 - upTo[i]) : undefined);
          set(`ledger-w${i}`, cell, "--lg-w", col && !usual ? String(upTo[i]) : undefined);
          // How long the bar behind it is: against the column's highest.
          set(`ledger-p${i}`, cell, "--v", col && bars ? String(most[i] > 0 ? Math.round(((value || 0) / most[i]) * 100) / 100 : 0) : undefined);
        });
      });
    },
  });
}

// ---------------------------------------------------------------- terminal

// Terminal: a plain text readout, all of it in rowstyles.css. Nothing of its own to
// write on the rows and no move when places change (rows change line at once, as blocks
// and bars do): the entry is only here so the rows are made again on a switch of style.
RowStyles.define("terminal", {});
