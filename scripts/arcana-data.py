"""Makes gamedata/arcana.json, the arcana calculator's data, and shrinks its card pictures.

  python scripts/arcana-data.py --table <table.json> --skills <skills.json> --cards <cards.json>
                                [--pictures <folder>] [--gamedata gamedata]
  python scripts/arcana-data.py --check

The three inputs aren't in the repository (gamedata/README.md says where they came from and
when). They are, as gathered by hand from NCSOFT's own pages:

  --table     the published Arcana option table: which skills each kind can carry, per class,
              which families each kind has, how many skills a grade starts with (Korean names)
  --skills    the same pools with each skill's ID, English and Korean name
  --cards     kinds, families, sets, grades and every card's ID, name, icon name, item level
              and (where one was read) main stat
  --pictures  the cards' pictures at full size, <icon name>.png. Left out: the pictures already
              in gamedata stay as they are. Needs Pillow.

Anything that doesn't add up stops the run before arcana.json is written. --check looks at the
arcana.json that's there, without the inputs or Pillow: its shape and limits, its IDs, and that
its skills, icons and pictures exist. Whether the pools, texts and pictures are the right ones it
can't tell: only a build from the inputs can.
"""

import argparse
import json
import sys
from pathlib import Path

# The kinds with a pool of their own, in the published table's order, and each pool's size.
POOLS = {2: 6, 3: 6, 4: 5, 5: 5}
CLASSES = range(11, 20)
CLASS_SKILLS = sum(POOLS.values())
# A grade's digit in a card's ID: 81 KK G 000F, its kind, grade and family.
GRADE_DIGITS = {"Unique": 3, "Legend": 4, "Rare": 5, "Common": 6}
# The window draws a card at up to 96 CSS pixels: twice that stays sharp on a scaled screen.
PICTURE_PX = 192
PICTURE_QUALITY = 90
PICTURE_PREFIX = "Icon_Arcana_Card_"
# All pictures together, and one of them (gamedata.rs's MAX_ICON_BYTES).
MAX_PICTURES_BYTES = 1_500_000
MAX_PICTURE_BYTES = 256 * 1024


def need(ok, why):
    if not ok:
        sys.exit(f"arcana-data: {why}")


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def seen(confirmed):
    """Which index showed it: the global game's, or only the Korean one."""
    need(confirmed.startswith("index"), f"not from the index: {confirmed}")
    return "Korean index" if "Korea" in confirmed else "global index"


def item_levels(family, cards):
    """A family's item level at +0 for each grade, and what says so: an index that showed a card
    of it, or only the game's text tables. Its kinds share one, or the run stops."""
    levels, told = {}, {}
    for c in cards["cards"]:
        if c["family"] != family:
            continue
        g, tag = c["grade"], c["item_level_confirmed"]
        need(levels.setdefault(g, c["item_level"]) == c["item_level"], f"{family}: its {g} cards have more than one item level")
        how = seen(tag) if tag.startswith("index") else "text tables"
        told[g] = min(told.get(g, how), how, key=["global index", "Korean index", "text tables"].index)
    return [{g: x[g] for g in GRADE_DIGITS if g in x} for x in (levels, told)]


def growth_group(card):
    """The cards a reading of how the main stat grows speaks for: every Scales (two stats), or
    the other kinds of its family (one stat)."""
    return "Scales" if card["kind"] == "Scales" else card["family"]


