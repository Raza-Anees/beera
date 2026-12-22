"""mc_play: Minecraft as it is played (see mc_play_logic.py for what happens and the rules it keeps).

First person shows the player's hand and what it holds, the crosshair, the hotbar, the hearts and the food
bar, drawn with the game's own sprites at the game's own layout. Third person shows Steve doing it. Blocks
appear and go at once, cracks run through the 10 destroy stages, broken blocks drop their item, which flies
to the player and lands in the hotbar.
"""
import math

import bpy
from mathutils import Euler, Vector

import mc
from mc_play_logic import BLOCK_ITEMS, Story, centre
from story import rnd, smooth


class Problem(Exception):
    """The shot list asks for something the rules do not allow (the stage stops and says what)."""
    kind = "bad_input"


ITEM_TEX = {"wooden_axe": "item/wooden_axe.png", "stone_pickaxe": "item/stone_pickaxe.png", "iron_pickaxe": "item/iron_pickaxe.png",
            "torch": "block/torch.png", "oak_door": "item/oak_door.png", "stick": "item/stick.png", "coal": "item/coal.png",
            "raw_iron": "item/raw_iron.png", "diamond": "item/diamond.png", "iron_sword": "item/iron_sword.png",
            "bread": "item/bread.png"}
HUD = "gui/sprites/hud/"


def _register_blocks():
    lava = mc.image("block/lava_still.png")
    frames = max(1, lava.size[1] // max(1, lava.size[0]))
    mc.BLOCKS.setdefault("lava", mc._b("block/lava_still.png", emit=2.2, strip=frames))
    mc.BLOCKS.setdefault("deepslate_diamond_ore", mc._b("block/deepslate_diamond_ore.png"))
    mc.BLOCKS.setdefault("cobbled_deepslate", mc._b("block/cobbled_deepslate.png"))
    return frames


def no_shadow(ob):
    for attr in ("visible_shadow", "visible_volume_scatter"):
        try:
            setattr(ob, attr, False)
        except Exception:
            pass


def hud_material(rel, shade=1.0, tint=None):
    """Unlit, pixel-sharp, see-through where the sprite is: how the game draws its HUD."""
    key = ("hud", rel, shade, tint)
    if key in mc._materials:
        return mc._materials[key]
    mat = bpy.data.materials.new("HUD_" + rel.split("/")[-1])
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = mc.image(rel)
    tex.interpolation = "Closest"
    emit = nt.nodes.new("ShaderNodeEmission")
    clear = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    color = tex.outputs["Color"]
    if tint is not None or shade != 1.0:
        mul = nt.nodes.new("ShaderNodeMix")
        mul.data_type = "RGBA"
        mul.blend_type = "MULTIPLY"
        mc._socket(mul.inputs, "Factor_Float").default_value = 1.0
        t = tint or (1.0, 1.0, 1.0)
        mc._socket(mul.inputs, "B_Color").default_value = (t[0] * shade, t[1] * shade, t[2] * shade, 1.0)
        nt.links.new(color, mc._socket(mul.inputs, "A_Color"))
        color = mc._socket(mul.outputs, "Result_Color")
    nt.links.new(color, emit.inputs["Color"])
    emit.inputs["Strength"].default_value = 1.0
    nt.links.new(tex.outputs["Alpha"], mix.inputs[0])
    nt.links.new(clear.outputs[0], mix.inputs[1])
    nt.links.new(emit.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])
    try:
        mat.surface_render_method = "BLENDED"
    except Exception:
        pass
    mc._materials[key] = mat
    return mat


def quad(name, coll, w, h, mat, parent=None, uv=(0, 0, 1, 1)):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(-w / 2, -h / 2, 0), (w / 2, -h / 2, 0), (w / 2, h / 2, 0), (-w / 2, h / 2, 0)], [], [(0, 1, 2, 3)])
    u0, v0, u1, v1 = uv
    mesh.uv_layers.new(name="UV").data.foreach_set("uv", [u0, v0, u1, v0, u1, v1, u0, v1])
    mesh.materials.append(mat)
    ob = bpy.data.objects.new(name, mesh)
    coll.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    no_shadow(ob)
    return ob


