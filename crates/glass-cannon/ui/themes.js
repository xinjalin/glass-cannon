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
  // The scenes' rows. A colour scene's tile is drawn in the preset it has, a picture's is its
  // small copy (art/tiles/<id>.jpg), and a generated one's is in shellpages.css (.tile-<id>).
  const { scenes } = Skin.now();
  const of = (kind) => scenes.filter((s) => s.kind === kind);
  // A guild's preset has a tile of its own beside the scenes (its emblem over its colours:
  // shellpages.css): picked, it's the scene and the preset in one step.
  const { APART } = GCLooks;
  // What there is of these, in this order, is a row together, whatever kind each is.
  const THEMED = ["pond", "tier1", "atreia"];
  const themed = THEMED.flatMap((id) => {
    const scene = scenes.find((s) => s.id === (APART[id] || id));
    const preset = scene && APART[id] ? scene.presets.find((p) => p.id === id) : null;
    return scene && (preset || !APART[id]) ? [{ scene, preset }] : [];
  });
  const rest = (kind) => of(kind).filter((s) => !THEMED.includes(s.id)).map((scene) => ({ scene, preset: null }));
  const ROWS = [
    ["th-artwork", rest("artwork")],
    ["th-generated", [...rest("generated"), ...rest("colour")]],
    ["th-themed", themed],
  ];
  // A picture with presets has its small copies in a folder of its own: one of all of it, and one
  // for each preset.
  const small = (scene, preset) => (scene.presets ? `art/${scene.id}/tile${preset ? `-${preset.id}` : ""}.jpg` : `art/tiles/${scene.id}.jpg`);
  let seen = false;

  // A scene's presets but those with a tile of their own, and which of them is its: the one the
  // look has, or had before it went to one of those (as the look says, or as it was seen here: one
  // from a setup may not say), else the first.
  const own = (scene) => scene.presets.filter((p) => APART[p.id] !== scene.id);
  const before = {};
  function standing(look, scene) {
    const p = GCLooks.presetOf(look, scene);
    return own(scene).includes(p) ? p : GCLooks.presetBefore(look, scene) || before[scene.id] || own(scene)[0];
  }

  function choice(className, value, name) {
    const b = make("button", className);
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.value = value;
    b.append(make("span", "th-tile"), make("span", "th-name", name));
    return b;
  }

  // (Its file is asked for when it's first to be seen, not here.)
  function picture() {
    const img = make("img", "th-art");
    img.alt = "";
    img.decoding = "async";
    return img;
  }

  // ---- the scenes

  // A scene comes back on the preset it had: one whose last was a tile of its own, on the one
  // before that.
  function pick(scene) {
    const { look } = Skin.now();
    const back = scene.presets && standing(look, scene);
    Skin.change(back && back !== GCLooks.presetOf(look, scene) ? { scene: scene.id, preset: back.id } : { scene: scene.id });
  }
  const pictures = [];
  for (const [id, tiles] of ROWS) {
    for (const { scene, preset } of tiles) {
      const b = choice("th-scene", (preset || scene).id, (preset || scene).name);
      if (scene.kind === "artwork") {
        const img = picture();
        b.firstChild.append(img);
        pictures.push([img, small(scene)]);
      } else if (scene.kind === "generated") b.firstChild.classList.add(`tile-${scene.id}`);
      b.addEventListener("click", () => (preset ? Skin.change({ scene: scene.id, preset: preset.id }) : pick(scene)));
      $(id).append(b);
    }
  }
  const match = choice("th-scene", GCLooks.MATCH, "Match my overlay");
  match.title = "A still, plain ground in the colours of the overlay's theme (Settings, appearance)";
  match.addEventListener("click", () => Skin.change({ scene: GCLooks.MATCH }));
  $("th-plain").append(match);
  // The four rows are one choice: the arrows go through all of them.
  roving($("th-scenes"));

  // ---- a scene's presets, and a colour scene's colours

  let shownFor = "";
  let inputs = [];
  function makePresets(scene) {
    $("th-presets").replaceChildren(
      ...own(scene).map((p) => {
        const b = choice("th-preset", p.id, p.name);
        if (scene.kind === "artwork") {
          const img = picture();
          img.src = small(scene, p);
          b.classList.add("th-face");
          b.firstChild.append(img);
        }
        b.addEventListener("click", () => Skin.change({ preset: p.id }));
        return b;
      }),
    );
  }
  function makePickers(preset, colours) {
    const names = GCLooks.labels(preset);
    inputs = colours.map((_, i) => {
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

  // ---- a guild's look or a side's: its crest on Home and its emblem by the app's name, each on or
  // off. A side has its sigil in both places: a faction its emblem, Daeva, which is no faction, one
  // drawn for it.

  const ORNAMENTS = [["th-crest", "crest"], ["th-emblem", "emblem"]];
  for (const [id, what] of ORNAMENTS) $(id).addEventListener("click", () => Skin.change({ [what]: !Skin.now().look[what] }));
  const GUILDS = {
    crest: ["Crest on Home", "The guild's crest over Home's scene. Off: the scene alone"],
    emblem: ["Emblem by the name", "The guild's emblem beside GLASS CANNON, top left. Off: the app's own diamond"],
  };
  const SIGILS = { daeva: "Daeva's own sigil, a ring of one light wing and one dark," };
  const sides = ({ id, name }) => {
    const sigil = SIGILS[id] || `The ${name} sigil`;
    return {
      crest: ["Sigil on Home", `${sigil} in Home's status card. Off: the card without it`],
      emblem: ["Sigil by the name", `${sigil} beside GLASS CANNON, top left. Off: the app's own diamond`],
    };
  };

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
    // (A guild's preset is the chosen tile in its scene's place.)
    const apart = preset && !own(scene).includes(preset);
    mark($("th-scenes"), apart ? preset.id : look.scene);
    for (const { scene: s, preset: p } of ROWS.flatMap(([, tiles]) => tiles)) {
      if (s.kind !== "colour") continue;
      const tile = $("th-scenes").querySelector(`[data-value="${(p || s).id}"] .th-tile`);
      tile.style.background = GCLooks.presetTile(look, s, p || standing(look, s));
    }
    // The matching scene's tile is in the overlay's colours whichever scene is on.
    if (saved) match.firstChild.style.background = GCLooks.matchTile(GCLooks.colours({ ...look, scene: GCLooks.MATCH }, scenes, null, saved));

    $("th-palette").hidden = !preset;
    if (preset) {
      // A picture's colours are its own: picking others would change the launcher's and not it.
      const painted = scene.kind === "artwork";
      if (shownFor.split(" ")[0] !== scene.id) makePresets(scene);
      if (shownFor !== `${scene.id} ${preset.id}`) makePickers(preset, painted ? [] : preset.colours);
      shownFor = `${scene.id} ${preset.id}`;
      $("th-preset-row").hidden = apart || own(scene).length < 2;
      $("th-presets-name").textContent = painted ? "Side" : "Preset";
      mark($("th-presets"), preset.id);
      if (!painted) for (const p of own(scene)) $("th-presets").querySelector(`[data-value="${p.id}"] .th-tile`).style.background = GCLooks.presetTile(look, scene, p);
      $("th-colours-head").hidden = $("th-pickers").hidden = painted;
      const c = GCLooks.palette(look, preset);
      inputs.forEach((input, i) => {
        if (input.dataset.picking === undefined && input.value !== c.picked[i]) input.value = c.picked[i];
      });
      $("th-reset").disabled = !c.changed;
      // (The last of the first five, the ground, by the name this scene gives it.)
      if (c.held) $("th-held").textContent = `Your ${GCLooks.labels(preset)[4]} is drawn darker than you picked it: white text has to read on it.`;
      $("th-held").hidden = painted || !c.held;
      $("th-house").hidden = !GCLooks.house(look, scenes);
      $("th-house-name").textContent = `${preset.name} look`;
      const words = painted ? sides(preset) : GUILDS;
      for (const [id, what] of ORNAMENTS) {
        $(id).setAttribute("aria-checked", String(look[what]));
        [$(`${id}-name`).textContent, $(id).closest(".th-switch").title] = words[what];
      }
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
      $("th-style-for").textContent = { artwork: "for the artworks and Atreia", pond: "for the pond", colour: "for the generated scenes and Tier 1" }[GCLooks.styleKind(scene)];
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      $("th-still").hidden = !calm && !(engine && engine.stats().soft);
      $("th-still").textContent = calm ? "Windows is set to show no animations, so the scene stands still whatever is chosen here." : "The scene is drawn without the graphics card here, so it stands still whatever is chosen: moving, it would keep the processor busy.";
    }
    preview();
  }

  Skin.follow(() => {
    // (Whether this page is seen or not: a look can come from a setup too.)
    const { look } = Skin.now();
    for (const s of scenes) if (s.presets && own(s).includes(GCLooks.presetOf(look, s))) before[s.id] = GCLooks.presetOf(look, s);
    draw();
  });
  shellPage("themes", (on) => {
    seen = on;
    if (on) {
      // The pictures' small copies, from the first time they're to be seen.
      for (const [img, file] of pictures.splice(0)) img.src = file;
      draw();
    } else preview();
  });
})();
