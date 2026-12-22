"""Checks for mc_play_logic: the game's rules hold on both sites. Run: python test_mc_play_logic.py"""
import math
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "lib"))
from mc_play_logic import EYE, NEIGHBOURS, REACH, Story, centre  # noqa: E402


def shot(start, end, **kw):
    s = dict(start=start, end=end, camera="first_person", subject="steve", action="idle", time="day", lapse=False,
             weather="clear", part=None, moment=None)
    s.update(kw)
    return s


HOUSE = dict(durationSeconds=30.0, seed=7, site="house", hero={"t": 29.0}, shots=[
    shot(0, 6, part="tree"), shot(6, 8, part="table"), shot(8, 12.5, part="foundation"),
    shot(12.5, 16.5, camera="orbit", part="walls"), shot(16.5, 18, part="windows"), shot(18, 21.5, part="roof"),
    shot(21.5, 24.5, part="torches", time="sunset"), shot(24.5, 26, part="door", time="sunset"),
    shot(26, 28.5, subject="zombie", time="night"), shot(28.5, 30, camera="orbit", time="night")])

MINE = dict(durationSeconds=30.0, seed=7, site="mine", hero={"t": 28.0}, shots=[
    shot(0, 3, part="entrance"), shot(3, 9.5, part="stairs"), shot(9.5, 11.5, part="coal"), shot(11.5, 16.0, part="torch"),
    shot(16.0, 17.8, part="iron"), shot(17.8, 22.0, part="deep"), shot(22.0, 24.3, part="lava"), shot(24.3, 30, part="diamonds")])


# a story told by playing: the house stands, a zombie hits the player, the player kills it, eats, runs inside
# and shuts the door; a new zombie looks in at the window at night
STORY = dict(durationSeconds=30.0, seed=7, site="house", built=True, hero={"t": 24.0}, shots=[
    shot(0, 3, time="sunset"), shot(3, 8, subject="zombie", moment="hurt", time="sunset"),
    shot(8, 13, subject="zombie", moment="fight", time="sunset"), shot(13, 16, moment="eat", time="sunset"),
    shot(16, 21, moment="hide", time="night"), shot(21, 26, subject="zombie", time="night"),
    shot(26, 30, camera="orbit", time="night")])