def iso_icon(name, coll, block, size, parent):
    """A block as the hotbar draws it: three faces of a cube, top bright, sides darker."""
    d = mc.BLOCKS[block]
    k = size / 2
    r3 = math.sqrt(3) / 2
    faces = [  # (corners, texture, shade)
        (((0, k), (r3 * k, k / 2), (0, 0), (-r3 * k, k / 2)), d["top"], 1.0, d.get("tint_top", d.get("tint"))),
        (((-r3 * k, k / 2), (0, 0), (0, -k), (-r3 * k, -k / 2)), d["side"], 0.8, d.get("tint")),
        (((0, 0), (r3 * k, k / 2), (r3 * k, -k / 2), (0, -k)), d["side"], 0.6, d.get("tint")),
    ]
    root = bpy.data.objects.new(name, None)
    coll.objects.link(root)
    root.parent = parent
    for i, (pts, rel, shade, tint) in enumerate(faces):
        mesh = bpy.data.meshes.new(f"{name}_{i}")
        mesh.from_pydata([(x, y, 0) for x, y in pts], [], [(0, 1, 2, 3)])
        uv = [0, 1, 1, 1, 1, 0, 0, 0] if i == 0 else [0, 1, 1, 1, 1, 0, 0, 0]
        if i == 1:
            uv = [0, 1, 1, 1, 1, 0, 0, 0]
        mesh.uv_layers.new(name="UV").data.foreach_set("uv", uv)
        mesh.materials.append(hud_material(rel, shade, tint))
        ob = bpy.data.objects.new(f"{name}_{i}", mesh)
        coll.objects.link(ob)
        ob.parent = root
        no_shadow(ob)
    return root


def is_tool(item):
    """Pickaxes, axes, shovels and swords: a hand holding one looks right in a thumbnail; a hand holding a block hides things."""
    return bool(item) and any(w in item for w in ("pickaxe", "_axe", "shovel", "sword"))


def show(ob, visible):
    ob.hide_render = not visible
    ob.hide_viewport = not visible
    for c in ob.children:
        show(c, visible)


def door(name, coll, cell):
    """An oak door, three pixels thick, on the inside edge of its cell (it was placed from inside).
    Returns (the door, its hinge): turning the hinge a quarter round about z opens it into the room."""
    top = bpy.data.objects.new(name, None)
    coll.objects.link(top)
    top.location = (cell[0], cell[1], cell[2])
    hinge = bpy.data.objects.new(name + "_hinge", None)
    coll.objects.link(hinge)
    hinge.parent = top
    hinge.location = (0.0, 1.0, 0.0)
    root = bpy.data.objects.new(name + "_panel", None)
    coll.objects.link(root)
    root.parent = hinge
    root.location = (0.0, -1.0, 0.0)
    t = 3 / 16
    for k, rel in ((0, "block/oak_door_bottom.png"), (1, "block/oak_door_top.png")):
        mat = mc.material(rel, alpha=True)
        verts, faces, uvs = [], [], []
        y0, y1 = 1 - t, 1.0
        for (a, b) in (((0, y0), (1, y0)), ((1, y1), (0, y1))):
            base = len(verts)
            verts += [(a[0], a[1], k), (b[0], b[1], k), (b[0], b[1], k + 1), (a[0], a[1], k + 1)]
            faces.append((base, base + 1, base + 2, base + 3))
            uvs += [0, 0, 1, 0, 1, 1, 0, 1] if a[0] == 0 else [1, 0, 0, 0, 0, 1, 1, 1]
        for x in (0.0, 1.0):
            base = len(verts)
            verts += [(x, y0, k), (x, y1, k), (x, y1, k + 1), (x, y0, k + 1)]
            faces.append((base, base + 1, base + 2, base + 3))
            uvs += [0, 0, t, 0, t, 1, 0, 1]
        mesh = bpy.data.meshes.new(f"{name}_{k}")
        mesh.from_pydata(verts, [], faces)
        mesh.uv_layers.new(name="UV").data.foreach_set("uv", uvs)
        mesh.materials.append(mat)
        ob = bpy.data.objects.new(f"{name}_{k}", mesh)
        coll.objects.link(ob)
        ob.parent = root
    return top, hinge


