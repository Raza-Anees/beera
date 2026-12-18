"""mc_world: a generic Minecraft scene driven by the shot list (see mc_world_logic.py for the motion).

Built from the job's seed, so the same seed always gives the same world: the render stage builds
it again exactly as the scene stage did.
"""
import math
import random

import mc
from mc_world_logic import Story
from story import rnd

FLOWERS = [("block/short_grass.png", mc.GRASS_TINT)] * 6 + [
    ("block/poppy.png", None), ("block/dandelion.png", None), ("block/oxeye_daisy.png", None),
    ("block/cornflower.png", None), ("block/azure_bluet.png", None)]
HILL = ["stone"] * 8 + ["andesite"] * 2 + ["cobblestone", "coal_ore", "gravel"]


def noise(x, y, seed):
    """Smooth 0..1 value noise from a few sine waves with seed-picked phases."""
    v = 0.0
    for k, (fx, fy, w) in enumerate(((0.071, 0.043, 0.5), (0.13, 0.17, 0.3), (0.31, 0.27, 0.2))):
        v += w * (0.5 + 0.5 * math.sin(x * fx + rnd(seed * 7 + k) * 6.28) * math.cos(y * fy + rnd(seed * 11 + k) * 6.28))
    return v


class Scene:
    def __init__(self, ctx):
        tl = ctx.timeline
        self.story = st = Story(tl)
        self.cam = ctx.cam
        coll = ctx.coll
        seed = st.seed
        rng = random.Random(seed)
        self.seed = seed

        y0, y1 = -34, int(st.path_length()) + 46
        x0, x1 = -34, 34
        river_side = -1 if rnd(seed * 3) < 0.5 else 1
        self.river_x = river_side * (11 + int(rnd(seed * 5) * 3))
        hill_start = 16 + int(rnd(seed * 17) * 4)
        path_block = rng.choice(["gravel", "coarse_dirt", "coarse_dirt"])

        vox = mc.Voxels()
        self.ground = {}
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                if abs(x - self.river_x) <= 1:                                  # the river, two blocks deep
                    vox.column(x, y, -2, surface=rng.choice(["sand", "gravel", "sand"]), below="dirt", depth=3)
                    for z in (-2, -1):
                        vox.set(x, y, z, "water")
                    continue
                top = 0
                if abs(x) > hill_start:
                    top = int((abs(x) - hill_start) * (0.35 + 0.6 * noise(x, y, seed)))
                    top = min(top, 9)
                near = abs(x - self.river_x) == 2
                if abs(x) <= 1 and rnd(x * 977 + y * 131 + seed) > 0.12:
                    vox.column(x, y, 0, surface=path_block, depth=3)
                elif top >= 4 and rnd(x * 31 + y * 7 + seed) < 0.35:
                    vox.column(x, y, top, surface=HILL[int(rnd(x * 13 + y * 3) * len(HILL)) % len(HILL)], below="stone", depth=3)
                else:
                    vox.column(x, y, top, surface="sand" if near else "grass", depth=3 if top < 2 else 4)
                self.ground[(x, y)] = top

        trees, tries = 0, 0
        want = int((y1 - y0) * 0.33)
        while trees < want and tries < want * 20:
            tries += 1
            x, y = rng.randint(x0 + 3, x1 - 3), rng.randint(y0 + 3, y1 - 3)
            if abs(x) < 8 or abs(x - self.river_x) < 4:
                continue
            g = self.ground.get((x, y), 0)
            mc.tree(vox, x, y, g, rng.choice((4, 5, 5, 6)), seed=seed * 100 + trees)
            trees += 1
        self.world = vox.build("World", coll)
        self.water = mc.block_materials("water")[0]

        placed, tries = 0, 0
        want = int((y1 - y0) * 1.1)
        while placed < want and tries < want * 10:
            tries += 1
            x, y = rng.randint(-7, 7), rng.randint(y0 + 2, y1 - 2)
            if abs(x) <= 1 or abs(x - self.river_x) <= 2 or self.ground.get((x, y), 0) != 0:
                continue
            rel, tint = FLOWERS[int(rnd(x * 7 + y * 3 + seed) * len(FLOWERS)) % len(FLOWERS)]
            mc.plant(f"P{placed}", rel, coll, (x, y, 0), tint=tint)
            placed += 1

        self.steve = mc.humanoid("Steve", coll, "entity/player/wide/steve.png")
        self.gary = mc.humanoid("Gary", coll, "entity/zombie/zombie.png", old_layout=True)
        self.creeper = mc.creeper("Creeper", coll)

        self.sky = mc.Sky(ctx.scene, coll, tilt=0.38, azimuth=0.35 * river_side, moon_power=1.5)
        self.clouds = mc.clouds(coll, count=16, area=80.0, z=46.0, seed=seed + 3)
        self.counts = {"trees": trees, "plants": placed, "world_y": [y0, y1], "river_x": self.river_x,
                       "path_block": path_block}

    def apply(self, t):
        st = self.story
        s_loc = st.actor("steve", t)["loc"]
        angle = st.sun_angle(t)
        # rain greys a day sky; at night the same grey would light the scene up, so it fades out
        day = max(0.0, min(1.0, (self.sky.direction(angle).z + 0.1) / 0.3))
        self.sky.set(angle, center=(0.0, s_loc[1], 0.0), gloom=st.gloom(t) * day,
                     floor=-0.2 if st.in_lapse(t) else None)
        for ob, home, drift in self.clouds:
            ob.location = (home.x + drift * t * 0.05, home.y + s_loc[1] * 0.85, home.z)
        mc.set_strip_frame(self.water, int(t * 12), 32)

        for who, mob in (("steve", self.steve), ("zombie", self.gary), ("creeper", self.creeper)):
            a = st.actor(who, t)
            mob.show(a["show"])
            if not a["show"]:
                continue
            mob.place(a["loc"], a["yaw"], pitch=-a.get("lean", 0.0))
            if who == "creeper":
                walk = a["stride"] > 0
                s = math.sin(a["phase"]) * (0.5 if walk else 0.0)
                mob.pose(leg_fr=s, leg_bl=s, leg_fl=-s, leg_br=-s, head=a["pose"]["head"])
                continue
            mc.walk_pose(mob, a["phase"], stride=a["stride"], zombie=(who == "zombie"))
            mob.pose(**a["pose"])

        pos, look, lens = st.camera(t)
        self.cam.data.lens = lens
        self.cam.location = pos
        mc.look_at(self.cam, look)
