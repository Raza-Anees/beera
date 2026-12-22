"""mc_play: Minecraft as it is played. Plain Python, no Blender, so it is tested (test_mc_play_logic.py).

Seen in first person (the hand, the crosshair, the hotbar) or from a third-person camera. The player does
real things with the game's own rules, in the order the shot list asks:

  house site   chop a tree, put down a crafting table, then build a small house block by block:
               foundation, walls, windows, roof (from inside), door, torches. A night inside.
  mine site    dig a staircase into a hill, light it with torches, mine coal and iron, wall off lava with
               cobblestone, and mine diamonds with an iron pickaxe, deep down in the deepslate.

Rules kept, so the footage is honest (BUILD_SPEC: never show what the game does not have):
  - reach: every block placed or broken is at most 4.5 blocks from the player's eyes
  - a block is placed against a block that is there (or the ground); never in the air, never inside the player
  - breaking takes time, the crack runs through its 10 stages, and the block drops what the game drops
    (stone gives cobblestone, coal ore gives coal, iron ore gives raw iron, diamond ore gives a diamond)
  - the right tool: stone and ores need a pickaxe, iron needs a stone pickaxe or better, diamond an iron one
  - zombies do not break a wooden door (normal difficulty) and do not come through glass
  - nothing floats up into place, nothing pops: blocks appear at once, as in the game
Jump cuts between shots are editing (the hotbar may have new blocks after one), not a game feature.

Story moments (a shot's "moment"), so a story is told by playing, not by puppets:
  fight   a zombie walks up; three hits with an iron sword (each flashes it red and knocks it back), it falls
          and goes up in smoke, as mobs do
  hurt    a zombie walks up and hits the player: 3 health points (normal difficulty), the screen flashes red,
          the player is knocked back
  eat     bread: the hand comes up, 1.6 s of eating (the game's time), the food bar fills by 5 points; only
          when the bar is not full, as in the game
  hide    run to the house, open the door, go in, turn round and shut it. Needs the door: the house is built
          at the start ("built") or the door part came before
A built house ("built": true) stands from the first frame: its blocks are there, and no house part is done again.
"""
import math

from story import clamp, rnd, smooth

STEP = 1.0 / 30.0
EYE = 1.62                     # eye height above the feet
REACH = 4.5                    # survival block reach
WALK = 4.3                     # walking speed, blocks per second
SPRINT = 5.6                   # sprinting, for longer walks
CLEAR = 2.2                    # third-person cameras keep this far from a character they are not filming

# seconds to break, by block and tool (Minecraft's break times; the shot may run them faster, as a cut would)
BREAK = {
    ("oak_log", "hand"): 3.0, ("oak_log", "wooden_axe"): 1.5,
    ("stone", "stone_pickaxe"): 0.6, ("stone", "iron_pickaxe"): 0.4,
    ("coal_ore", "stone_pickaxe"): 1.15, ("coal_ore", "iron_pickaxe"): 0.75,
    ("iron_ore", "stone_pickaxe"): 1.15, ("iron_ore", "iron_pickaxe"): 0.75,
    ("deepslate", "iron_pickaxe"): 0.75, ("deepslate_diamond_ore", "iron_pickaxe"): 1.15,
    ("dirt", "hand"): 0.75, ("grass", "hand"): 0.9,
}
# what a block drops when broken
DROP = {"stone": "cobblestone", "coal_ore": "coal", "iron_ore": "raw_iron", "deepslate": "cobbled_deepslate",
        "deepslate_diamond_ore": "diamond", "oak_log": "oak_log", "grass": "dirt", "dirt": "dirt"}
# items that are blocks (shown as small cubes when dropped, in the hand and on the hotbar)
BLOCK_ITEMS = {"oak_log", "oak_planks", "cobblestone", "glass", "crafting_table", "cobbled_deepslate", "dirt", "stone"}

HOUSE_PARTS = ("tree", "table", "foundation", "walls", "windows", "roof", "door", "torches")
MOMENTS = ("fight", "hurt", "eat", "hide")
HOUSE_BUILT = ("table", "foundation", "walls", "windows", "roof", "door", "torches")   # what a built house has from the start
ZOMBIE_WALK = 1.9              # blocks per second
HP, FOOD = 20, 20              # health and food points (the HUD shows each icon as 2 points)
GONE = 0.9                     # a mob that dies falls over, then is gone this long after
MINE_PARTS = ("entrance", "stairs", "coal", "torch", "iron", "deep", "lava", "diamonds")


def _shot_at(shots, t):
    for s in shots:
        if s["start"] <= t < s["end"]:
            return s
    return shots[-1] if t >= shots[-1]["start"] else shots[0]


def _ang(a, b):
    """Shortest turn from angle a to angle b."""
    return (b - a + math.pi) % (2 * math.pi) - math.pi


def Vector3(x, y, z):
    """A unit vector (no mathutils outside Blender)."""
    n = math.sqrt(x * x + y * y + z * z) or 1.0
    return (x / n, y / n, z / n)


def look_angles(eye, target):
    """(yaw, pitch) from eye to target. yaw 0 = +Y, positive towards +X; pitch positive = up."""
    dx, dy, dz = target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]
    return math.atan2(dx, dy), math.atan2(dz, math.hypot(dx, dy))


def direction(yaw, pitch):
    c = math.cos(pitch)
    return (math.sin(yaw) * c, math.cos(yaw) * c, math.sin(pitch))


def centre(cell):
    return (cell[0] + 0.5, cell[1] + 0.5, cell[2] + 0.5)


NEIGHBOURS = ((0, 0, -1), (0, 0, 1), (1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0))


# ------------------------------------------------------------------ the sites
class House:
    """A meadow with a tree and a 5x5 house plot in front of the player."""
    hx, hy = -2, 5                               # the house's south-west corner block
    door = (0, 5)                                # x, y of the door (front wall, middle)
    tree = (4, 1)                                # the tree the player chops
    table = (2, 1, 0)

    def __init__(self, seed):
        self.seed = seed
        hx, hy = self.hx, self.hy
        ring = [(x, y) for x in range(hx, hx + 5) for y in range(hy, hy + 5) if x in (hx, hx + 4) or y in (hy, hy + 4)]
        ring.sort(key=lambda p: (math.atan2(p[0] - (hx + 2), p[1] - (hy + 2)) + 2 * math.pi) % (2 * math.pi))
        corners = {(hx, hy), (hx + 4, hy), (hx, hy + 4), (hx + 4, hy + 4)}
        self.windows = [(hx, hy + 2, 1), (hx + 4, hy + 2, 1), (hx + 2, hy + 4, 1)]
        door = self.door
        plan = {}
        plan["foundation"] = [(x, y, 0, "cobblestone") for x, y in ring if (x, y) != door]
        walls = []
        for z in (1, 2):
            for x, y in ring:
                if (x, y) == door and z == 1:
                    continue
                if (x, y, z) in self.windows:
                    continue
                walls.append((x, y, z, "oak_log" if (x, y) in corners else "oak_planks"))
        plan["walls"] = walls
        plan["windows"] = [(x, y, z, "glass") for x, y, z in self.windows]
        roof = [(x, y, 3) for x in range(hx, hx + 5) for y in range(hy, hy + 5)]
        # edge first (it rests on the walls), then inwards: every block has a neighbour when it is placed
        roof.sort(key=lambda c: (-max(abs(c[0] - (hx + 2)), abs(c[1] - (hy + 2))), math.atan2(c[0] - hx - 2, c[1] - hy - 2)))
        plan["roof"] = [(x, y, z, "oak_planks") for x, y, z in roof]
        plan["door"] = [(door[0], door[1], 0, "oak_door")]
        plan["torches"] = [(hx + 1, hy + 3, 0, "torch"), (door[0] - 1, door[1] - 1, 0, "torch")]
        plan["table"] = [(*self.table, "crafting_table")]
        self.plan = plan
        tx, ty = self.tree
        self.logs = [(tx, ty, z) for z in range(0, 5)]
        self.chop = self.logs[:4]                 # the top log stays up in the leaves, as it does in the game

    def solid(self):
        """Blocks of the world that never change (ground, the tree's leaves). Placed and broken ones are not here."""
        cells = {}
        for x in range(-28, 29):
            for y in range(-22, 34):
                cells[(x, y, -1)] = "grass"
                cells[(x, y, -2)] = "dirt"
        tx, ty = self.tree
        for dx in range(-2, 3):
            for dy in range(-2, 3):
                for z in (3, 4):
                    if (dx, dy) != (0, 0) and not (abs(dx) == 2 and abs(dy) == 2 and rnd(self.seed + dx * 7 + dy + z) < 0.6):
                        cells[(tx + dx, ty + dy, z)] = "oak_leaves"
        for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
            cells[(tx + dx, ty + dy, 5)] = "oak_leaves"
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            cells[(tx + dx, ty + dy, 6)] = "oak_leaves"
        cells[(tx, ty, 6)] = "oak_leaves"
        return cells

    def breakable(self):
        return {c: "oak_log" for c in self.logs}

    def inside(self, p):
        return self.hx + 0.6 < p[0] < self.hx + 4.4 and self.hy + 0.6 < p[1] < self.hy + 4.4