def check(tl):
    st = Story(tl)
    assert not st.problems, st.problems
    still, last = 0.0, None                                 # a part's shot never freezes (the QC check would fail it)
    for f in range(int(tl["durationSeconds"] * 30)):
        t = f / 30
        s = next(x for x in tl["shots"] if x["start"] <= t < x["end"] or x is tl["shots"][-1])
        pl = st.player(t)
        pose = (*pl["pos"], round(pl["yaw"], 4), round(pl["pitch"], 4))
        moving = pl["walking"] or st.swing(t) is not None or st.drops(t) or not s.get("part")
        still = 0.0 if (moving or pose != last) else still + 1 / 30
        assert still < 0.5, ("the picture freezes", t, s.get("part"))
        last = pose
    solid = st.site.solid()
    for f in range(int(tl["durationSeconds"] * 12)):       # a camera that is not the player's eyes is never inside a block
        t = f / 12
        if st.first_person(t):
            continue
        pos, _, _ = st.camera(t)
        c = tuple(math.floor(v) for v in pos)
        there, _ = st.blocks(t)
        b = there.get(c) or solid.get(c)
        assert b is None or b in ("oak_leaves",), ("camera inside a block", t, pos, b)
    static = st.site.solid()
    assert st.ops, "nothing happened"

    for op in st.ops:
        if op.get("built"):                                                  # there from the start, not placed
            continue
        t = op["t0"]
        pl = st.player(t)
        eye = (pl["pos"][0], pl["pos"][1], pl["pos"][2] + EYE)
        d = math.dist(eye, centre(op["cell"]))
        assert d <= REACH + 0.05, (op, d)                                    # reach
        if op["kind"] == "place":
            there, _ = st.blocks(t - 1e-3)
            cell = op["cell"]
            assert cell not in there and cell not in static, ("placed into a block", op)
            if op["block"] == "wall_torch":
                f = op["facing"]
                wall = (cell[0] - f[0], cell[1] - f[1], cell[2] - f[2])
                assert wall in static or wall in there, ("torch on no wall", op)
            else:
                assert any((cell[0] + a, cell[1] + b, cell[2] + c) in static or (cell[0] + a, cell[1] + b, cell[2] + c) in there
                           for a, b, c in NEIGHBOURS), ("placed in the air", op)
        else:
            assert op["t1"] >= op["t0"] + 0.25, ("broken at once", op)       # a break takes time; the crack is seen

    # the player never walks through a block
    k = 0
    while k / 30 < tl["durationSeconds"]:
        t = k / 30
        pl = st.player(t)
        there, _ = st.blocks(t)
        x, y, z = pl["pos"]
        for ox in (-0.24, 0.24):
            for oy in (-0.24, 0.24):
                for dz in (0.05, 1.0, 1.75):
                    c = (math.floor(x + ox), math.floor(y + oy), math.floor(z + dz))
                    b = there.get(c) or static.get(c)
                    open_door = b == "oak_door" and st.door_open(t) > 0.9
                    assert b is None or open_door or b in ("torch", "wall_torch", "oak_leaves"), (t, pl["pos"], c, b)
        pos, look, lens = st.camera(t)
        assert all(math.isfinite(v) for v in pos + look) and 18 <= lens <= 40
        bar, slot = st.hotbar(t)
        assert len(bar) == 9 and 0 <= slot < 9
        k += 1

    ev = st.events()
    assert ev == sorted(ev, key=lambda e: e["t"])
    kinds = {e["type"] for e in ev}
    assert {"dig", "break", "plop"} <= kinds or "place" in kinds or {"hit", "door"} <= kinds or "eat" in kinds, kinds
    return st


house = check(HOUSE)
placed = [op for op in house.ops if op["kind"] == "place"]
blocks = {op["block"] for op in placed}
assert {"cobblestone", "oak_planks", "oak_log", "glass", "oak_door", "torch", "crafting_table"} <= blocks, blocks
assert len(placed) == 1 + 15 + 28 + 3 + 25 + 2 + 1, len(placed)           # table, foundation (door gap), walls (door, windows), windows, roof, torches, door
assert sum(1 for op in house.ops if op["kind"] == "break") == 4             # four logs; the top one stays in the leaves
assert house.mob("zombie", 27.9)["loc"][0] < house.site.hx                  # the zombie stops outside the wall
inside = house.player(27.0)["pos"]
assert house.site.inside(inside), inside                                     # and the player is inside at night
bar, _ = house.hotbar(1.0)
assert bar == [None] * 9                                                      # nothing in the hands at the start
assert house.hotbar(4.9)[0][0] == "oak_log"                                   # the logs went into the hotbar

mine = check(MINE)
dug = {op["block"] for op in mine.ops if op["kind"] == "break"}
assert {"stone", "coal_ore", "iron_ore", "deepslate", "deepslate_diamond_ore"} <= dug, dug
assert all(op["tool"] == "iron_pickaxe" for op in mine.ops if op.get("block") == "deepslate_diamond_ore")
lava = [op for op in mine.ops if op["cell"] == mine.site.lava_hole]
assert lava[0]["kind"] == "break" and lava[1]["kind"] == "place" and lava[1]["block"] == "cobblestone"
assert lava[1]["t0"] - lava[0]["t1"] < 1.5                                   # closed before lava flows a block
assert mine.underground(25.0) and not mine.underground(1.0)
assert "diamond" in mine.hotbar(29.9)[0]

# the thumbnail pictures: every angle films from open air, has a subject, and never films from inside the player