def main_stat_growth(cards):
    """By growth_group, what an enchant adds to each main stat of its Unique cards, where a
    card of it was read with enchants on."""
    growth = {}
    for c in cards["cards"]:
        if c["grade"] != "Unique":
            continue
        need(len(c.get("main_stats", [])) in (0, 2 if c["kind"] == "Scales" else 1), f"{c['id']}: another number of main stats")
        for s in c.get("main_stats", []):
            for enchant, extra in s["extra_by_enchant"].items():
                n = int(enchant)
                if not n:
                    need(extra == 0, f"{c['id']}: something from no enchant")
                    continue
                need(extra % n == 0 and growth.setdefault(growth_group(c), extra // n) == extra // n, f"{c['id']}: its main stat doesn't grow as its group's")
    return growth


def build(table, skills, cards):
    ko_kind = {k["name_ko"]: k["id"] for k in cards["kinds"]}
    kind_id = {k["name_en"]: k["id"] for k in cards["kinds"]}
    family_id = {f["name_en"]: f["id"] for f in cards["families"]}
    ko_family = {f["name_ko"]: f["id"] for f in cards["families"]}

    option = table["skill_option"]
    need((option["base_level"], option["growth_per_enchant"]) == (1, 1), "a skill no longer starts at 1 and grows by 1")
    grades = {}
    for name, g in cards["grades"].items():
        need(table["options_by_grade"][g["name_ko"]] == g["skills_at_0"], f"{name}: the table and the cards disagree on its skills")
        grades[name] = {"skills": g["skills_at_0"], "max_enchant": g["max_enchant"]}

    kinds = []
    for k in cards["kinds"]:
        row = {"id": k["id"], "name": k["name_en"], "slot": k["slot"], "carries": k["carries"]}
        if k["carries"] == "skills":
            row["pools"] = [k["id"]] if k["id"] in POOLS else list(POOLS)
        row["confirmed"] = seen(k["confirmed"])
        kinds.append(row)

    # The skills' IDs were matched to the table's Korean names: the names must still be the table's.
    classes = {}
    for c in skills["classes"]:
        official = {ko_kind[k]: names for k, names in table["classes"][c["class_ko"]].items()}
        pools = {kind_id[k]: rows for k, rows in c["pools"].items()}
        need(set(official) == set(pools) == set(POOLS), f"{c['class_en']}: other kinds than the four small ones")
        for kind, rows in pools.items():
            need([r["name_ko"] for r in rows] == official[kind], f"{c['class_en']}: kind {kind} isn't the table's list")
        classes[str(c["code"])] = {"name": c["class_en"], "pools": {str(k): [r["id"] for r in pools[k]] for k in POOLS}}

    have = {f: [] for f in family_id.values()}
    for k, names in table["families"].items():
        for name in names:
            have[ko_family[name]].append(ko_kind[k])
    families = []
    for f in cards["families"]:
        levels, told = item_levels(f["name_en"], cards)
        families.append({"id": f["id"], "name": f["name_en"], "kinds": sorted(have[f["id"]]), "confirmed": seen(f["confirmed"]), "item_levels": levels, "item_levels_confirmed": told})

    stats = {k["id"] for k in kinds if k["carries"] == "stats"}
    sets = []
    for s in cards["sets"]:
        listed = {kind_id[k] for k in s["kinds_listed_korea"]}
        if s["kinds_listed"] is not None:
            need({kind_id[k] for k in s["kinds_listed"]} == listed - stats, f"{s['name_en']}: the two indexes count other kinds")
        else:
            need(s["same_in_korea"], f"{s['name_en']}: seen in Korea only, and its text isn't the global one")
        sets.append({
            "family": s["family"],
            "name": s["name_en"],
            "kinds": sorted(listed - stats),
            # Counted by the Korean index; no character of the global one wore any.
            "stat_kinds": sorted(listed & stats),
            "effects": [{"pieces": e["pieces"], "text": e["text_en"]} for e in s["effects"]],
            "confirmed": seen(s["confirmed"]),
        })

    # One row a card, whatever its grade: the grades share a name and a picture.
    rows = {}
    growth = main_stat_growth(cards)
    for c in cards["cards"]:
        kind, family = kind_id[c["kind"]], family_id[c["family"]]
        row = rows.setdefault((kind, family), {"kind": kind, "family": family, "name": c["name_en"], "icon": c["icon"], "ids": {}})
        need((row["name"], row["icon"]) == (c["name_en"], c["icon"]), f"{c['id']}: its grades differ in name or picture")
        need(c["grade"] not in row["ids"], f"{c['id']}: twice")
        row["ids"][c["grade"]] = c["id"]
        if c["grade"] == "Unique" and c["icon_confirmed"].startswith("pattern"):
            row["icon_confirmed"] = False
        # The main stat of the Unique one only: that's the grade planned for.
        if c["grade"] == "Unique" and kind not in stats and growth_group(c) in growth:
            row["stat_per_enchant"] = growth[growth_group(c)]
        if c["grade"] == "Unique" and c.get("main_stats"):
            row["stats"] = [{"name": s["name"], "base": s["base"]} for s in c["main_stats"]]
            row["stats_confirmed"] = seen(c["main_stats_confirmed"])
    for row in rows.values():
        row["ids"] = {g: row["ids"][g] for g in grades if g in row["ids"]}

    return {
        "source": {
            "pools": f"NCSOFT's published table of Arcana option chances ({table['source']}), the Korean game's, of {table['table_time'][:10]}: which skills each kind carries, how many a grade starts with, a skill's largest level on a card, which families each kind has.",
            "cards": "NCSOFT's character index (aion2.plaync.com): the skills' IDs, the cards' IDs and names, the sets and their effects, the largest enchants, the slots. The global index where confirmed says so; else the Korean one's English answers, which no global character seen had.",
            "icons": "NCSOFT's game asset server (assets.playnccdn.com), by the index's icon names and, for cards no character seen wore, those in Aion DPS Meter's copy of the game's text tables. icon_confirmed false: neither checked on that card, its family's picture by the pattern of the names.",
            "levels": "A family's item_levels are at +0, by grade: from the character index where item_levels_confirmed names one (it showed a card of that family and grade), else only from Aion DPS Meter's copy of the game's text tables, which agrees with every card the index showed. A Unique card's stats (at +0) are the index's, on the cards it showed; stat_per_enchant is what an enchant adds to each, read on that family's cards (on any Scales, for a Scales), and left out where none was read with enchants on.",
            "global": "That the global game rolls from the same pools is not published: every worn global card read fits them.",
            "note": "Aion 2 game data; names, texts and pictures belong to NCSOFT. Not covered by Glass Cannon's MIT licence. Made with scripts/arcana-data.py.",
            "read": cards["read_on"],
        },
        "rules": {
            "slots": cards["enchanting"]["max_skills_on_a_card"],
            "max_level": option["max_level"],
            "max_target": option["max_level"] * most_cards(kinds),
            "grades": grades,
        },
        "kinds": kinds,
        "classes": dict(sorted(classes.items())),
        "families": families,
        "sets": sets,
        "cards": [rows[k] for k in sorted(rows)],
    }


def most_cards(kinds):
    """How many of the kinds one skill can sit on."""
    return max(sum(p in k.get("pools", []) for k in kinds) for p in POOLS)


def check(data, gamedata, pictures=True):
    """The limits the app counts on, against the files the app reads beside it."""
    rules, kinds, families = data["rules"], data["kinds"], data["families"]
    need((rules["slots"], rules["max_level"], rules["max_target"]) == (4, 4, 12), "slots, largest level or largest target changed")
    need({g: (v["skills"], v["max_enchant"]) for g, v in rules["grades"].items()}
         == {"Unique": (4, 5), "Legend": (3, 4), "Rare": (2, 3), "Common": (1, 2)}, "the grades changed")

    need([(k["id"], k["slot"]) for k in kinds] == [(i, 40 + i) for i in range(1, 11)], "kinds aren't 1 to 10 in slots 41 to 50")
    skill_kinds = [k["id"] for k in kinds if k["carries"] == "skills"]
    need(skill_kinds == [1, 2, 3, 4, 5, 6], "the skill kinds aren't 1 to 6")
    for k in kinds:
        want = None if k["id"] > 6 else [k["id"]] if k["id"] in POOLS else list(POOLS)
        need(k.get("pools") == want, f"{k['name']}: wrong pools")

    names, icons = read(gamedata / "skills.json")["skills"], read(gamedata / "skill-icons.json")["icons"]
    need([int(c) for c in data["classes"]] == list(CLASSES), "the classes aren't 11 to 19")
    for code, c in data["classes"].items():
        need({int(k): len(v) for k, v in c["pools"].items()} == POOLS, f"{c['name']}: the pools aren't 6, 6, 5 and 5")
        ids = [i for v in c["pools"].values() for i in v]
        need(len(set(ids)) == CLASS_SKILLS, f"{c['name']}: a skill is in twice")
        for i in ids:
            need(i // 1_000_000 == int(code) and i % 10_000 == 0, f"{i}: not a base skill of the {c['name']}'s")
            need(names.get(str(i), {}).get("name"), f"{i}: no name in skills.json")
            need(str(i) in icons and (gamedata / icons[str(i)]).is_file(), f"{i}: no icon by skill-icons.json")

    need([f["id"] for f in families] == list(range(1, 8)), "the families aren't 1 to 7")
    for f in families:
        need(f["item_levels"] == dict(zip(rules["grades"], (80, 60, 40, 20) if f["id"] < 5 else (90, 70, 50, 30))), f"{f['name']}: other item levels")
        need(list(f["item_levels_confirmed"]) == list(rules["grades"]) and set(f["item_levels_confirmed"].values()) <= {"global index", "Korean index", "text tables"}, f"{f['name']}: its item levels don't say where they're from")
    need([s["family"] for s in data["sets"]] == [f["id"] for f in families], "not one set a family")
    for f, s in zip(families, data["sets"]):
        need(f["kinds"] == s["kinds"] + s["stat_kinds"], f"{f['name']}: its cards and its set's kinds differ")
        need([e["pieces"] for e in s["effects"]] == [2, 4] and all(e["text"].strip() for e in s["effects"]), f"{s['name']}: not a 2 and a 4 piece effect")

    pairs = [(c["kind"], c["family"]) for c in data["cards"]]
    need(pairs == [(k["id"], f["id"]) for k in kinds for f in families if k["id"] in f["kinds"]], "the cards aren't one a kind and family")
    ids = [i for c in data["cards"] for i in c["ids"].values()]
    need(len(set(ids)) == len(ids), "a card ID is in twice")
    for c in data["cards"]:
        need(list(c["ids"]) == (list(rules["grades"]) if c["kind"] in skill_kinds else ["Unique"]), f"{c['name']}: wrong grades")
        need(c["name"] == f"{kinds[c['kind'] - 1]['name']} of {families[c['family'] - 1]['name']}", f"{c['name']}: not its kind and family")
        for grade, i in c["ids"].items():
            need(i == 810_000_000 + c["kind"] * 100_000 + GRADE_DIGITS[grade] * 10_000 + c["family"], f"{i}: off the ID pattern")
        need(c["icon"].startswith(PICTURE_PREFIX), f"{c['icon']}: not a card's picture")
        # A Scales has two main stats of 10, the other skill cards one of 20.
        scales = c["kind"] == 6
        if "stats" in c:
            need(c["kind"] in skill_kinds and [s["base"] for s in c["stats"]] == ([10, 10] if scales else [20]) and all(s["name"].strip() for s in c["stats"]), f"{c['name']}: other main stats")
            need(c["stats_confirmed"] in ("global index", "Korean index"), f"{c['name']}: its main stats don't say where they're from")
        if "stat_per_enchant" in c:
            need(c["kind"] in skill_kinds and c["stat_per_enchant"] == (2 if c["family"] >= 5 and not scales else 1), f"{c['name']}: its main stat grows otherwise")
    named = {c["icon"] for c in data["cards"]}
    need(len(named) == len(pairs), "two cards share a picture")
    if not pictures:
        return 0
    there = {p.stem: p for p in gamedata.glob(PICTURE_PREFIX + "*")}
    need(set(there) == named, f"pictures and names differ: {sorted(set(there) ^ named)}")
    for p in there.values():
        head = p.read_bytes()[:12]
        need(p.suffix == ".webp" and head[:4] == b"RIFF" and head[8:] == b"WEBP", f"{p.name}: not a WebP picture")
        need(p.stat().st_size <= MAX_PICTURE_BYTES, f"{p.name}: too big for the app")
    total = sum(p.stat().st_size for p in there.values())
    need(total <= MAX_PICTURES_BYTES, f"the pictures come to {total} bytes")
    return total


def text(data):
    """JSON with one row a line, so that a change shows as the rows it touches."""
    def line(v):
        return json.dumps(v, ensure_ascii=False)

    def block(v, deep):
        pad, end = "  " * (deep + 1), "  " * deep
        if isinstance(v, dict):
            # The classes are four pools long: a line a pool.
            wide = [k for k, x in v.items() if isinstance(x, dict) and (k in ("grades", "pools") or "pools" in x)]
            rows = [f"{line(k)}: {block(x, deep + 1) if k in wide else line(x)}" for k, x in v.items()]
            return "{\n" + ",\n".join(pad + r for r in rows) + f"\n{end}}}"
        return "[\n" + ",\n".join(pad + line(x) for x in v) + f"\n{end}]"

    return "{\n" + ",\n".join(f"  {line(k)}: {block(v, 1)}" for k, v in data.items()) + "\n}\n"


def shrink(folder, icons, gamedata):
    try:
        from PIL import Image
    except ImportError:
        sys.exit("arcana-data: --pictures needs Pillow")
    missing = [i for i in icons if not (folder / f"{i}.png").is_file()]
    need(not missing, f"no picture for {', '.join(missing)}")
    for icon in icons:
        with Image.open(folder / f"{icon}.png") as im:
            need(im.width == im.height >= PICTURE_PX, f"{icon}: {im.width}x{im.height}, not a square big enough")
            small = im.convert("RGB").resize((PICTURE_PX, PICTURE_PX), Image.Resampling.LANCZOS)
        small.save(gamedata / f"{icon}.webp", quality=PICTURE_QUALITY, method=6)


def main():
    root = Path(__file__).resolve().parent.parent
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--table", type=Path)
    p.add_argument("--skills", type=Path)
    p.add_argument("--cards", type=Path)
    p.add_argument("--pictures", type=Path)
    p.add_argument("--gamedata", type=Path, default=root / "gamedata")
    p.add_argument("--check", action="store_true")
    a = p.parse_args()
    out = a.gamedata / "arcana.json"
    if a.check:
        data = read(out)
    else:
        need(a.table and a.skills and a.cards, "give --table, --skills and --cards, or --check")
        data = build(read(a.table), read(a.skills), read(a.cards))
        check(data, a.gamedata, pictures=False)
        written = text(data)
        need(json.loads(written) == data, "the file wouldn't read back the same")
        if a.pictures:
            shrink(a.pictures, [c["icon"] for c in data["cards"]], a.gamedata)
        check(data, a.gamedata)
        out.write_text(written, encoding="utf-8")
    total = check(data, a.gamedata)
    print(f"{out}: {len(data['classes'])} classes, {len(data['cards'])} cards, {len(data['sets'])} sets, pictures {total:,} bytes")


if __name__ == "__main__":
    main()
