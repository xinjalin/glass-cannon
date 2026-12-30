// Skills (and effects) as icons to pick, and the picked ones in a row to put in order: for the
// action bars' settings (barsettings.js) and the party cooldowns' (partycooldownssettings.js).
// Drawn by barsettings.css's .bs-picks, .bs-pick and .bs-on. Loaded after pagekit.js and before
// the page's own script. It asks for nothing but icons, and keeps nothing but whether one is
// being dragged.
//
//   SkillPicks.pick(choice, extra, redraw)   an icon to pick: { id, name, icon_key, source, desc }
//   SkillPicks.describe(b)                   its tooltip put together again, what it does last
//   SkillPicks.list(ids, meta, how)          the picked ones, `meta` by ID; how:
//       change(ids)   what they are after a move, one taken off, or a mark added
//       redraw        draws the page again (an icon has come)
//       marks         gaps and new rows can be put among them
//       keys          the arrow keys, Home and End move the one with the focus, Delete takes it off
//       empty         what it says with none
//   SkillPicks.dragging()                    one's being dragged now
const SkillPicks = (() => {
  // The marks among a bar's skills: a gap, and a new row.
  const GAP = 1;
  const ROW = 2;

  // A skill's or effect's icon to pick (or one on the bar).
  function pick(choice, extra, redraw) {
    const b = el("button", `bs-pick${extra ? ` ${extra}` : ""}`);
    b.type = "button";
    b.dataset.key = String(choice.id);
    b.append(iconFor(choice.icon_key, choice.name || "?", redraw));
    // An effect says where it comes from, to tell apart ones that look alike, and, on a
    // line of its own, what it does (the game's words), when that's known.
    b.title = (choice.name || `#${choice.id}`) + (choice.source ? ` · ${choice.source}` : "");
    b.dataset.desc = choice.desc || "";
    describe(b);
    return b;
  }

  // A pick's tooltip with what it does under it: put on again after the tooltip's first line
  // is changed ("· click to add"), so the description stays last.
  function describe(b) {
    const head = b.title.split("\n")[0];
    b.title = b.dataset.desc ? `${head}\n${b.dataset.desc}` : head;
  }

  // Where the one at `i` goes by a key, or -1.
  function placeBy(key, i, n) {
    if (key === "ArrowLeft" || key === "ArrowUp") return i - 1;
    if (key === "ArrowRight" || key === "ArrowDown") return i + 1 < n ? i + 1 : -1;
    if (key === "Home") return 0;
    if (key === "End") return n - 1;
    return -1;
  }

  // The picked ones, drawn to drag about: `ids` in order. Dragged with the pointer (the app's
  // window takes the page's own drag and drop for files): a click takes one off, a drag puts
  // it before or after the one it's dropped on.
  let dragging = false;
  function list(ids, meta, { change, redraw, marks = false, keys = false, empty = "Nothing yet: click one below." }) {
    const out = ids.map((id, i) => {
      const mark = id === GAP || id === ROW;
      const b = mark ? el("button", `bs-pick bs-mark ${id === ROW ? "row" : "gap"}`, id === ROW ? "Row" : "Gap") : pick(meta.get(id) || { id, name: null, icon_key: null }, "", redraw);
      b.type = "button";
      b.dataset.key = `${id}-${ids.slice(0, i).filter((other) => other === id).length}`;
      const what = mark ? (id === ROW ? "A new row" : "A gap") : b.title.split("\n")[0];
      b.title = `${what} · ${keys ? "drag it or use the arrow keys" : "drag"} to move it · click to take it off`;
      if (!mark) describe(b);
      const takeOff = () => change(ids.filter((_, j) => j !== i));
      // From the keyboard (Enter or Space): off.
      b.addEventListener("click", (e) => e.detail === 0 && takeOff());
      if (keys)
        b.addEventListener("keydown", (e) => {
          if (e.ctrlKey || e.altKey || e.metaKey) return;
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            takeOff();
            return;
          }
          const to = placeBy(e.key, i, ids.length);
          if (to < 0 && !e.key.startsWith("Arrow")) return;
          e.preventDefault();
          if (to < 0 || to === i) return;
          const next = [...ids];
          next.splice(to, 0, ...next.splice(i, 1));
          change(next);
        });
      b.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const start = { x: e.clientX, y: e.clientY };
        const items = [...b.parentElement.querySelectorAll(".bs-pick")];
        let moved = false;
        let to = null;
        try {
          b.setPointerCapture(e.pointerId);
        } catch {
          // Moves still come while the pointer's over it.
        }
        const clear = () => {
          for (const x of items) x.classList.remove("drop-before", "drop-after");
        };
        const move = (m) => {
          if (!moved && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 5) return;
          moved = true;
          dragging = true;
          b.classList.add("dragging");
          clear();
          to = null;
          // The one under the pointer (or the nearest in its row): before it on its left
          // half, after it on its right.
          let best = null;
          for (const [j, x] of items.entries()) {
            const r = x.getBoundingClientRect();
            if (m.clientY < r.top - 4 || m.clientY > r.bottom + 4) continue;
            const d = Math.abs(m.clientX - (r.left + r.width / 2));
            if (!best || d < best.d) best = { j, x, r, d };
          }
          if (!best) return;
          const after = m.clientX > best.r.left + best.r.width / 2;
          to = best.j + (after ? 1 : 0);
          if (to === i || to === i + 1) {
            to = null;
            return;
          }
          best.x.classList.add(after ? "drop-after" : "drop-before");
        };
        const up = () => {
          b.removeEventListener("pointermove", move);
          b.removeEventListener("pointerup", up);
          b.removeEventListener("pointercancel", cancel);
          b.classList.remove("dragging");
          clear();
          dragging = false;
          if (!moved) return takeOff();
          if (to == null) return;
          const next = [...ids];
          const [one] = next.splice(i, 1);
          next.splice(to > i ? to - 1 : to, 0, one);
          change(next);
        };
        const cancel = () => {
          moved = true;
          to = null;
          up();
        };
        b.addEventListener("pointermove", move);
        b.addEventListener("pointerup", up);
        b.addEventListener("pointercancel", cancel);
      });
      return b;
    });
    if (marks) {
      const more = el("span", "bs-add-marks");
      for (const [id, text, title] of [
        [GAP, "Gap", "A gap, as between your hotbar's groups (drag it where you want it)"],
        [ROW, "Row", "Start a new row (drag it where you want it)"],
      ]) {
        const b = el("button", "bs-add-mark gk-btn small quiet");
        b.type = "button";
        b.dataset.key = `add-${text}`;
        b.append(GCKit.icon("plus", "small"), el("span", "", text));
        b.title = title;
        b.addEventListener("click", () => change([...ids, id]));
        more.append(b);
      }
      out.push(more);
    }
    if (!ids.length) out.unshift(el("span", "gk-note", empty));
    return out;
  }

  return { pick, describe, list, dragging: () => dragging };
})();
