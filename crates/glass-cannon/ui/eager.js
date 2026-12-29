// Looking ahead: someone whose eye or name the pointer rests on, or presses, is looked up
// before the click lands, so the inspect window has them (or has them on their way) when
// it does. A lookup is a second or two of waiting on the official character index, and a
// pointer is usually over what it's about to click for a few tenths of one first.
//
// What can be looked up ahead is marked in the page: `data-look` (the character's name)
// with `data-look-server` (their server's ID).
//
// The app decides whether anything is asked (inspect.rs, inspect_look_ahead): nothing
// with character lookups off or with looking ahead off (settings → general), one look
// ahead at a time, and never someone it already has. Only the character is asked for
// (their profile and what they wear), not each piece's detail: that waits for the click.
//
// The same marks open them in an Inspect window of their own: Ctrl+click, the middle button,
// or Ctrl+Enter with the keys on one. `data-look-hint` (JSON) is what the row says of them,
// shown there while the index is asked. The app refuses a seventh window: why goes to the
// strip of the launcher, or of the window the page is in.
(() => {
  const invoke = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
  if (!invoke) return;
  // The pointer has to rest this long: one passing over a list on its way elsewhere asks
  // nothing.
  const REST_MS = 150;
  // Not the same character twice within this (the app has them for longer).
  const AGAIN_MS = 20000;
  const asked = new Map();
  let resting = "";
  let timer = 0;
  let leaving = 0;

  const marked = (target) => {
    const e = target && target.closest ? target.closest("[data-look]") : null;
    if (!e || e.disabled) return null;
    const server = Number(e.dataset.lookServer) || 0;
    const name = e.dataset.look || "";
    return name && server ? { key: `${server}:${name.toLowerCase()}`, name, server } : null;
  };

  const ask = (who) => {
    // (A page of the launcher that was left while the pointer rested: inshell.js.)
    if (document.hidden) return;
    const now = Date.now();
    if (now - (asked.get(who.key) || 0) < AGAIN_MS) return;
    asked.set(who.key, now);
    if (asked.size > 200) asked.clear();
    invoke("inspect_look_ahead", { name: who.name, server: who.server }).catch(() => {});
  };

  const forget = () => {
    clearTimeout(timer);
    clearTimeout(leaving);
    resting = "";
  };

  document.addEventListener("pointerover", (e) => {
    const who = marked(e.target);
    if (!who) return;
    clearTimeout(leaving);
    // (A list drawn again under a still pointer gives a new element for the same
    // character: the wait already begun goes on.)
    if (who.key === resting) return;
    clearTimeout(timer);
    resting = who.key;
    timer = setTimeout(() => ask(who), REST_MS);
  });
  document.addEventListener("pointerout", (e) => {
    if (!resting || !marked(e.target)) return;
    const to = marked(e.relatedTarget);
    if (to && to.key === resting) return;
    // A moment's grace, for the element replaced under the pointer.
    clearTimeout(leaving);
    leaving = setTimeout(forget, 80);
  });
  // The press comes a tenth of a second before the click it becomes.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return;
      const who = marked(e.target);
      if (who) ask(who);
    },
    true,
  );

  // In a window of their own. (Before the page hears of it: a click there is a plain look.)
  const inWindow = (e) => {
    const who = marked(e.target);
    if (!who) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    let hint = null;
    try {
      hint = JSON.parse(e.target.closest("[data-look]").dataset.lookHint || "null");
    } catch {
      // Without it, then.
    }
    invoke("open_inspect", { name: who.name, server: who.server, hint, window: true }).catch((why) => window.GCInShell && window.GCInShell.say && window.GCInShell.say(String(why)));
  };
  document.addEventListener("click", (e) => e.ctrlKey && inWindow(e), true);
  document.addEventListener("auxclick", (e) => e.button === 1 && inWindow(e), true);
  // (The browser makes no click of a Ctrl+Enter.)
  document.addEventListener("keydown", (e) => e.key === "Enter" && e.ctrlKey && !e.repeat && inWindow(e), true);
  // (The middle button would start scrolling by the pointer.)
  document.addEventListener("mousedown", (e) => e.button === 1 && marked(e.target) && e.preventDefault(), true);
})();