for st in (house, mine):
    for kind in ("wide", "tall"):
        for k in range(Story.HERO_VARIANTS):
            h = st.hero(kind, k)
            assert not st._hero_blocked(h["pos"], h["t"]), (st.site_name, kind, k, h["pos"])
            assert h["subject"] and h["lens"] > 10 and h["view"] in ("first", "third")
            if h["player"]:
                assert math.dist(h["pos"], st.player(h["t"])["pos"]) > 1.2
            assert all(len(p) == 3 and w > 0 for p, _, w in h["lights"])
# the split thumbnail: a "before" of the house, same camera, empty plot, in daylight; none underground
for k in range(Story.HERO_VARIANTS):
    after = Story(HOUSE).hero("wide", k)
    hb = Story(HOUSE).hero_before("wide", after)
    if hb is not None:
        assert hb["t"] < after["t"] and hb["pos"] == after["pos"] and not hb["player"], hb
        assert not any(o["kind"] == "place" and o["t0"] <= hb["t"] for o in Story(HOUSE).ops), "the plot is empty in the before picture"
assert Story(MINE).hero_before("wide", Story(MINE).hero("wide", 0)) is None
h = house.hero("wide", 0)
assert h["face"] and house.mob("zombie", h["t"]) is not None                 # the house thumbnail shows the zombie's face
inside = house.hero("wide", 1)
assert house.site.inside(inside["pos"]) and not inside["player"]          # and a view from inside, through the window
story = check(STORY)
hurt_at = story.hits[0]
assert 3 < hurt_at < 8 and story.hurt_flash(hurt_at + 0.05) > 0.5 and story.hearts(hurt_at + 0.1) == 17
die = next(e["t"] for e in story.mob_fx["zombie"] if e["kind"] == "die")
assert 8 < die < 13 and story.mob("zombie", die + 0.2)["fall"] > 0.2      # it falls over
assert story.poofs(die + 0.7) and story.mob("zombie", die + 1.0) is None  # goes up in smoke, then is gone
assert story.mob("zombie", 24.0) is not None                              # a new one comes at night
assert sum(1 for k in story.swings if 8 < k < 13) == 3                    # three sword hits
assert "iron_sword" in story.hotbar(12.0)[0] and "bread" in story.hotbar(15.0)[0]
assert story.food(13.0) == 12 and story.food(16.0) == 17                  # bread: 5 food points
assert story.door_open(story.door_keys[0][0] + 0.3) == 1.0 and story.door_open(29.0) == 0.0
assert story.site.inside(story.player(25.0)["pos"])                       # inside, the door shut behind
assert not any(o["t0"] >= 0 for o in story.ops if o["kind"] == "place")   # the house was there; nothing was built
assert Story(STORY).hero_before("wide", Story(STORY).hero("wide", 0)) is None
# what a story can't do is caught
bad = Story(dict(STORY, shots=[shot(0, 5, subject="zombie", moment="fight", time="day"), shot(5, 8, moment="eat"),
                            shot(8, 11, moment="eat"), shot(11, 14, moment="eat")]))   # 12, 17, 20: the third is refused
assert any("sunset or night" in p for p in bad.problems) and any("food bar is full" in p for p in bad.problems), bad.problems
assert any("door" in p for p in Story(dict(STORY, built=False, shots=[shot(0, 6, moment="hide")])).problems)
assert any("already built" in p for p in Story(dict(STORY, shots=[shot(0, 6, part="walls")])).problems)
# a knock at the door: inside after hiding, the player opens the door and steps out to fight
KNOCK = dict(STORY, shots=[shot(0, 4, time="sunset"), shot(4, 9, moment="hide", time="night"),
                           shot(9, 13, subject="zombie", time="night"), shot(13, 19, subject="zombie", moment="fight", time="night"),
                           shot(19, 22, time="night")])
knock = check(KNOCK)
die = next(e["t"] for e in knock.mob_fx["zombie"] if e["kind"] == "die")
assert 13 < die < 19 and not knock.site.inside(knock.player(die)["pos"]), "he fights outside, at the door"
assert knock.door_open(die) == 1.0                                           # the door he opened stays open
print("all mc_play logic checks passed")
