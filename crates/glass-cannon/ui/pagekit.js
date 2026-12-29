// What pages with pagekit.css share in behaviour, in the launcher and out of it: the arrow
// keys in a row of tabs, choices, cells, tiles and rows, and the keyboard's place kept over a
// list that's drawn again. Loaded before the page's own script. It asks for nothing and nothing
// in it goes by itself: it listens on the document, so that a list drawn again needs nothing
// done for it.
//
//   GCKit.icon(name, more)   a sign (pagekit.css's gk-i), "small" and the like as `more`
//   GCKit.pick(box, value)   the one of a box's choices whose data-value it is, picked
//   GCKit.keep(box, draw)    draws the box again and gives the focus back to what had it
//   GCKit.redraw(draw)       draws what was read again by itself: now, or once what's being
//                            pressed is let go (else the click is lost with what was pressed)
//   GCKit.show(box, item)    scrolls the box, and nothing else, till the item in it is in sight
//                            (and not under heads that stay: the box's scroll-padding-top)
const GCKit = (() => {
  // One of these at a time: the arrows go to the next and pick it. A box with data-arrows="go"
  // only goes there (Enter or a click picks), for what asks a site as it's picked.
  const CHOICES = ".gk-tabs, .gk-seg, .gk-cells, .gk-tiles, .gk-swatches";
  // Rows to go up and down in, each picked by Enter or a click.
  const ROWS = ".gk-list, .gk-rows, .gk-table tbody";
  const seen = (e) => !e.disabled && !e.hidden && (!e.checkVisibility || e.checkVisibility());

  function step(all, at, key, down, up) {
    if (key === "Home") return 0;
    if (key === "End") return all.length - 1;
    if (down.includes(key)) return (at + 1) % all.length;
    if (up.includes(key)) return (at - 1 + all.length) % all.length;
    return -1;
  }

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    const from = e.target;
    if (!from || !from.closest || (from.matches && from.matches("input, textarea, select"))) return;
    const box = from.closest(CHOICES);
    if (box) {
      const all = [...box.querySelectorAll("button, [role=radio], [role=tab]")].filter(seen);
      const to = step(all, all.indexOf(from), e.key, ["ArrowRight", "ArrowDown"], ["ArrowLeft", "ArrowUp"]);
      if (to < 0 || !all.includes(from)) return;
      e.preventDefault();
      all[to].focus();
      // (Several of several, by aria-pressed, aren't picked by going past them.)
      const one = all[to].getAttribute("role") || (box.getAttribute("role") === "radiogroup" ? "radio" : "");
      if (box.dataset.arrows !== "go" && (one === "radio" || one === "tab")) all[to].click();
      return;
    }
    const row = from.closest(".gk-pick, .gk-item");
    const list = row && row.closest(ROWS);
    if (!list || from !== row) return;
    if (e.key === "Enter" || e.key === " ") {
      if (row.tagName === "BUTTON") return;
      e.preventDefault();
      row.click();
      return;
    }
    const all = [...list.querySelectorAll(".gk-pick, .gk-item")].filter(seen);
    const to = step(all, all.indexOf(row), e.key, ["ArrowDown"], ["ArrowUp"]);
    if (to < 0) return;
    e.preventDefault();
    all[to].focus();
  });

  // Something to click is being pressed. A list drawn again meanwhile has another in its place,
  // and the click goes nowhere: what's to be drawn waits till it's let go. (By the target, as
  // a scroll bar's or an open list's end isn't told.)
  let pressed = false;
  const owed = new Set();
  const letGo = () => {
    if (!pressed) return;
    pressed = false;
    // (The click comes right behind: after it.)
    if (owed.size) setTimeout(() => {
      if (pressed) return;
      const now = [...owed];
      owed.clear();
      for (const draw of now) draw();
    });
  };
  document.addEventListener("pointerdown", (e) => {
    pressed = !!(e.target && e.target.closest && e.target.closest("button, a, summary, label, th, .gk-pick, .gk-item"));
  }, true);
  for (const over of ["pointerup", "pointercancel", "visibilitychange"]) document.addEventListener(over, letGo, true);
  document.addEventListener("pointermove", (e) => e.buttons === 0 && letGo(), true);

  // A button that switches itself off as it's pressed (a site is being asked) loses the keys:
  // they're back on it once it's on again, if they went nowhere else meanwhile, on this page
  // or in the launcher.
  let last = null;
  let lost = null;
  document.addEventListener("focusin", (e) => ((last = e.target), (lost = null)));
  if (typeof MutationObserver === "function")
    new MutationObserver((all) => {
      const free = () => !document.activeElement || document.activeElement === document.body;
      for (const { target } of all || []) {
        if (target.disabled && target === last && (document.activeElement === target || free())) lost = target;
        else if (!target.disabled && target === lost) {
          lost = null;
          if (free() && (!document.hasFocus || document.hasFocus())) target.focus({ preventScroll: true });
        }
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["disabled"] });

  return {
    redraw(draw) {
      if (pressed) owed.add(draw);
      else draw();
    },
    // (Not scrollIntoView: it goes on to what the page itself is in, the launcher.)
    show(box, item) {
      const [b, i] = [box.getBoundingClientRect(), item.getBoundingClientRect()];
      const heads = typeof getComputedStyle === "function" ? parseFloat(getComputedStyle(box).scrollPaddingTop) : 0;
      const top = b.top + (heads || 0);
      if (i.top < top) box.scrollTop -= top - i.top;
      else if (i.bottom > b.bottom) box.scrollTop += Math.min(i.bottom - b.bottom, i.top - top);
    },
    icon(name, more) {
      const i = document.createElement("span");
      i.className = `gk-i i-${name}${more ? ` ${more}` : ""}`;
      i.setAttribute("aria-hidden", "true");
      return i;
    },
    pick(box, value) {
      for (const b of box.querySelectorAll("[data-value]")) {
        const state = { tab: "aria-selected", radio: "aria-checked" }[b.getAttribute("role")] || "aria-pressed";
        b.setAttribute(state, String(b.dataset.value === String(value)));
      }
    },
    // What had it is known by its data-key (or data-value), else by its place among the box's
    // buttons and rows. (One that's gone to by a tabindex has to have it by the end of draw().)
    keep(box, draw) {
      const at = document.activeElement;
      const had = at && at !== document.body && box.contains(at);
      const can = () => [...box.querySelectorAll("button, input, select, a, [tabindex]")];
      const name = had && at.dataset && (at.dataset.key || at.dataset.value);
      const place = had ? can().indexOf(at) : -1;
      draw();
      if (!had || box.contains(document.activeElement)) return;
      const now = can();
      const same = (name && now.find((n) => n.dataset && (n.dataset.key || n.dataset.value) === name)) || now[Math.min(place, now.length - 1)];
      if (same) same.focus({ preventScroll: true });
    },
  };
})();
