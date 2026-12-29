// The party frames' settings (widgets.rs → PartyLook), beside them while the overlay's
// arranged and in the launcher's Widgets page. Each change shows on the frames at once. Also how many debuffs the app has
// learned a cleanse takes off (cleanse.rs), which can be forgotten here.

let look = null;
let timer = null;
// Saves on their way: what the app says meanwhile may be from before them.
let saving = 0;

// A setting with no effect as things are: greyed and still, with why in a few words under its
// name (left out where the switch right over it says so), and in a sentence under the pointer.
function grey(line, why, few = "") {
  line.classList.toggle("off", !!why);
  for (const c of line.querySelectorAll("button, input, select")) c.disabled = !!why;
  const name = line.querySelector(".name");
  let said = name.querySelector(".why");
  if (!said) name.append((said = el("small", "why")));
  setText(said, few);
  said.hidden = !few;
  line.title = why ? `No effect: ${why}` : "";
}

async function set(patch, soon) {
  look = { ...look, ...patch };
  draw();
  clearTimeout(timer);
  const go = async () => {
    timer = null;
    // What comes back is taken only if nothing's changed here since it was sent.
    const sent = look;
    saving++;
    const saved = await invoke("set_party_look", { look: sent }).catch(() => sent);
    saving--;
    if (look === sent) look = saved;
  };
  if (soon) timer = setTimeout(go, 150);
  else await go();
}

function draw() {
  if (!look) return;
  for (const c of document.querySelectorAll(".bs-choice[data-key]")) for (const b of c.children) b.setAttribute("aria-checked", String(look[c.dataset.key] === b.dataset.v));
  for (const t of document.querySelectorAll(".bs-toggle[data-key]")) t.setAttribute("aria-pressed", String(!!look[t.dataset.key]));
  for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
    if (document.activeElement !== r) r.value = String(look[r.dataset.key]);
  }
  for (const v of document.querySelectorAll(".bs-value[data-for]")) {
    const k = v.dataset.for;
    setText(v, k === "size" ? `${look.size}%` : look[k] ? String(look[k]) : "Fit");
  }
  // A setting the layout doesn't use.
  for (const line of document.querySelectorAll("[data-only]")) grey(line, ...(line.dataset.only === look.layout ? [""] : [`not with tiles in a ${look.layout}`, `In a ${line.dataset.only} only`]));
}

for (const c of document.querySelectorAll(".bs-choice[data-key]")) {
  for (const b of c.children) b.addEventListener("click", () => look && set({ [c.dataset.key]: b.dataset.v }));
}
for (const t of document.querySelectorAll(".bs-toggle[data-key]")) {
  t.addEventListener("click", () => look && set({ [t.dataset.key]: !look[t.dataset.key] }));
}
for (const r of document.querySelectorAll("input[type='range'][data-key]")) {
  r.addEventListener("input", () => look && set({ [r.dataset.key]: Number(r.value) }, true));
}
invoke("party_look")
  .then((l) => {
    look = l;
    draw();
  })
  .catch(() => {});
tauri.event.listen("party-look", (e) => {
  if (e.payload && !timer && !saving) {
    look = e.payload;
    draw();
  }
  showLearned();
});

async function showLearned() {
  const n = await invoke("learned_cleanses").catch(() => null);
  $("learned").textContent = n == null ? "" : String(n);
  $("forget").disabled = !n;
}
$("forget").addEventListener("click", async () => {
  await invoke("forget_learned_cleanses").catch(() => {});
  showLearned();
});
showLearned();
