// The Themes page (shell.html's #page-themes): the scene, its preset and colours, how it's
// drawn and how it moves. It draws what Skin has and asks Skin for every change; nothing
// is asked of the app here. The tiles are made once and changed in place after that:
// making a colour's input again would close its picker.

(() => {
  const $ = (id) => document.getElementById(id);
  const make = (tag, className, text) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  // The scenes' rows, by family. A colour scene's tile is drawn in the preset it has, a
  // picture's is its small copy (art/tiles/<id>.jpg), and a generated one's is in shellpages.css
  // (.tile-<id>).
  const GROUPS = [
    ["artwork", "th-artwork"],
    ["colour", "th-colour"],
    ["generated", "th-generated"],
  ];
  const { scenes } = Skin.now();
  let seen = false;

  function choice(className, value, name) {
    const b = make("button", className);
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.value = value;
    b.append(make("span", "th-tile"), make("span", "th-name", name));
    return b;
  }

  // ---- the scenes

  for (const [kind, id] of GROUPS) {
    const box = $(id);
    for (const s of scenes.filter((x) => x.kind === kind)) {
      const b = choice("th-scene", s.id, s.name);
      if (kind === "artwork") {
        const img = make("img", "th-art");
        img.alt = "";
        img.decoding = "async";
        b.firstChild.append(img);
      } else if (kind === "generated") b.firstChild.classList.add(`tile-${s.id}`);
      b.addEventListener("click", () => Skin.change({ scene: s.id }));
      box.append(b);
    }
  }
  const match = choice("th-scene", GCLooks.MATCH, "Match my overlay");
  match.title = "A still, plain ground in the colours of the overlay's theme (Settings, appearance)";
  match.addEventListener("click", () => Skin.change({ scene: GCLooks.MATCH }));
  $("th-plain").append(match);
  // The four rows are one choice: the arrows go through all of them.
  roving($("th-scenes"));

  // ---- a colour scene's presets and colours

  let shownFor = "";
  let inputs = [];
  function makePresets(scene) {
    $("th-presets").replaceChildren(
      ...scene.presets.map((p) => {
        const b = choice("th-preset", p.id, p.name);
        b.addEventListener("click", () => Skin.change({ preset: p.id }));
        return b;
      }),
    );
  }
  function makePickers(scene, preset) {
    const names = GCLooks.labels(preset);
    inputs = preset.colours.map((_, i) => {
      const input = make("input", "th-colour");
      input.type = "color";
      input.addEventListener("input", () => {
        input.dataset.picking = "";
        Skin.change({ colours: GCLooks.picking(Skin.now().look, preset, i, input.value) }, true);
      });
      const done = () => {
        if (input.dataset.picking === undefined) return;
        delete input.dataset.picking;
        Skin.change({});
      };
      input.addEventListener("change", done);
      input.addEventListener("blur", done);
      return input;
    });
    $("th-pickers").replaceChildren(
      ...inputs.map((input, i) => {
        const l = make("label", "th-picker");
        l.append(input, make("span", "", names[i]));
        return l;
      }),
    );
  }
  roving($("th-presets"));
  $("th-reset").addEventListener("click", () => Skin.change({ colours: null }));

  // ---- a guild's preset: its crest on Home and its emblem by the app's name, each on or off

  const ORNAMENTS = [["th-crest", "crest"], ["th-emblem", "emblem"]];
  for (const [id, what] of ORNAMENTS) $(id).addEventListener("click", () => Skin.change({ [what]: !Skin.now().look[what] }));

  // ---- how it's drawn and moves

  for (const [id, what] of [["th-styles", "style"], ["th-scale", "scale"], ["th-motion", "motion"]]) {
    roving($(id));
    for (const b of $(id).querySelectorAll("[role=radio]")) b.addEventListener("click", () => Skin.change({ [what]: b.dataset.value }));
  }

  // The two small pictures of the scene in each style, drawn by the engine that draws the
  // background, and only while this page can be seen.
  // (The engine measures them as it's given them: given again when their room changes, as
  // the panel beside them comes and goes.)
  let previewing = null;
  new ResizeObserver(() => {
    if (!previewing) return;
    previewing.previews([]);
    previewing = null;
    preview();
  }).observe($("th-styles"));
  function preview() {
    const { engine, look } = Skin.now();
    const on = seen && engine && engine.previews && look.scene !== GCLooks.MATCH ? engine : null;
    if (on === previewing) return;
    if (previewing) previewing.previews([]);
    previewing = on;
    if (on) on.previews([...document.querySelectorAll("#th-styles canvas")].map((canvas) => ({ canvas, style: canvas.dataset.style })));
  }

  // ---- drawing it

  function draw() {
    if (!seen) return;
    const { look, saved, engine } = Skin.now();
    const scene = GCLooks.sceneOf(look, scenes);
    const preset = GCLooks.presetOf(look, scene);
    mark($("th-scenes"), look.scene);
    for (const s of scenes.filter((x) => x.presets)) {
      const tile = $("th-colour").querySelector(`[data-value="${s.id}"] .th-tile`);
      tile.style.background = GCLooks.presetTile(look, s, GCLooks.presetOf(look, s));
    }
    // The matching scene's tile is in the overlay's colours whichever scene is on.
    if (saved) match.firstChild.style.background = GCLooks.matchTile(GCLooks.colours({ ...look, scene: GCLooks.MATCH }, scenes, null, saved));

    $("th-palette").hidden = !preset;
    if (preset) {
      if (shownFor.split(" ")[0] !== scene.id) makePresets(scene);
      if (shownFor !== `${scene.id} ${preset.id}`) makePickers(scene, preset);
      shownFor = `${scene.id} ${preset.id}`;
      $("th-preset-row").hidden = scene.presets.length < 2;
      mark($("th-presets"), preset.id);
      for (const p of scene.presets) $("th-presets").querySelector(`[data-value="${p.id}"] .th-tile`).style.background = GCLooks.presetTile(look, scene, p);
      const c = GCLooks.palette(look, preset);
      inputs.forEach((input, i) => {
        if (input.dataset.picking === undefined && input.value !== c.picked[i]) input.value = c.picked[i];
      });
      $("th-reset").disabled = !c.changed;
      // (The last of the first five, the ground, by the name this scene gives it.)
      if (c.held) $("th-held").textContent = `Your ${GCLooks.labels(preset)[4]} is drawn darker than you picked it: white text has to read on it.`;
      $("th-held").hidden = !c.held;
      $("th-house").hidden = !GCLooks.house(look, scenes);
      $("th-house-name").textContent = `${preset.name} look`;
      for (const [id, what] of ORNAMENTS) $(id).setAttribute("aria-checked", String(look[what]));
    } else shownFor = "";

    // The scene that matches the overlay has nothing to choose: it's still, and plain.
    $("th-draw").hidden = !scene;
    $("th-nothing").hidden = !!scene;
    if (scene) {
      const style = look.styles[GCLooks.styleKind(scene)];
      const off = style !== "dither";
      $("th-scale").closest(".th-choice").classList.toggle("off", off);
      for (const b of $("th-scale").querySelectorAll("[role=radio]")) b.disabled = off;
      mark($("th-styles"), style);
      mark($("th-scale"), look.scale);
      mark($("th-motion"), look.motion);
      $("th-style-for").textContent = { artwork: "for the artworks", pond: "for the pond", colour: "for the other colour and generated scenes" }[GCLooks.styleKind(scene)];
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      $("th-still").hidden = !calm && !(engine && engine.stats().soft);
      $("th-still").textContent = calm ? "Windows is set to show no animations, so the scene stands still whatever is chosen here." : "The scene is drawn without the graphics card here, so it stands still whatever is chosen: moving, it would keep the processor busy.";
    }
    preview();
  }

  Skin.follow(draw);
  shellPage("themes", (on) => {
    seen = on;
    if (on) {
      // The pictures' small copies, from the first time they're to be seen.
      for (const img of document.querySelectorAll("#th-artwork img:not([src])")) img.src = `art/tiles/${img.closest("[data-value]").dataset.value}.jpg`;
      draw();
    } else preview();
  });
})();