def sprite(name, coll, rel, size):
    """An item as a flat picture (dropped items and tools in the hand)."""
    mat = mc.material(rel, alpha=True)
    ob = quad(name, coll, size, size, mat)
    return ob


class Scene:
    def __init__(self, ctx):
        tl = ctx.timeline
        self.story = st = Story(tl)
        if st.problems:
            raise Problem("; ".join(st.problems[:4]))
        self.ctx = ctx
        self.cam = ctx.cam
        # set by hero.py for the thumbnail: "first" or "third"; then no crosshair or HUD, and no hand unless it holds a tool
        self.hero_view = None
        self.hero_player = True
        coll = ctx.coll
        self.seed = st.seed
        self.lava_frames = _register_blocks()
        site = st.site

        # the world that never changes, as one mesh
        vox = mc.Voxels()
        for c, b in site.solid().items():
            vox.set(*c, b)
        trees = 0
        if st.site_name == "house":
            for k in range(14):
                x = int(-26 + 52 * rnd(self.seed * 5 + k))
                y = int(-20 + 52 * rnd(self.seed * 9 + k))
                if -8 < x < 10 and -6 < y < 16:
                    continue
                mc.tree(vox, x, y, 0, 4 + int(3 * rnd(k + 3)), seed=self.seed * 100 + k)
                trees += 1
        self.world = vox.build("World", coll)

        plants = 0
        if st.site_name == "house":
            flowers = [("block/short_grass.png", mc.GRASS_TINT)] * 5 + [("block/poppy.png", None), ("block/dandelion.png", None),
                                                                          ("block/oxeye_daisy.png", None), ("block/cornflower.png", None)]
            for k in range(160):
                x = int(-24 + 48 * rnd(self.seed * 13 + k))
                y = int(-18 + 44 * rnd(self.seed * 17 + k))
                if -5 <= x <= 7 and -4 <= y <= 13:
                    continue
                rel, tint = flowers[int(rnd(k * 7 + 1) * len(flowers)) % len(flowers)]
                mc.plant(f"P{k}", rel, coll, (x, y, 0), tint=tint)
                plants += 1

        # every block that comes or goes: one object for each (cell, block), shown when it is there
        self.objs = {}
        self.door_hinge = None
        self.lights = []
        wanted = dict.fromkeys(site.breakable().items())
        for op in st.ops:
            if op["kind"] == "place":
                wanted[(op["cell"], op["block"])] = op
        for (cell, block), op in wanted.items():
            name = f"B_{block}_{cell[0]}_{cell[1]}_{cell[2]}"
            if block == "torch":
                ob, light = mc.torch(name, coll, cell)
                light.data.energy = 110.0
                self.objs[(cell, block)] = (ob, light)
            elif block == "wall_torch":
                f = op["facing"]
                ob, light = mc.torch(name, coll, cell)
                # leaning out from the wall, its foot on the wall: the game's wall torch
                ob.location = (cell[0] + 0.5 - 0.42 * f[0], cell[1] + 0.5 - 0.42 * f[1], cell[2] + 0.2)
                ob.rotation_euler = Euler((0.39 * f[1], -0.39 * f[0], 0.0))
                light.location = (cell[0] + 0.5 - 0.15 * f[0], cell[1] + 0.5 - 0.15 * f[1], cell[2] + 0.85)
                light.data.energy = 110.0
                self.objs[(cell, block)] = (ob, light)
            elif block == "oak_door":
                ob, self.door_hinge = door(name, coll, cell)
                self.objs[(cell, block)] = (ob, None)
            else:
                self.objs[(cell, block)] = (mc.single_block(name, block, coll, cell), None)

        # lava glows and lights what is around it
        self.lava_mat = None
        if st.site_name == "mine":
            self.lava_mat = mc.block_materials("lava")[0]
            for k, c in enumerate(site.lava[:3]):
                data = bpy.data.lights.new(f"Lava{k}", "POINT")
                data.color = (1.0, 0.45, 0.12)
                data.energy = 320.0
                data.shadow_soft_size = 0.8
                mc.soften_shadow(data, 0.03)
                lob = bpy.data.objects.new(f"Lava{k}", data)
                coll.objects.link(lob)
                lob.location = Vector(centre(c)) + Vector((0, 0, 0.6))

        # the crack on the block being broken: one cube, its picture swapped through the 10 stages
        self.crack_mats = [mc.material(f"block/destroy_stage_{k}.png", alpha=True) for k in range(10)]
        mesh = bpy.data.meshes.new("Crack")
        mesh.from_pydata([(x, y, z) for x in (-0.502, 0.502) for y in (-0.502, 0.502) for z in (-0.502, 0.502)], [],
                         [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
        mesh.uv_layers.new(name="UV").data.foreach_set("uv", [0, 0, 1, 0, 1, 1, 0, 1] * 6)
        mesh.materials.append(self.crack_mats[0])
        self.crack = bpy.data.objects.new("Crack", mesh)
        coll.objects.link(self.crack)
        no_shadow(self.crack)

        # dropped items, one per break
        self.drop_objs = {}
        for i, op in enumerate(o for o in st.ops if o["kind"] == "break"):
            item = op["drop"]
            if item in BLOCK_ITEMS or item in mc.BLOCKS:
                ob = mc.single_block(f"Drop{i}", item, coll, (0, 0, 0))
                ob.scale = (0.25, 0.25, 0.25)
            else:
                ob = sprite(f"Drop{i}", coll, ITEM_TEX[item], 0.4)
            no_shadow(ob)
            show(ob, False)
            self.drop_objs[id(op)] = (ob, item in BLOCK_ITEMS or item in mc.BLOCKS)
        self._breaks = [o for o in st.ops if o["kind"] == "break"]

        # Steve (third person) and the mobs
        self.steve = mc.humanoid("Steve", coll, "entity/player/wide/steve.png")
        self.mobs = {}
        if "zombie" in st.mobs:
            self.mobs["zombie"] = mc.humanoid("Zombie", coll, "entity/zombie/zombie.png", old_layout=True)
            # hit: the game tints a mob red for a moment
            z = self.mobs["zombie"]
            self.zombie_mat = next(iter(z.parts.values())).data.materials[0]
            self.zombie_red = mc.material("entity/zombie/zombie.png", tint=(1.0, 0.45, 0.45), emit=0.3, key=("mob_red", "zombie"))
        self.poof_obs = []
        if any(e["kind"] == "die" for fx in st.mob_fx.values() for e in fx):
            for k in range(8):                                   # the smoke a mob leaves when it dies
                ob = sprite(f"Poof{k}", coll, "particle/generic_7.png", 1.0)
                no_shadow(ob)
                show(ob, False)
                self.poof_obs.append(ob)
        if "creeper" in st.mobs:
            self.mobs["creeper"] = mc.creeper("Creeper", coll)

        self._build_first_person(ctx)
        self.sky = mc.Sky(ctx.scene, coll, tilt=0.38, azimuth=0.3, moon_power=1.4)
        self.clouds = mc.clouds(coll, count=14, area=80.0, z=46.0, seed=self.seed + 3) if st.site_name == "house" else []
        self.counts = {"site": st.site_name, "trees": trees, "plants": plants, "blocks_placed": sum(1 for o in st.ops if o["kind"] == "place"),
                       "blocks_broken": len(self._breaks), "changing_objects": len(self.objs)}

    # ------------------------------------------------------------ the player's view
    def _build_first_person(self, ctx):
        coll = ctx.coll
        cam = self.cam
        sc = ctx.scene
        w, h = sc.render.resolution_x, sc.render.resolution_y
        self.aspect = w / h
        self.d = 0.2                                     # HUD distance in front of the eye

        # the right arm, from the shoulder off the bottom right towards the middle of the view
        self.hand = bpy.data.objects.new("Hand", None)
        coll.objects.link(self.hand)
        self.hand.parent = cam
        mat = mc.material("entity/player/wide/steve.png", key=("mob", "entity/player/wide/steve.png"))
        self.arm = mc.box_part("FP_arm", coll, (4, 12, 4), (40, 16), (64, 64), mat, (-2, -2, -12), parent=self.hand)
        no_shadow(self.arm)
        self.hand.scale = (0.5, 0.5, 0.5)
        # the shoulder is just off the bottom right of the frame; the arm reaches up and in, towards the middle
        self.arm_home = Vector((0.25, -0.34, -0.40))
        self.arm_dir = Vector((-0.25, 0.45, -0.86)).normalized()
        self.held = {}
        for item in {it for _, it in self.story.held} - {"hand"}:
            if item in BLOCK_ITEMS or item in mc.BLOCKS:
                ob = mc.single_block("Held_" + item, item, coll, (0, 0, 0))
                ob.scale = (0.32, 0.32, 0.32)
                ob.location = (0.0, 0.0, 0.0)
            else:
                ob = sprite("Held_" + item, coll, ITEM_TEX[item], 0.5)
            ob.parent = self.hand
            no_shadow(ob)
            self.held[item] = ob

        # the HUD: hotbar, selection, XP bar, hearts, food, crosshair (GUI pixels, the game's own layout)
        self.hud = bpy.data.objects.new("HUD", None)
        coll.objects.link(self.hud)
        self.hud.parent = cam
        self.hud_items = {}
        self._hud_parts = []

    def _layout_hud(self, lens):
        """Place the HUD for this lens (the view is the same lens in every first-person shot)."""
        if getattr(self, "_hud_lens", None) == lens:
            return
        for ob in list(self._hud_parts):
            bpy.data.objects.remove(ob, do_unlink=True)
        self._hud_parts = []
        self.hud_items = {}
        coll = self.ctx.coll
        d = self.d
        half = d * (36.0 / 2) / lens                  # half of the frame's longer side at distance d
        if self.aspect < 1:
            hh, hw = half, half * self.aspect
            bar_frac, bottom = 0.62, 0.815            # under the captions, above the platform's own buttons
        else:
            hw, hh = half, half / self.aspect
            bar_frac, bottom = 0.30, 0.975
        g = (2 * hw * bar_frac) / 182.0               # one GUI pixel
        y0 = (0.5 - bottom) * 2 * hh                  # bottom of the hotbar

        def put(name, rel, wpx, hpx, cx, cy, depth=0.0):
            ob = quad(name, coll, wpx * g, hpx * g, hud_material(rel), parent=self.hud)
            ob.location = (cx * g, y0 + cy * g, -d + depth)
            self._hud_parts.append(ob)
            return ob
        put("HUD_hotbar", HUD + "hotbar.png", 182, 22, 0, 11)
        self.sel = put("HUD_sel", HUD + "hotbar_selection.png", 24, 23, -80, 11, 0.0004)
        put("HUD_xp", HUD + "experience_bar_background.png", 182, 5, 0, 26.5)
        self.heart_obs, self.food_obs = [], []
        for i in range(10):
            put(f"HUD_hc{i}", HUD + "heart/container.png", 9, 9, -91 + 8 * i + 4.5, 34.5)
            self.heart_obs.append((put(f"HUD_h{i}", HUD + "heart/full.png", 9, 9, -91 + 8 * i + 4.5, 34.5, 0.0004),
                                   put(f"HUD_hh{i}", HUD + "heart/half.png", 9, 9, -91 + 8 * i + 4.5, 34.5, 0.0004)))
            put(f"HUD_fc{i}", HUD + "food_empty.png", 9, 9, 91 - 8 * i - 4.5, 34.5)
            self.food_obs.append((put(f"HUD_f{i}", HUD + "food_full.png", 9, 9, 91 - 8 * i - 4.5, 34.5, 0.0004),
                                  put(f"HUD_fh{i}", HUD + "food_half.png", 9, 9, 91 - 8 * i - 4.5, 34.5, 0.0004)))
        # hurt: the whole view flashes red
        self.flash_mat = mc.flat_material("HUD_flash", (0.85, 0.05, 0.05), emit=0.6, alpha=0.0)
        self.flash = quad("HUD_flash", coll, 2.2 * hw, 2.2 * hh, self.flash_mat, parent=self.hud)
        self.flash.location = (0.0, 0.0, -d - 0.002)               # behind the HUD, in front of the world
        self._hud_parts.append(self.flash)
        ch = quad("HUD_cross", coll, 15 * g, 15 * g, hud_material(HUD + "crosshair.png"), parent=self.hud)
        ch.location = (0, 0, -d)
        self._hud_parts.append(ch)
        self._g, self._y0 = g, y0
        items = {it for _, bar in self.story.hotbar_keys for it in bar if it}
        for slot in range(9):
            for item in items:
                name = f"HUD_i{slot}_{item}"
                if item in mc.BLOCKS:
                    ob = iso_icon(name, coll, item, 13 * g, self.hud)
                    for c in ob.children:
                        self._hud_parts.append(c)
                else:
                    ob = quad(name, coll, 16 * g, 16 * g, hud_material(ITEM_TEX[item]), parent=self.hud)
                ob.location = ((-80 + 20 * slot) * g, y0 + 11 * g, -d + 0.0008)
                self._hud_parts.append(ob)
                self.hud_items[(slot, item)] = ob
        self._hud_lens = lens

    def _pose_hand(self, t, first):
        show(self.hand, first)
        if not first:
            return
        st = self.story
        pl = st.player(t)
        sw = st.swing(t)
        bob = pl["bob"] if pl["walking"] else 0.0
        p = Vector(self.arm_home) + Vector((0.012 * math.sin(bob), -0.018 * abs(math.sin(bob)), 0.0))
        v = Vector(self.arm_dir)
        if sw is not None:                                   # the swing: down and in, then back
            k = math.sin(math.pi * sw)
            v = (v + Vector((-0.18 * k, -0.30 * k, 0.0))).normalized()
            p += Vector((-0.04 * k, 0.02 * k, -0.05 * k))
        eat = st.eating(t)
        if eat is not None:                                  # eating: the food comes up to the middle and bobs
            k = smooth(min(1.0, eat / 0.25))
            p += Vector((-0.13 * k, 0.09 * k + 0.012 * k * math.sin(eat * 22.0), 0.02 * k))
            v = (v + Vector((-0.12 * k, -0.10 * k, 0.0))).normalized()
        self.hand.location = p
        self.hand.rotation_euler = v.to_track_quat("-Z", "Y").to_euler()
        item = st.holding(t)
        for name, ob in self.held.items():
            on = name == item
            show(ob, on)
            if on:
                if name in BLOCK_ITEMS or name in mc.BLOCKS:
                    ob.location = (0.0, 0.16, -0.80)
                    ob.rotation_euler = Euler((0.35, 0.0, 0.75))
                else:
                    ob.location = (0.04, 0.22, -0.74)
                    ob.rotation_euler = Euler((0.0, 0.0, 0.35))
        show(self.arm, True)

    def _pose_hud(self, t, first, lens):
        if first:
            self._layout_hud(lens)
        show(self.hud, first)
        if not first:
            return
        st = self.story
        for icons, v in ((self.heart_obs, st.hearts(t)), (self.food_obs, st.food(t))):
            for i, (full, half) in enumerate(icons):
                show(full, 2 * i + 2 <= v)
                show(half, 2 * i + 1 == v)
        a = st.hurt_flash(t)
        mc.set_alpha(self.flash_mat, 0.45 * a)
        show(self.flash, a > 0.01)
        bar, slot = self.story.hotbar(t)
        g, y0 = self._g, self._y0
        self.sel.location = ((-80 + 20 * slot) * g, y0 + 11 * g, -self.d + 0.0004)
        for (s, item), ob in self.hud_items.items():
            show(ob, bar[s] == item)

    # ------------------------------------------------------------ every frame
    def apply(self, t):
        st = self.story
        pl = st.player(t)
        first = st.first_person(t) if self.hero_view is None else self.hero_view == "first"
        under = st.underground(t)

        angle = st.sun_angle(t)
        self.sky.ambient = 0.42 if under else 1.0         # underground: the game's default brightness, not pitch black
        day = max(0.0, min(1.0, (self.sky.direction(angle).z + 0.1) / 0.3))
        self.sky.set(angle, center=(pl["pos"][0], pl["pos"][1], 0.0), gloom=st.gloom(t) * day,
                     floor=-0.2 if st.in_lapse(t) else None)
        if under:                                       # no sun or moon reaches this far down
            self.sky.sun_lamp.hide_render = True
            self.sky.moon_lamp.hide_render = True
        for ob, home, drift in self.clouds:
            ob.location = (home.x + drift * t * 0.05, home.y, home.z)
        if self.lava_mat is not None:
            mc.set_strip_frame(self.lava_mat, int(t * 8), self.lava_frames)

        there, crack = st.blocks(t)
        for (cell, block), (ob, light) in self.objs.items():
            on = there.get(cell) == block
            show(ob, on)
            if light is not None:
                light.hide_render = not on
        if crack is not None:
            cell, stage = crack
            show(self.crack, True)
            self.crack.location = centre(cell)
            self.crack.data.materials[0] = self.crack_mats[stage]
        else:
            show(self.crack, False)

        if self.door_hinge is not None:
            self.door_hinge.rotation_euler = (0.0, 0.0, 0.5 * math.pi * st.door_open(t))
        puffs = st.poofs(t)
        for k, ob in enumerate(self.poof_obs):
            on = k < len(puffs)
            show(ob, on)
            if on:
                p, size, fade = puffs[k]
                ob.location = p
                ob.scale = (size * (1 - 0.4 * fade),) * 3
                mc.look_at(ob, self.cam.location)

        for op in self._breaks:
            ob, is_block = self.drop_objs[id(op)]
            d = st.drop_at(op, t)
            show(ob, d is not None)
            if d is not None:
                p, spin = d
                ob.location = p
                ob.rotation_euler = (0.0, 0.0, spin) if is_block else (math.pi / 2, 0.0, spin)

        # Steve in third person; in first person the camera is his eyes
        body = not first and (self.hero_view is None or self.hero_player)
        show(self.steve.root, body)
        for part in self.steve.parts.values():
            part.hide_render = not body
        if body:
            self.steve.place(pl["pos"], math.pi - pl["yaw"])
            mc.walk_pose(self.steve, pl["bob"], stride=0.7 if pl["walking"] else 0.0)
            sw = st.swing(t)
            arm = -0.5 - 1.1 * math.sin(math.pi * sw) if sw is not None else (0.0 if pl["walking"] else -0.15)
            if st.eating(t) is not None:
                arm = -1.35 + 0.08 * math.sin(st.eating(t) * 22.0)
            self.steve.pose(arm_r=arm, head=(-pl["pitch"] * 0.8, 0.0))
        for who, mob in self.mobs.items():
            m = st.mob(who, t)
            mob.show(m is not None)
            if m is None:
                continue
            fall = m.get("fall", 0.0)
            yaw = math.pi - m["yaw"]
            fwd = (math.sin(m["yaw"]), math.cos(m["yaw"]))
            lunge = 0.25 * m.get("attack", 0.0)
            mob.place((m["loc"][0] + lunge * fwd[0], m["loc"][1] + lunge * fwd[1], 0.0), yaw, roll=0.5 * math.pi * fall)
            if who == "zombie":
                mc.walk_pose(mob, m["phase"], stride=0.7 if m["walking"] and not fall else 0.0, zombie=True)
                mob.pose(head=(0.04 * math.sin(t * 1.3), 0.25 * math.sin(t * 0.8)))
                if m.get("attack"):
                    a = -math.pi / 2 - 0.5 * m["attack"]
                    mob.pose(arm_r=a, arm_l=a)
                red = m.get("red", 0.0) > 0.3
                for part in mob.parts.values():
                    part.data.materials[0] = self.zombie_red if red else self.zombie_mat

        pos, look, lens = st.camera(t)
        self.cam.data.lens = lens
        self.cam.data.clip_start = 0.01 if first else 0.1
        self.cam.location = pos
        mc.look_at(self.cam, look)
        if self.hero_view is None:
            self._pose_hand(t, first)
            self._pose_hud(t, first, lens)
        else:
            self._pose_hand(t, first and is_tool(st.holding(t)))
            self._pose_hud(t, False, lens)