class Mine:
    """A hill with a staircase into it, and a deepslate tunnel far below (reached by a cut)."""
    DEEP = -54                                   # z of the deep tunnel's floor

    def __init__(self, seed):
        self.seed = seed
        # the staircase: step k has its floor at z = -k, in the column y = 3 + k
        self.steps = 6
        stair = []
        for k in range(self.steps):
            y, z = 3 + k, -k
            stair.append([(0, y, z + 2), (0, y, z + 1), (0, y, z)])      # head room first, then down to the floor
        self.stair = stair
        # the deep tunnel: along +Y at x = 0, floor at DEEP, two blocks tall
        d = self.DEEP
        self.deep = [[(0, 60 + k, d + 1), (0, 60 + k, d)] for k in range(5)]
        # ores in the tunnel walls, next to where the player is when the shot list gets to them
        self.ore = {(1, 6, -2): "coal_ore", (1, 6, -1): "coal_ore", (-1, 8, -4): "iron_ore", (-1, 8, -5): "iron_ore"}
        # the tunnel behind the player when the cut lands deep down (already dug, off screen)
        self.dug = [(0, y, z) for y in (57, 58, 59) for z in (d, d + 1)]
        self.lava_hole = (1, 62, d)              # break this and lava is behind it; then cobblestone goes back in
        self.lava = [(2, 61, d), (2, 62, d), (2, 63, d), (3, 62, d), (3, 61, d), (2, 62, d - 1), (3, 63, d)]
        self.diamonds = [(0, 65, d), (0, 65, d + 1), (-1, 64, d)]
        # wall torches: (the air cell it hangs in, which way it faces: away from the wall it is on)
        self.torches = [((0, 7, -3), (1, 0, 0)), ((0, 58, d + 1), (1, 0, 0))]

    def tunnel(self):
        return [c for step in self.stair for c in step] + [c for seg in self.deep for c in seg]

    def ground_top(self, x, y):
        """The hill: flat in front (y < 3), rising behind."""
        if y < 3:
            return 0
        return min(8, 3 + int((y - 3) * 0.6 + 1.5 * rnd(self.seed + x * 31 + y * 7)) // 2 + 1)

    def solid(self):
        cells = {}
        holes = set(self.tunnel()) | {self.lava_hole} | set(self.diamonds) | set(self.ore) | set(self.dug)
        for x in range(-16, 17):
            for y in range(-12, 24):
                top = self.ground_top(x, y)
                for z in range(-12, top):
                    if (x, y, z) in holes:
                        continue
                    cells[(x, y, z)] = "grass" if z == top - 1 else ("dirt" if z >= top - 3 else "stone")
        for x in range(-4, 5):
            for y in range(56, 72):
                for z in range(self.DEEP - 3, self.DEEP + 5):
                    if (x, y, z) in holes:
                        continue
                    cells[(x, y, z)] = "deepslate"
        for c in self.lava:
            cells[c] = "lava"
        for k, c in enumerate(list(cells)):
            if cells[c] == "stone" and rnd(self.seed * 3 + k) < 0.025:
                cells[c] = "coal_ore"
        return cells

    def breakable(self):
        out = {}
        for c in self.tunnel():
            out[c] = "deepslate" if c[2] < -20 else ("grass" if c[2] == self.ground_top(c[0], c[1]) - 1 else
                                                      "dirt" if c[2] >= self.ground_top(c[0], c[1]) - 3 else "stone")
        out.update(self.ore)
        out[self.lava_hole] = "deepslate"
        for c in self.diamonds:
            out[c] = "deepslate_diamond_ore"
        return out


# ------------------------------------------------------------------ the story
class Story:
    def __init__(self, timeline):
        self.tl = timeline
        self.shots = timeline["shots"]
        self.duration = float(timeline["durationSeconds"])
        self.seed = int(timeline.get("seed", 1))
        self.site_name = timeline.get("site", "house")
        self.site = House(self.seed) if self.site_name == "house" else Mine(self.seed)
        # the sun, as in mc_world (it only needs each shot's time of day)
        import mc_world_logic
        self._sky = mc_world_logic.Story(dict(timeline, shots=[dict(s, subject="steve", action="idle") for s in self.shots]))
        self.ops = []            # {"kind", "cell", "block", "t0", "t1", "tool"}
        self.keys = []           # (t, x, y, z, yaw, pitch)
        self.held = []           # (t, item)
        self.hotbar_keys = []    # (t, [9 items or None])
        self.mobs = {}           # who -> [(t, x, y, yaw, walking)]
        self.problems = []       # rules a shot list could not keep (the tests fail on any)
        self.built = bool(timeline.get("built")) and self.site_name == "house"
        self.swings = []         # sword swings: t
        self.mob_fx = {}         # who -> [{"t", "kind": "hit" | "die" | "attack"}]
        self.spawns = {}         # who -> times a mob appears (again)
        self.hp_keys = [(0.0, HP)]
        self.food_keys = [(0.0, FOOD)]
        self.hits = []           # times the player is hurt
        self.eats = []           # (t0, t1)
        self.door_keys = []      # (t, open)
        self.sounds = []         # the moments' game sounds: {"t", "type", "pitch"}
        self._plan()

    # ---------------------------------------------------------- sun and sky
    def sun_angle(self, t):
        return self._sky.sun_angle(t)

    def in_lapse(self, t):
        return self._sky.in_lapse(t)

    def gloom(self, t):
        return self._sky.gloom(t)

    # ---------------------------------------------------------- planning
    def _plan(self):
        site = self.site
        self.present = dict(site.breakable())      # blocks there at the start that can be broken
        self.placed = {}                           # cell -> block placed by the player
        if self.site_name == "house":
            pos, yaw, pitch = (0.5, -1.5, 0.0), 0.0, -0.05
            bar = [None] * 9
        else:
            pos, yaw, pitch = (0.5, -2.5, 0.0), 0.0, 0.02
            bar = ["stone_pickaxe", "torch", "cobblestone", None, None, None, None, None, None]
        self.keys.append((0.0, *pos, yaw, pitch))
        self.hotbar_keys.append((0.0, list(bar)))
        self.held.append((0.0, next((i for i in bar if i), "hand")))
        self.cur = {"pos": pos, "yaw": yaw, "pitch": pitch, "bar": bar}
        if self.built:
            for part in HOUSE_BUILT:
                for x, y, z, b in site.plan[part]:
                    self.ops.append({"kind": "place", "cell": (x, y, z), "block": b, "t0": -1.0, "t1": -1.0, "tool": b, "built": True})
                    self.placed[(x, y, z)] = b
        if any(s.get("moment") == "eat" for s in self.shots):
            self.food_keys = [(0.0, 12)]           # hungry: the game lets you eat only when the food bar is not full
        done = set()
        for s in self.shots:
            part = s.get("part")
            moment = s.get("moment")
            if s["subject"] in ("zombie", "creeper") and moment not in ("fight", "hurt"):
                self._mob_shot(s)
            if part and moment:
                self.problems.append(f"a shot does one thing: {part} or {moment}, not both")
            if moment:
                if moment not in MOMENTS:
                    self.problems.append(f"no moment called {moment}")
                    self._idle(s)
                    continue
                getattr(self, "_moment_" + moment)(s)
                over = self.keys[-1][0] - s["end"]
                if over > 0.05:
                    self.problems.append(f"{moment} needs {over:.1f} s more than its shot has: give that beat more words")
                else:
                    self._linger(s)
            elif part and part not in done:
                done.add(part)
                if self.built and part in HOUSE_BUILT:
                    self.problems.append(f"the house is already built: no {part} part")
                    self._idle(s)
                    continue
                getattr(self, "_part_" + part)(s)
                over = self.keys[-1][0] - s["end"]
                if over > 0.05:
                    self.problems.append(f"{part} needs {over:.1f} s more than its shot has: give that beat more words")
                else:
                    self._linger(s)
            else:
                self._idle(s)
        self._keys_t = [k[0] for k in self.keys]

    def _linger(self, s):
        """Time left over at the end of a part: look round slowly, as a player does, never stand frozen."""
        k = self.keys
        while len(k) > 1 and k[-1][1:] == k[-2][1:]:              # a hold at the end adds nothing
            k.pop()
        start = k[-1][0]
        for op in self.ops:                                        # never turn away from a block being broken
            start = max(start, op["t1"] + 0.15 if op["kind"] == "break" else op["t0"] + 0.25)
        for t0, t1 in self.eats:                                   # nor while eating
            start = max(start, t1 + 0.1)
        left = s["end"] - 0.02 - start
        if left < 0.35:
            self._key(s["end"] - 0.02)
            return
        side = 1.0 if rnd(self.seed * 31 + int(s["start"] * 10)) > 0.5 else -1.0
        yaw, pitch = self.cur["yaw"], self.cur["pitch"]
        swing = min(0.6, 0.25 * left)
        self._key(start)
        self._key(start + 0.55 * left, yaw=yaw + side * swing, pitch=0.5 * pitch - 0.05)
        self._key(s["end"] - 0.02, yaw=yaw + side * 0.35 * swing, pitch=0.7 * pitch)

    def _set_bar(self, t, bar):
        self.cur["bar"] = list(bar)
        self.hotbar_keys.append((t, list(bar)))

    def _hold(self, t, item):
        if not self.held or self.held[-1][1] != item:
            self.held.append((t, item))
        if item in self.cur["bar"]:
            pass
        elif item != "hand":
            bar = list(self.cur["bar"])
            free = bar.index(None) if None in bar else 8
            bar[free] = item
            self._set_bar(t, bar)

    def _key(self, t, pos=None, yaw=None, pitch=None, jump=False):
        c = self.cur
        t = max(t, self.keys[-1][0] + 1e-3) if self.keys else t
        if jump:                                                  # a cut: no frame shows the player in between
            self.keys.append((t - 2e-4, *c["pos"], c["yaw"], c["pitch"]))
        if pos is not None:
            c["pos"] = pos
        if yaw is not None:
            c["yaw"] = c["yaw"] + _ang(c["yaw"], yaw)
        if pitch is not None:
            c["pitch"] = pitch
        self.keys.append((t, *c["pos"], c["yaw"], c["pitch"]))

    def _eye(self, pos=None):
        p = pos or self.cur["pos"]
        return (p[0], p[1], p[2] + EYE)

    def _blocked(self):
        b = set(self._solid_now) | set(self.placed) | set(self.present)
        return {c for c in b if self.placed.get(c) != "torch"}

    def _clear_path(self, a, b, blocked):
        n = max(2, int(math.dist(a[:2], b[:2]) / 0.15))
        z = int(math.floor(a[2] + 0.01))
        for k in range(n + 1):
            x = a[0] + (b[0] - a[0]) * k / n
            y = a[1] + (b[1] - a[1]) * k / n
            for ox in (-0.3, 0.3):
                for oy in (-0.3, 0.3):
                    cx, cy = math.floor(x + ox), math.floor(y + oy)
                    if (cx, cy, z) in blocked or (cx, cy, z + 1) in blocked:
                        return False
        return True

    def _route(self, a, b):
        """Waypoints from a to b that do not go through a block (house site: around the house, or in by the door)."""
        if self.site_name != "house":
            return [b]
        blocked = self._blocked()
        if self._clear_path(a, b, blocked):
            return [b]
        s = self.site
        pts = [(s.hx - 1.6, s.hy - 1.6, 0.0), (s.hx + 6.6, s.hy - 1.6, 0.0), (s.hx - 1.6, s.hy + 6.6, 0.0),
               (s.hx + 6.6, s.hy + 6.6, 0.0), (s.door[0] + 0.5, s.door[1] - 1.4, 0.0), (s.door[0] + 0.5, s.door[1] + 1.5, 0.0),
               (s.hx + 2.5, s.hy + 2.5, 0.0)]
        # shortest way over the waypoints (Dijkstra; a handful of points)
        nodes = [a] + pts + [b]
        n = len(nodes)
        dist, prev, done = [math.inf] * n, [None] * n, [False] * n
        dist[0] = 0.0
        for _ in range(n):
            i = min((k for k in range(n) if not done[k]), key=lambda k: dist[k])
            if dist[i] == math.inf:
                break
            done[i] = True
            for j in range(n):
                if not done[j] and self._clear_path(nodes[i], nodes[j], blocked):
                    d = dist[i] + math.dist(nodes[i][:2], nodes[j][:2])
                    if d < dist[j]:
                        dist[j], prev[j] = d, i
        if dist[-1] == math.inf:
            self.problems.append(f"walk {a} -> {b}: no way round")
            return [b]
        way, k = [], n - 1
        while k:
            way.append(nodes[k])
            k = prev[k]
        return way[::-1]

    def _walk_to(self, t, dest, speed=WALK):
        """Walk there, round anything in the way, turning towards where it goes. Returns the time it gets there."""
        for p in self._route(self.cur["pos"], dest):
            t = self._walk_leg(t, p, speed)
        return t

    def _walk_leg(self, t, dest, speed):
        p = self.cur["pos"]
        if speed == WALK and math.dist(p[:2], dest[:2]) > 4.0:
            speed = SPRINT
        d = math.dist(p[:2], dest[:2]) + abs(p[2] - dest[2])
        if d < 0.05:
            return t
        yaw, _ = look_angles(p, dest)
        turn = 0.18 if abs(_ang(self.cur["yaw"], yaw)) > 0.3 else 0.06     # no turn needed: just go
        self._key(t + turn, yaw=yaw, pitch=-0.1 if self.site_name == "house" else -0.25)
        t_end = t + turn + d / speed
        self._key(t_end, pos=dest)
        return t_end

    def _check_reach(self, cell, kind):
        e = self._eye()
        c = centre(cell)
        if math.dist(e, c) > REACH + 1e-6:
            self.problems.append(f"{kind} {cell}: {math.dist(e, c):.2f} blocks away, the reach is {REACH}")
        p = self.cur["pos"]
        if kind == "place" and math.floor(p[0]) == cell[0] and math.floor(p[1]) == cell[1] and cell[2] in (math.floor(p[2]), math.floor(p[2]) + 1):
            self.problems.append(f"place {cell}: that is where the player stands")

    def _support(self, cell, block):
        """The face the new block is placed against: a neighbour that is there."""
        solid = self._solid_now
        order = NEIGHBOURS if block not in ("torch", "oak_door") else ((0, 0, -1),)
        for d in order:
            n = (cell[0] + d[0], cell[1] + d[1], cell[2] + d[2])
            if n in solid or n in self.placed or n in self.present or n[2] < 0 and self.site_name == "house":
                return n
        self.problems.append(f"place {block} at {cell}: nothing to place it against")
        return (cell[0], cell[1], cell[2] - 1)

    @property
    def _solid_now(self):
        if not hasattr(self, "_solid_cache"):
            self._solid_cache = self.site.solid()
        return self._solid_cache

    def _place(self, t, cell, block, dt):
        """Look at the face, place, return the time after."""
        self._check_reach(cell, "place")
        sup = self._support(cell, block)
        face = tuple((centre(cell)[i] + centre(sup)[i]) / 2 for i in range(3))
        yaw, pitch = look_angles(self._eye(), face)
        aim = min(0.12, dt * 0.45)
        self._key(t + aim, yaw=yaw, pitch=pitch)
        self._hold(t, block if block != "oak_door" else "oak_door")
        t_place = t + aim + 0.02
        self.ops.append({"kind": "place", "cell": cell, "block": block, "t0": t_place, "t1": t_place, "tool": block})
        self.placed[cell] = block
        return t + dt

    def _break(self, t, cell, tool, speed=1.0):
        block = self.present.get(cell) or self.placed.get(cell)
        if block is None:
            self.problems.append(f"break {cell}: no block there")
            return t
        self._check_reach(cell, "break")
        need = {"stone": "pickaxe", "coal_ore": "pickaxe", "iron_ore": "stone", "deepslate": "pickaxe",
                "deepslate_diamond_ore": "iron"}.get(block)
        if need == "pickaxe" and "pickaxe" not in tool or need == "stone" and tool not in ("stone_pickaxe", "iron_pickaxe") \
                or need == "iron" and tool != "iron_pickaxe":
            self.problems.append(f"break {block} with {tool}: it would drop nothing")
        yaw, pitch = look_angles(self._eye(), centre(cell))
        self._key(t + 0.09, yaw=yaw, pitch=pitch)
        self._hold(t, tool)
        real = BREAK.get((block, tool), 0.8)
        dur = max(0.25, real * speed)            # never faster than ~8 frames: the crack is always seen
        t0 = t + 0.1
        self.ops.append({"kind": "break", "cell": cell, "block": block, "t0": t0, "t1": t0 + dur, "tool": tool,
                         "drop": DROP.get(block, block)})
        self.present.pop(cell, None)
        self.placed.pop(cell, None)
        self._key(t0 + dur, yaw=yaw, pitch=pitch)
        return t0 + dur + 0.04

    def _pickup(self, t, item):
        """The drop flies to the player half a second after the break and lands in the hotbar."""
        bar = list(self.cur["bar"])
        if item not in bar:
            free = bar.index(None) if None in bar else 8
            bar[free] = item
            self._set_bar(t + 0.6, bar)

    def _fit(self, now, end, real, overhead=0.14):
        """How fast the breaking goes so it fits before end: 1 = the game's own speed (a cut would do the same)."""
        avail = end - now - 0.15 - overhead * len(real)
        return clamp(avail / max(0.01, sum(real)), 0.05, 1.0)

    def _idle(self, s):
        """No new work: look around a little (a player never stands perfectly still)."""
        t0, t1 = s["start"], s["end"]
        c = self.cur
        yaw, pitch = c["yaw"], c["pitch"]
        if s["subject"] in ("zombie", "creeper") and s["camera"] == "first_person":
            if self.site_name == "house" and self.site.inside(self.cur["pos"]):
                t0 = self._walk_to(t0, (self.site.hx + 2.5, self.site.hy + 2.5, 0.0))
            path = self.mobs[s["subject"]]
            m = path[-1]
            yaw, pitch = look_angles(self._eye(), (m[1], m[2], 1.4))
            self._key(t0 + 0.25, yaw=yaw, pitch=pitch)
        span = t1 - t0
        self._key(t0 + 0.55 * span, yaw=yaw + 0.10 * (1 if rnd(self.seed + int(t0)) > 0.5 else -1), pitch=pitch + 0.03)
        self._key(t1 - 0.02, yaw=yaw - 0.04, pitch=pitch)

    # ---------------------------------------------------------- house parts
    def _part_tree(self, s):
        site = self.site
        t = s["start"]
        tx, ty = site.tree
        t = self._walk_to(t, (tx + 0.5, ty - 1.4, 0.0))
        k = self._fit(t, s["end"], [BREAK[("oak_log", "hand")]] * len(site.chop))
        for cell in site.chop:
            t = self._break(t, cell, "hand", speed=k)
            self._pickup(t, "oak_log")
        self._key(min(s["end"] - 0.02, t + 0.3))

    def _part_table(self, s):
        t = s["start"] + 0.1
        cell = self.site.table
        self._set_bar(t, ["oak_log", "oak_planks", "crafting_table", "stick", None, None, None, None, None])
        stand = (cell[0] + 0.5, cell[1] - 1.6, 0.0)
        t = self._walk_to(t, stand)
        t = self._place(t + 0.2, cell, "crafting_table", 0.5)
        self._key(min(s["end"] - 0.02, t + 0.4), pitch=-0.35)

    def _house_bar(self, t):
        if "cobblestone" not in self.cur["bar"]:
            self._set_bar(t, ["cobblestone", "oak_planks", "oak_log", "glass", "oak_door", "torch", "crafting_table", None, None])

    def _build(self, s, cells, spots):
        """Place cells in order, walking between standing spots (spot(cell) gives where to stand)."""
        self._house_bar(s["start"])
        t = s["start"] + 0.05
        walk = 0.0
        prev = self.cur["pos"]
        for c in cells:
            sp = spots(c)
            if sp != prev:                                         # the real way there, round the walls
                legs = [prev] + self._route(prev, sp)
                for a, b in zip(legs, legs[1:]):
                    d = math.dist(a[:2], b[:2])
                    walk += 0.18 + d / (SPRINT if d > 4.0 else WALK)
            prev = sp
        avail = max(0.4, s["end"] - t - 0.3 - walk)
        dt = clamp(avail / max(1, len(cells)), 0.08, 0.42)
        for x, y, z, block in self._order(cells):
            sp = spots((x, y, z, block))
            if sp != self.cur["pos"]:
                t = self._walk_to(t, sp)
            t = self._place(t, (x, y, z), block, dt)
        self._key(max(t + 0.05, s["end"] - 0.02))

    def _order(self, cells):
        """The given order, except that a block with nothing to rest on yet waits until it has."""
        have = set(self._solid_now) | set(self.placed) | set(self.present)
        left, out = list(cells), []
        while left:
            for i, c in enumerate(left):
                cell = c[:3]
                below_only = c[3] in ("torch", "oak_door")
                ok = any((cell[0] + d[0], cell[1] + d[1], cell[2] + d[2]) in have or cell[2] + d[2] < 0
                         for d in (((0, 0, -1),) if below_only else NEIGHBOURS))
                if ok:
                    break
            else:
                i = 0
            c = left.pop(i)
            have.add(c[:3])
            out.append(c)
        return out

    def _outside_spot(self, c):
        """Stand outside, in front of the wall the block is in, two blocks out."""
        site = self.site
        x, y = c[0], c[1]
        cx, cy = site.hx + 2.5, site.hy + 2.5
        dx, dy = x + 0.5 - cx, y + 0.5 - cy
        if abs(dx) > abs(dy):
            return (cx + math.copysign(5.0, dx), cy, 0.0)
        return (cx, cy + math.copysign(5.0, dy), 0.0)

    def _middle(self, c=None):
        """The middle of the plot: every block of the walls is within reach from here (2.8-3.0 blocks)."""
        return (self.site.hx + 2.5, self.site.hy + 2.5, 0.0)

    def _part_foundation(self, s):
        self._build(s, self.site.plan["foundation"], self._middle)

    def _part_walls(self, s):
        self._build(s, self.site.plan["walls"], self._middle)

    def _part_windows(self, s):
        self._build(s, self.site.plan["windows"], self._middle)

    def _part_roof(self, s):
        site = self.site
        inside = (site.hx + 2.5, site.hy + 2.5, 0.0)

        if self.cur["pos"] != inside:
            s = dict(s, start=self._walk_to(s["start"], inside))
        self._build(s, site.plan["roof"], lambda c: inside)

    def _part_door(self, s):
        site = self.site
        # from inside if the player is in (the night is spent behind it), else from outside
        spot = (site.door[0] + 0.5, site.door[1] + 1.6, 0.0) if site.inside(self.cur["pos"]) else (site.door[0] + 0.5, site.door[1] - 1.6, 0.0)
        self._build(s, site.plan["door"], lambda c: spot)

    def _part_torches(self, s):
        site = self.site
        cells = site.plan["torches"]
        inside = (site.hx + 2.5, site.hy + 2.6, 0.0)
        outside = (site.door[0] + 0.5, site.door[1] - 2.2, 0.0)

        def spot(c):
            return inside if site.inside((c[0] + 0.5, c[1] + 0.5)) else outside
        # outside first, then in through the door, which closes behind
        cells = sorted(cells, key=lambda c: site.inside((c[0] + 0.5, c[1] + 0.5)))
        self._build(s, cells, spot)

    # ---------------------------------------------------------- mine parts
    def _dig_cells(self, t, end, cells, tool, then=None):
        """Break cells one after another so they are done by end. Returns the time after the last."""
        deep = getattr(self.site, "DEEP", None)
        steps = sum(1 for c in cells if then and (self._step_floor_cell(c) or c[2] == deep))
        k = self._fit(t + 0.5 * steps, end, [BREAK.get((self.present.get(c, "stone"), tool), 0.8) for c in cells])
        for c in cells:
            t = self._break(t, c, tool, speed=k)
            self._pickup(t, self.ops[-1]["drop"])
            if then:
                t = then(t, c)
        return t

    def _dig(self, s, cells, tool, then=None):
        t = s["start"] + 0.05
        deep = getattr(self.site, "DEEP", None)
        steps = sum(1 for c in cells if then and (self._step_floor_cell(c) or c[2] == deep))
        k = self._fit(t + 0.5 * steps, s["end"], [BREAK.get((self.present.get(c, "stone"), tool), 0.8) for c in cells])
        for c in cells:
            t = self._break(t, c, tool, speed=k)
            item = self.ops[-1]["drop"]
            self._pickup(t, item)
            if then:
                t = then(t, c)
        self._key(max(t + 0.05, s["end"] - 0.02))
        return t

    def _part_entrance(self, s):
        site = self.site
        t = self._walk_to(s["start"] + 0.05, (0.5, 1.6, 0.0))
        t = self._dig_cells(t, s["end"] - 0.55, site.stair[0], "stone_pickaxe")
        self._walk_to(t, (0.5, 3.5, 0.0))                       # into the opening
        self._key(s["end"] - 0.02)

    def _step_down(self, t, cell):
        """After the floor block of a step is gone, step down onto the one below."""
        if cell[2] == cell[2] and cell == self._step_floor_cell(cell):
            dest = (cell[0] + 0.5, cell[1] + 0.5, float(cell[2]))
            p = self.cur["pos"]
            t = self._walk_leg(t, (p[0], cell[1] + 0.25, p[2]), WALK)     # to the edge of the step
            t = self._walk_leg(t, dest, 8.0)                               # and drop down onto the next one
            return t
        return t

    def _step_floor_cell(self, cell):
        for step in self.site.stair:
            if cell == step[-1]:
                return cell
        return None

    def _part_stairs(self, s):
        site = self.site
        cells = [c for step in site.stair[1:4] for c in step]
        self._dig(s, cells, "stone_pickaxe", then=self._step_down)

    def _part_coal(self, s):
        cells = [c for c, b in self.site.ore.items() if b == "coal_ore"]
        self._dig(s, cells, "stone_pickaxe")

    def _part_torch(self, s):
        """Dig one more step, light it with a torch on the wall, and carry on down."""
        site = self.site
        span = s["end"] - s["start"]
        # dig the next step, light it from where the player stands (not in the torch's spot), then go down
        t = self._dig(dict(s, end=s["start"] + 0.4 * span), site.stair[4], "stone_pickaxe")
        cell, facing = site.torches[0]
        t = self._wall_torch(t, cell, facing)
        t = self._step_down(t, site.stair[4][-1])
        self._dig(dict(s, start=t), site.stair[5], "stone_pickaxe", then=self._step_down)

    def _wall_torch(self, t, cell, facing):
        wall = (cell[0] - facing[0], cell[1] - facing[1], cell[2] - facing[2])
        self._check_reach(cell, "place")
        face = tuple((centre(cell)[i] + centre(wall)[i]) / 2 for i in range(3))
        yaw, pitch = look_angles(self._eye(), face)
        self._key(t + 0.15, yaw=yaw, pitch=pitch)
        self._hold(t, "torch")
        self.ops.append({"kind": "place", "cell": cell, "block": "wall_torch", "t0": t + 0.18, "t1": t + 0.18,
                         "tool": "torch", "facing": facing})
        return t + 0.35

    def _part_iron(self, s):
        cells = [c for c, b in self.site.ore.items() if b == "iron_ore"]
        self._dig(s, cells, "stone_pickaxe")

    def _part_deep(self, s):
        """A cut: forty minutes later, deep down, with an iron pickaxe."""
        site = self.site
        d = site.DEEP
        t = s["start"]
        bar = ["iron_pickaxe", "torch", "cobblestone", "coal", "raw_iron", "stone_pickaxe", None, None, None]
        self._set_bar(t, bar)
        self._key(t, pos=(0.5, 59.5, float(d)), yaw=0.0, pitch=-0.05, jump=True)
        self._hold(t, "iron_pickaxe")
        cell, facing = site.torches[1]
        t = self._wall_torch(t + 0.2, cell, facing)

        def forward(tt, c):
            if c[2] == d:
                return self._walk_to(tt, (0.5, c[1] + 0.5, float(d)), speed=WALK)
            return tt
        cells = [c for seg in site.deep[:3] for c in seg]
        self._dig(dict(s, start=t), cells, "iron_pickaxe", then=forward)

    def _part_lava(self, s):
        site = self.site
        t = s["start"] + 0.05
        t = self._break(t, site.lava_hole, "iron_pickaxe", speed=0.6)
        self._pickup(t, "cobbled_deepslate")
        # lava is there; a source takes 1.5 s to flow one block, so the hole is closed well before that
        t += 0.35
        t = self._place(t, site.lava_hole, "cobblestone", 0.45)
        self.ops[-1]["sealed"] = True
        self._key(max(t + 0.1, s["end"] - 0.02))

    def _part_diamonds(self, s):
        site = self.site
        d = site.DEEP

        def forward(tt, c):
            if c[2] == d and c[0] == 0:
                return self._walk_to(tt, (0.5, c[1] + 0.5, float(d)), speed=WALK)
            return tt
        cells = [c for seg in site.deep[3:] for c in seg]
        t = self._dig(dict(s, end=s["start"] + 0.45 * (s["end"] - s["start"])), cells, "iron_pickaxe", then=forward)
        self._dig(dict(s, start=t), site.diamonds, "iron_pickaxe")

    # ---------------------------------------------------------- mobs
    def _mob_shot(self, s):
        """A zombie (or creeper) walks up at night. At the house it stops at the wall, outside the window."""
        who = s["subject"]
        path = self.mobs.setdefault(who, [])
        if self.site_name == "house":
            w = self.site.windows[0]
            stop = (w[0] - 1.6, w[1] + 0.5)
            start = (stop[0] - 7.0, stop[1] - 3.0)
        else:
            p = self.cur["pos"]
            stop = (p[0], p[1] + 3.2)
            start = (p[0], p[1] + 9.0)
        if not path or self._dead(who, s["start"]):                # first seen, or a new one after the last died
            path.append((s["start"], *start, 0.0, False))
            self.spawns.setdefault(who, []).append(s["start"])
        here = path[-1][1:3]
        yaw, _ = look_angles((*here, 0), (*stop, 0))
        walk_end = min(s["end"], s["start"] + math.dist(here, stop) / ZOMBIE_WALK)
        path.append((s["start"] + 0.01, *path[-1][1:3], yaw, True))
        path.append((walk_end, *stop, yaw, False))

    def _dead(self, who, t):
        """Whether the last one of these died before t (and none came since)."""
        die = max((e["t"] for e in self.mob_fx.get(who, []) if e["kind"] == "die" and e["t"] <= t), default=None)
        if die is None:
            return False
        return not any(die < k <= t for k in self.spawns.get(who, []))

    def mob(self, who, t):
        """Where a mob is and how it looks at t, or None when there is none: loc, yaw, walking, phase,
        red (0..1, just hit), fall (0..1, dying), attack (0..1, its arms swing at the player)."""
        m = self._mob_at(who, t)
        if m is None:
            return None
        fx = self.mob_fx.get(who, [])
        die = max((e["t"] for e in fx if e["kind"] == "die" and e["t"] <= t), default=None)
        fresh = die is not None and not any(die < k <= t for k in self.spawns.get(who, []))
        if fresh and t >= die + GONE:
            return None
        red = max((1.0 - (t - e["t"]) / 0.35 for e in fx if e["kind"] in ("hit", "die") and 0 <= t - e["t"] < 0.35), default=0.0)
        if fresh:
            red = max(red, 0.8)
        att = max((math.sin(math.pi * (t - e["t"]) / 0.4) for e in fx if e["kind"] == "attack" and 0 <= t - e["t"] < 0.4), default=0.0)
        return dict(m, red=red, fall=smooth(clamp((t - die) / 0.45)) if fresh else 0.0, attack=att)

    def poofs(self, t):
        """The smoke where a mob died: [(position, size, 0..1 how faded)]."""
        out = []
        for who, fx in self.mob_fx.items():
            for e in fx:
                age = t - e["t"] - 0.45
                if e["kind"] != "die" or not (0 <= age < 0.7):
                    continue
                m = self._mob_at(who, e["t"])
                if m is None:
                    continue
                x, y, _ = m["loc"]
                for k in range(8):
                    a = 2 * math.pi * k / 8 + rnd(k + int(e["t"] * 10))
                    r = 0.25 + 0.5 * age
                    out.append(((x + r * math.cos(a), y + r * math.sin(a), 0.3 + 0.25 * (k % 3) + 0.9 * age),
                                0.22 + 0.08 * (k % 2), age / 0.7))
        return out

    def _mob_at(self, who, t):
        path = self.mobs.get(who)
        if not path or t < path[0][0]:
            return None
        if t >= path[-1][0]:
            k = path[-1]
            return {"loc": (k[1], k[2], 0.0), "yaw": k[3], "walking": False, "phase": 0.0}
        for a, b in zip(path, path[1:]):
            if a[0] <= t < b[0]:
                u = (t - a[0]) / max(1e-6, b[0] - a[0])
                x, y = a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u
                return {"loc": (x, y, 0.0), "yaw": b[3], "walking": b[4], "phase": 2.6 * math.dist(a[1:3], (x, y))}
        return None

    # ---------------------------------------------------------- story moments
    def _mob_ok(self, s, what):
        if self.site_name != "house":
            self.problems.append(f"{what}: the mine has no room for mobs yet")
            return False
        if s["subject"] != "zombie":
            self.problems.append(f"{what} needs a zombie (subject zombie)")
            return False
        if s["time"] in ("day", "dawn") and not s.get("lapse"):
            self.problems.append(f"{what}: zombies come out at sunset or night (they burn in daylight)")
            return False
        if self.site.inside(self.cur["pos"]):
            # zombies can't get in, so the player goes out to it: to the door, open it, step outside
            if self.placed.get((self.site.door[0], self.site.door[1], 0)) != "oak_door":
                self.problems.append(f"{what}: the player is inside the house and there is no door to go out by")
                return False
            self._step_out(s["start"])
        return True

    def _step_out(self, t):
        """From inside the house: to the door, open it, out a step past it. Returns the time outside."""
        d = self.site.door
        inner, front = (d[0] + 0.5, d[1] + 1.9, 0.0), (d[0] + 0.5, d[1] - 0.9, 0.0)
        t = self._walk_to(t, inner)
        yaw, _ = look_angles(self._eye(), (d[0] + 0.5, d[1] + 0.5, 1.0))
        self._key(t + 0.2, yaw=yaw, pitch=-0.05)
        t_open = t + 0.25
        if self.door_open(t_open) < 0.5:
            self.door_keys.append((t_open, True))
            self.sounds.append({"t": round(t_open, 3), "type": "door", "pitch": 0.6})
        t_out = t_open + 0.3 + math.dist(inner[:2], front[:2]) / WALK
        self._key(t_open + 0.3)
        self._key(t_out, pos=front)
        return t_out

    def _approach(self, s, near):
        """The zombie walks up to the player and stops `near` blocks away; the player turns to face it.
        Returns (when it gets there, the way it faces: (x, y))."""
        t = max(s["start"], self.keys[-1][0])                      # after stepping out of the house, if he had to
        p = self.cur["pos"]
        path = self.mobs.setdefault("zombie", [])
        here = None
        if path and not self._dead("zombie", t):
            m = self._mob_at("zombie", t)
            here = m["loc"][:2] if m else None
        if here is None:                               # it comes out of the dark a few blocks off, away from the house
            a = -2.4 + 0.8 * rnd(self.seed + int(t * 10))
            here = (p[0] + 4.6 * math.sin(a), p[1] + 4.6 * math.cos(a))
            path.append((t, *here, 0.0, False))
            self.spawns.setdefault("zombie", []).append(t)
        d = max(1e-6, math.dist(here, p[:2]))
        ux, uy = (p[0] - here[0]) / d, (p[1] - here[1]) / d
        stop = (p[0] - near * ux, p[1] - near * uy) if d > near else here
        yaw, _ = look_angles((*here, 0.0), (p[0], p[1], 0.0))
        arrive = t + 0.02 + math.dist(here, stop) / ZOMBIE_WALK
        path.append((t + 0.01, *here, yaw, True))
        path.append((arrive, *stop, yaw, False))
        face, pitch = look_angles(self._eye(), (stop[0], stop[1], 1.3))
        self._key(t + 0.3, yaw=face, pitch=pitch)
        self._key(max(arrive, t + 0.35))
        return arrive, (ux, uy)

    def _moment_fight(self, s):
        if not self._mob_ok(s, "fight"):
            return self._idle(dict(s, subject="steve"))
        self._hold(s["start"], "iron_sword")
        arrive, (ux, uy) = self._approach(s, near=1.7)
        path = self.mobs["zombie"]
        fx = self.mob_fx.setdefault("zombie", [])
        t = arrive + 0.05
        for k in range(3):                             # an iron sword: 6 damage a hit, a zombie has 20 health: 3 hits (with a crit) and it falls
            th = t + 0.55 * k
            self.swings.append(th)
            hit = th + 0.1
            fx.append({"t": hit, "kind": "die" if k == 2 else "hit"})
            self.sounds.append({"t": round(hit, 3), "type": "hit", "pitch": round(0.35 + 0.15 * k, 3)})
            x, y = path[-1][1], path[-1][2]
            yaw = path[-1][3]
            back = (x + 0.55 * ux, y + 0.55 * uy)          # knocked back, away from the player
            path.append((hit, x, y, yaw, False))
            path.append((hit + 0.18, *back, yaw, False))
            if k < 2:
                path.append((hit + 0.45, x, y, yaw, True))   # and it comes on again
        die = t + 0.55 * 2 + 0.1
        self.sounds.append({"t": round(die + 0.45, 3), "type": "poof", "pitch": 0.5})
        self._key(die + 0.2)
        self._key(die + GONE + 0.1, pitch=self.cur["pitch"] - 0.08)   # looking down where it fell

    def _moment_hurt(self, s):
        if not self._mob_ok(s, "hurt"):
            return self._idle(dict(s, subject="steve"))
        arrive, (ux, uy) = self._approach(s, near=1.3)
        fx = self.mob_fx.setdefault("zombie", [])
        ta = arrive + 0.1
        fx.append({"t": ta, "kind": "attack"})
        hit = ta + 0.25
        hp = self.hp_keys[-1][1]
        if hp <= 3:
            self.problems.append("hurt: one more hit would kill the player")
            return
        self.hp_keys.append((hit, hp - 3))
        self.hits.append(hit)
        self.sounds.append({"t": round(hit, 3), "type": "hurt", "pitch": 0.5})
        p = self.cur["pos"]
        away = (p[0] + 0.7 * ux, p[1] + 0.7 * uy, p[2])
        blocked = self._blocked() | set(self._solid_now)
        if any((math.floor(away[0] + ox), math.floor(away[1] + oy), math.floor(away[2] + dz)) in blocked
               for ox in (-0.3, 0.3) for oy in (-0.3, 0.3) for dz in (0.05, 1.0, 1.75)):
            away = p                                   # a wall behind: no room to be knocked back
        self._key(hit, pitch=self.cur["pitch"])
        self._key(hit + 0.2, pos=away, pitch=self.cur["pitch"] + 0.12)
        self._key(hit + 0.6, pitch=self.cur["pitch"] - 0.12)

    def _moment_eat(self, s):
        food = self.food_keys[-1][1]
        if food >= FOOD:
            self.problems.append("eat: the food bar is full, and Minecraft only lets you eat when hungry")
            return self._idle(dict(s, subject="steve"))
        t = s["start"] + 0.15
        self._hold(t, "bread")
        t0, t1 = t + 0.25, t + 0.25 + 1.6
        self.eats.append((t0, t1))
        k = t0
        while k < t1 - 0.1:
            self.sounds.append({"t": round(k, 3), "type": "eat", "pitch": round(0.3 + 0.4 * rnd(int(k * 100)), 3)})
            k += 0.23
        self.food_keys.append((t1, min(FOOD, food + 5)))   # bread: 5 food points
        self._key(t0, pitch=self.cur["pitch"] - 0.06)
        self._key(t1 + 0.1, pitch=self.cur["pitch"] + 0.06)

    def _moment_hide(self, s):
        site = self.site
        if self.site_name != "house":
            self.problems.append("hide needs the house")
            return self._idle(dict(s, subject="steve"))
        cell = (site.door[0], site.door[1], 0)
        if self.placed.get(cell) != "oak_door":
            self.problems.append('hide needs the house\'s door: start with the house built ("built": true) or build the door first')
            return self._idle(dict(s, subject="steve"))
        if site.inside(self.cur["pos"]):
            self.problems.append("hide: the player is already inside")
            return self._idle(dict(s, subject="steve"))
        front = (site.door[0] + 0.5, site.door[1] - 0.8, 0.0)
        t = self._walk_to(s["start"], front, speed=SPRINT)
        yaw, _ = look_angles(self._eye(), (site.door[0] + 0.5, site.door[1] + 0.5, 1.0))
        self._key(t + 0.15, yaw=yaw, pitch=-0.05)
        t_open = t + 0.2
        self.door_keys.append((t_open, True))
        self.sounds.append({"t": round(t_open, 3), "type": "door", "pitch": 0.6})
        inside = (site.door[0] + 0.5, site.door[1] + 1.9, 0.0)
        t_in = t_open + 0.3 + math.dist(front[:2], inside[:2]) / SPRINT
        self._key(t_open + 0.3)
        self._key(t_in, pos=inside)
        self._key(t_in + 0.35, yaw=yaw + math.pi, pitch=-0.05)        # turn round
        self.door_keys.append((t_in + 0.45, False))                     # and shut it
        self.sounds.append({"t": round(t_in + 0.45, 3), "type": "door", "pitch": 0.4})
        self._key(t_in + 0.8)

    def door_open(self, t):
        """0 shut .. 1 open: the door swings in a fifth of a second."""
        v = 0.0
        for k, opened in self.door_keys:
            if k > t:
                break
            u = clamp((t - k) / 0.2)
            v = u if opened else 1.0 - u
        return v

    def hearts(self, t):
        """Health points at t (0-20)."""
        return next((v for k, v in reversed(self.hp_keys) if k <= t), HP)

    def food(self, t):
        return next((v for k, v in reversed(self.food_keys) if k <= t), FOOD)

    def hurt_flash(self, t):
        """0..1: the red flash after the player is hit."""
        return max((1.0 - (t - k) / 0.4 for k in self.hits if 0 <= t - k < 0.4), default=0.0)

    def eating(self, t):
        """Seconds into eating, or None."""
        for t0, t1 in self.eats:
            if t0 <= t < t1:
                return t - t0
        return None

    # ---------------------------------------------------------- what the renderer asks
    def player(self, t):
        """feet position, yaw, pitch, whether walking, view bob phase."""
        ks = self.keys
        if t <= ks[0][0]:
            k = ks[0]
            return {"pos": k[1:4], "yaw": k[4], "pitch": k[5], "walking": False, "bob": 0.0}
        i = max(0, min(len(ks) - 2, _bisect(self._keys_t, t) - 1))
        a, b = ks[i], ks[i + 1]
        u = clamp((t - a[0]) / max(1e-6, b[0] - a[0]))
        pos = tuple(a[1 + j] + (b[1 + j] - a[1 + j]) * u for j in range(3))
        e = smooth(u)
        yaw = a[4] + (b[4] - a[4]) * e
        pitch = a[5] + (b[5] - a[5]) * e
        moving = math.dist(a[1:4], b[1:4]) > 0.05
        dist = sum(math.dist(ks[j][1:4], ks[j + 1][1:4]) for j in range(i)) + math.dist(a[1:4], pos)
        return {"pos": pos, "yaw": yaw, "pitch": pitch, "walking": moving, "bob": dist * 2.6}

    def blocks(self, t):
        """Which changing blocks are there at t: {cell: block}, and the crack being drawn (cell, stage 0-9)."""
        out = dict(self.site.breakable())
        crack = None
        for op in self.ops:
            if op["t0"] > t:
                break
            if op["kind"] == "place":
                out[op["cell"]] = op["block"]
            elif t >= op["t1"]:
                out.pop(op["cell"], None)
            else:
                crack = (op["cell"], min(9, int(10 * (t - op["t0"]) / (op["t1"] - op["t0"]))))
        return out, crack

    def drop_at(self, op, t):
        """Where a broken block's item is at t: it hops out, waits, then flies to the player. (position, spin) or None."""
        if op["kind"] != "break" or not (op["t1"] <= t < op["t1"] + 0.75):
            return None
        age = t - op["t1"]
        c = centre(op["cell"])
        if age < 0.55:
            hop = 0.25 * math.sin(math.pi * min(1.0, age / 0.35))
            return (c[0], c[1], c[2] - 0.25 + hop), age * 2.2
        eye = self._eye(self.player(t)["pos"])
        u = smooth((age - 0.55) / 0.2)
        return tuple(c[j] + (eye[j] - 0.6 * (j == 2) - c[j]) * u for j in range(3)), age * 2.2

    def drops(self, t):
        """Items lying on the ground or flying to the player: [(item, position, spin)]."""
        out = []
        for op in self.ops:
            d = self.drop_at(op, t)
            if d is not None:
                out.append((op["drop"], d[0], d[1]))
        return out

    def swing(self, t):
        """0..1 phase of the arm swing (placing swings once, breaking swings over and over, a sword hit), or None."""
        for k in self.swings:
            if 0 <= t - k < 0.3:
                return (t - k) / 0.3
        for op in self.ops:
            if op["kind"] == "place" and 0 <= t - op["t0"] < 0.25:
                return (t - op["t0"]) / 0.25
            if op["kind"] == "break" and op["t0"] <= t < op["t1"]:
                return ((t - op["t0"]) / 0.3) % 1.0
        return None

    def holding(self, t):
        item = "hand"
        for k, it in self.held:
            if k > t:
                break
            item = it
        return item

    def hotbar(self, t):
        """(items in the 9 slots, which slot is selected)."""
        bar = [None] * 9
        for k, b in self.hotbar_keys:
            if k > t:
                break
            bar = b
        item = self.holding(t)
        slot = bar.index(item) if item in bar else 0
        return bar, slot

    def first_person(self, t):
        return _shot_at(self.shots, t)["camera"] == "first_person"

    def underground(self, t):
        return self.player(t)["pos"][2] < -2.5

    def camera(self, t):
        """(position, look-at point, lens)."""
        s = _shot_at(self.shots, t)
        pl = self.player(t)
        px, py, pz = pl["pos"]
        if s["camera"] == "first_person":
            bob = 0.045 * abs(math.sin(pl["bob"])) if pl["walking"] else 0.0
            side = 0.03 * math.sin(pl["bob"]) if pl["walking"] else 0.0
            yaw, pitch = pl["yaw"], pl["pitch"]
            eye = (px + side * math.cos(yaw), py - side * math.sin(yaw), pz + EYE + bob)
            d = direction(yaw, pitch)
            return eye, (eye[0] + d[0], eye[1] + d[1], eye[2] + d[2]), 21.0
        return self._third(s, t, pl)

    def _focus(self, s, t, pl):
        if s["subject"] in ("zombie", "creeper"):
            m = self.mob(s["subject"], t)
            if m:
                return m["loc"]
        if self._frames_house(s):
            return (self.site.hx + 2.5, self.site.hy + 2.5, 0.0)
        return pl["pos"]

    def _frames_house(self, s):
        """A building shot, or a shot of Steve with nothing to do: the camera shows the whole house."""
        if self.site_name != "house":
            return False
        part = s.get("part")
        return part in ("foundation", "walls", "windows", "roof", "door", "torches") or (not part and s["subject"] == "steve")

    def _third(self, s, t, pl):
        length = max(0.5, s["end"] - s["start"])
        u = clamp((t - s["start"]) / length)
        fx, fy, fz = self._focus(s, t, pl)
        side = 1.0 if rnd(self.seed * 13 + int(s["start"] * 10)) > 0.5 else -1.0
        cam = s["camera"]
        build = self._frames_house(s)
        r = 10.0 if build else 6.0
        if cam == "orbit":
            a = math.radians(200) + side * (0.9 * u)
            pos, look, lens = (fx + r * math.sin(a), fy + r * math.cos(a), fz + (5.5 if build else 2.6)), (fx, fy, fz + 1.4), 26
        elif cam == "wide":
            pos, look, lens = (fx + 11 * side, fy - 12 + 2 * u, fz + 9 - u), (fx, fy, fz + 1.0), 26
        elif cam == "over_shoulder":
            yaw = pl["yaw"]
            back = direction(yaw, 0.0)
            pos = (pl["pos"][0] - 2.4 * back[0] + 0.7 * back[1], pl["pos"][1] - 2.4 * back[1] - 0.7 * back[0], pl["pos"][2] + 2.3)
            look, lens = (pl["pos"][0] + 4 * back[0], pl["pos"][1] + 4 * back[1], pl["pos"][2] + 1.2 + 3 * math.sin(pl["pitch"])), 26
        elif cam == "top":
            pos, look, lens = (fx + 0.5, fy - 0.5 - 2 * u, fz + 17 - 3 * u), (fx, fy, fz), 26
        elif cam == "low":
            pos, look, lens = (fx + (2.6 + 0.6 * u) * side, fy - 4.2 - 0.4 * u, fz + 0.35 + 0.2 * u), (fx, fy, fz + 1.8), 24
        elif cam == "close":
            pos, look, lens = (fx + 1.1 * side, fy - 2.4 + 0.3 * u, fz + 1.7), (fx, fy, fz + 1.5), 34
        elif cam == "push_in":
            dd = 11.0 - 6.0 * smooth(u) if build else 7.0 - 3.0 * smooth(u)
            pos, look, lens = (fx + 0.3 * dd * side, fy - dd, fz + 1.6 + 0.25 * dd), (fx, fy, fz + 1.4), 28
        elif cam == "pull_out":
            dd = 4.0 + 7.0 * smooth(u)
            pos, look, lens = (fx + 0.3 * dd * side, fy - dd, fz + 1.6 + 0.3 * dd), (fx, fy, fz + 1.3), 28
        else:  # track
            pos, look, lens = (fx + 5.0 * side, fy + 1.5 * u - 1.0, fz + 1.8), (fx, fy + 0.8, fz + 1.2), 28
        return self._clear(t, s, pos, look, lens)

    def _clear(self, t, s, pos, look, lens):
        """Keep a low camera out of characters it is not filming, and out of the house's walls."""
        x, y, z = pos
        if z < 2.6:
            others = []
            if s["subject"] != "steve":
                others.append(self.player(t)["pos"])
            for who in ("zombie", "creeper"):
                m = self.mob(who, t)
                if m and who != s["subject"]:
                    others.append(m["loc"])
            for o in others:
                dx, dy = x - o[0], y - o[1]
                d = math.hypot(dx, dy)
                if d < CLEAR:
                    if d < 1e-6:
                        dx, dy, d = 1.0, 0.0, 1.0
                    k = (CLEAR - d) / d
                    x, y = x + dx * k, y + dy * k
        return (x, y, z), look, lens

    # ---------------------------------------------------------- the thumbnail and cover
    HERO_VARIANTS = 4

    def hero_before(self, kind, after):
        """The same camera as the hero picture `after`, just before the first block goes down: the "before"
        half of a split thumbnail (before | after). Both halves are real moments of the video.
        None when the story has no clean before (underground, the camera would sit inside the rock)."""
        if self.site_name != "house" or self.built:
            return None
        first = min((o["t0"] for o in self.ops if o["kind"] == "place"), default=None)
        if first is None:
            return None
        t = max(0.3, first - 0.3)
        if self.underground(t) or self._hero_blocked(after["pos"], t):
            return None
        return dict(after, t=t, player=False, lights=[], fill=None, face=False,
                    subject=[tuple(after["look"])])

    def hero(self, kind, k=0):
        """The picture for the thumbnail (wide) or cover (tall), camera angle k of HERO_VARIANTS.

        A dict: t, pos, look, lens, view ("first": the player's eyes, "third": a camera outside him),
        subject (points that must be in the picture and not hidden), face (a face looks at the camera),
        player (show the player's body),
        lights (extra lights for this picture: position, colour, watts). The words go on the left of the
        thumbnail and at the top of the cover, so the subject is framed on the right third or a little
        below the middle. hero.py tries every angle and keeps the best one.
        """
        t = float(self.tl["hero"]["t"])
        mobs = [(who, m) for who in ("zombie", "creeper") if (m := self.mob(who, t)) is not None]
        if self.site_name == "house" and not self.underground(t):
            s = self.site
            if mobs:
                who, m = mobs[0]
                mx, my, _ = m["loc"]
                head = (mx, my, 1.7)
                w = min(s.windows, key=lambda c: math.dist((c[0] + 0.5, c[1] + 0.5), (mx, my)))
                win = (w[0] + 0.5, w[1] + 0.5, 1.5)
                focus = tuple(0.75 * a + 0.25 * b for a, b in zip(head, win))
                fx, fy = math.sin(m["yaw"]), math.cos(m["yaw"])           # the way it faces (yaw 0 = +y, towards +x)
                front = (mx + 1.9 * fx + 1.2 * fy, my + 1.9 * fy - 1.2 * fx, 1.4)
                out = Vector3(win[0] - head[0], win[1] - head[1], 0.0)
                # back in the room, on the line from its head through the window: it is seen through the glass
                inside = (min(s.hx + 3.9, max(s.hx + 1.1, win[0] + 2.8 * out[0])),
                          min(s.hy + 3.9, max(s.hy + 1.1, win[1] + 2.8 * out[1])), 1.6)
                # (camera, lens, aim, subject, shows its face, the player may be in the picture)
                angles = [(front, 22, head, [head], True, True),                 # close, in front of it: its face
                          (inside, 35, head, [head, win], True, False),          # from inside, through the glass: it looks in at you
                          ((mx - 2.7, my + 1.5, 2.0), 30, focus, [head, win], False, True),  # over its shoulder, against the glow
                          ((mx - 3.3, my - 3.1, 0.7), 22, focus, [head, win], False, True)]  # low and wide: the zombie looks big
                # the torches inside light the room; in a thumbnail the window should glow with it
                # and its light spills out of the window onto whatever stands outside
                lights = [((s.hx + 2.5, s.hy + 2.5, 1.9), (1.0, 0.62, 0.3), 120.0),
                          ((win[0] - 1.0 * out[0], win[1] - 1.0 * out[1], 2.1), (1.0, 0.72, 0.45), 260.0)]
            else:
                focus = (s.hx + 2.5, s.hy + 2.5, 1.6)
                fx, fy = focus[0], focus[1]
                angles = [((fx - 7.5, fy - 8.5, 4.2), 26, focus, [focus], False, True), ((fx + 7.0, fy - 7.0, 2.2), 26, focus, [focus], False, True),
                          ((fx - 6.0, fy + 1.5, 1.0), 22, focus, [focus], False, True), ((fx + 1.5, fy - 9.0, 1.4), 30, focus, [focus], False, True)]
                lights = []
            # this angle, or if a block is in the way the next one that is clear
            order = [angles[(k + i) % len(angles)] for i in range(len(angles))]
            pos, lens, aim, subject, face, player = next((a for a in order if not self._hero_blocked(a[0], t)), order[0])
            player = player and math.dist(pos, self.player(t)["pos"]) > 1.2   # never film from inside the player's body
            return {"t": t, "pos": pos, "look": self._frame(pos, aim, lens, kind), "lens": lens,
                    "view": "third", "subject": subject, "face": face, "player": player, "lights": lights}
        if self.site_name == "mine" and self.underground(t):
            return self._mine_hero(kind, k, t)
        # everywhere else: the player's own eyes, which are always clear of blocks
        pos, look, lens = self.camera(t)
        d = [b - a for a, b in zip(pos, look)]
        n = math.sqrt(sum(v * v for v in d)) or 1.0
        d = [v / n for v in d]
        focus = tuple(p + 2.2 * v for p, v in zip(pos, d))
        if k % 3 == 1:
            lens = lens * 0.8                                        # wider: more of the tunnel and the glow
        elif k % 3 == 2:
            back = tuple(p - 0.45 * v for p, v in zip(pos, d))       # half a step back, if there is room
            if not self._hero_blocked(back, t):
                pos = back
            lens = lens * 1.15
        return {"t": t, "pos": pos, "look": self._frame(pos, focus, lens, kind), "lens": lens,
                "view": "first" if self.first_person(t) else "third", "subject": [focus], "player": not self.first_person(t),
                "lights": []}

    def _mine_hero(self, kind, k, t):
        """Deep in the mine: the diamonds at the end of the tunnel, and the player who dug down to them.

        The tunnel is one block wide, so the cameras stay in it: over the player's shoulder, low on the floor,
        further back down the tunnel, and the player's own eyes. A lamp light stays inside the tunnel too
        (a light inside the rock would light nothing), like turning the game's brightness up.
        """
        s = self.site
        px, py, pz = self.player(t)["pos"]
        gems = [(c[0] + 0.5, c[1] - 0.05 if c[0] == 0 else c[1] + 0.5, c[2] + 0.5) for c in s.diamonds]
        gems = [(g[0] + (0.45 if g[0] < 0.5 else 0.0), g[1], g[2]) for g in gems]  # the side one shows its face to the tunnel
        aim = tuple(sum(v) / len(gems) for v in zip(*gems))
        x = 0.5
        eye = self.camera(t)
        # the player fills the tunnel, so a camera behind them hides the diamonds: the player's own eyes come first
        high = (eye[0][0], eye[0][1] - 0.25, min(pz + 1.9, eye[0][2] + 0.15))
        angles = [(eye[0], eye[2] * 0.8, aim, gems, False, False),                # the player's eyes: pickaxe, hand and diamonds
                  (high, eye[2] * 0.7, aim, gems, False, False),                  # a little higher and wider: more of the ore
                  ((x + 0.42, py - 1.2, pz + 1.9), 16, aim, gems, False, True),   # over the shoulder, from the tunnel roof
                  ((x + 0.1, py - 3.2, pz + 1.6), 24, aim, gems, False, True)]    # further back: the long dig down
        order = [angles[(k + i) % len(angles)] for i in range(len(angles))]
        pos, lens, aim, subject, face, player = next((a for a in order if not self._hero_blocked(a[0], t)), order[-1])
        player = player and math.dist(pos, (px, py, pz + EYE)) > 1.0
        lamp = (x, (py + aim[1]) / 2, pz + 1.8)
        return {"t": t, "pos": pos, "look": self._frame(pos, aim, lens, kind), "lens": lens,
                "view": "third" if player else "first", "subject": subject, "face": False, "player": player,
                "lights": [(lamp, (0.85, 0.95, 1.0), 45.0)], "fill": (x, pos[1] - 0.3, pz + 1.9),
                "mark": tuple(sum(v) / 2 for v in zip(*gems[:2])),            # a thumbnail ring goes round the diamonds
                "fill_w": 60.0, "max_ev": 0.6}                                  # pale rock walls close by: a little light goes far

    def _hero_blocked(self, pos, t):
        c = tuple(math.floor(v) for v in pos)
        there, _ = self.blocks(t)
        b = there.get(c) or self._solid_now.get(c)
        return b is not None and b != "oak_leaves"

    @staticmethod
    def _frame(pos, focus, lens, kind):
        """A look-at point that puts `focus` on the right third (wide) or a little below the middle (tall).

        The camera's sensor is 36 mm across its longer side, so half the picture is atan(18 / lens) away.
        """
        dx, dy, dz = (f - p for f, p in zip(focus, pos))
        yaw = math.atan2(dy, dx)
        flat = math.hypot(dx, dy)
        pitch = math.atan2(dz, flat)
        if kind == "wide":
            yaw += math.atan(18.0 / 3.0 / lens)                     # turn left: the focus moves right, a third of the way out
        else:
            pitch += math.atan(18.0 * 0.18 / lens)                  # tilt up: the focus sits below the middle, clear of the words
        r = math.sqrt(dx * dx + dy * dy + dz * dz)
        return (pos[0] + r * math.cos(pitch) * math.cos(yaw), pos[1] + r * math.cos(pitch) * math.sin(yaw),
                pos[2] + r * math.sin(pitch))

    def events(self):
        """Sounds the game makes: each block placed, each hit while breaking, the break, the pick-up pop, steps."""
        out = []
        out += [dict(e) for e in self.sounds]
        for op in self.ops:
            if op.get("built"):
                continue
            if op["kind"] == "place":
                out.append({"t": round(op["t0"], 3), "type": "place",
                            "pitch": round(0.3 + 0.4 * rnd(int(op["t0"] * 100)), 3)})
            else:
                k = op["t0"]
                while k < op["t1"] - 0.05:
                    out.append({"t": round(k, 3), "type": "dig", "pitch": round(0.4 + 0.3 * rnd(int(k * 100)), 3)})
                    k += 0.25
                out.append({"t": round(op["t1"], 3), "type": "break", "pitch": 0.5})
                out.append({"t": round(op["t1"] + 0.6, 3), "type": "plop", "pitch": 0.7})
        last = -1.0
        k = 0
        while k * STEP < self.duration:
            t = k * STEP
            if self.player(t)["walking"] and t - last > 0.42:
                out.append({"t": round(t, 3), "type": "step", "pitch": round(0.3 + 0.4 * rnd(int(t * 100)), 3)})
                last = t
            k += 1
        return sorted(out, key=lambda e: e["t"])


def _bisect(xs, t):
    lo, hi = 0, len(xs)
    while lo < hi:
        mid = (lo + hi) // 2
        if xs[mid] <= t:
            lo = mid + 1
        else:
            hi = mid
    return lo
