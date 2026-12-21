"""Minecraft building blocks for Blender.

Blocks, plants, mobs, sun, moon and sky, all textured with the game's own
files from assets/mc (copied there by python/extract_mc_assets.py). Ported from mc-shorts.

One block is one Blender unit. Z is up. Mobs face -Y.
"""
import math
import pathlib
import random

import bpy
from mathutils import Vector

import os

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent      # the Beera folder
# textures from your own Minecraft install (python/extract_mc_assets.py); git-ignored, never shared
TEX = pathlib.Path(os.environ.get("BEERA_MC_TEXTURES") or ROOT / "assets" / "mc")
PX = 1.0 / 16.0

# the game's own tint colours (#91BD59 grass, #77AB2F oak leaves, #3F76E4 water), as linear light
GRASS_TINT = (0.283, 0.509, 0.100)
LEAF_TINT = (0.184, 0.407, 0.028)
WATER_TINT = (0.050, 0.181, 0.776)

_materials = {}
_images = {}


# --------------------------------------------------------------------------
# materials
# --------------------------------------------------------------------------
def image(rel):
    if rel not in _images:
        path = TEX / rel
        if not path.exists():
            raise FileNotFoundError(f"{path} is missing; run python/extract_mc_assets.py")
        img = bpy.data.images.load(str(path))
        _images[rel] = img
    return _images[rel]


def used_textures():
    """Every game texture this scene loaded (for the licence list)."""
    return sorted(_images)


def _socket(sockets, identifier):
    return next(s for s in sockets if s.identifier == identifier)


def material(rel, tint=None, alpha=False, emit=0.0, blend=False, strip=1, key=None, sky=False):
    """Pixel-sharp material from a game texture.

    tint   multiply colour (grass, leaves and water are stored grey in the game)
    alpha  use the texture's transparency (leaves, plants, glass)
    emit   glow strength (torch flame, fire, sun)
    blend  smooth see-through (water) instead of cut-out
    strip  number of frames stacked in the file (animated water and fire)
    sky    sun and moon: bright parts glow, dark parts are see-through
    """
    key = key or (rel, tint, alpha, emit, blend, strip, sky)
    if key in _materials:
        return _materials[key]
    mat = bpy.data.materials.new(pathlib.Path(rel).stem)
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image(rel)
    tex.interpolation = "Closest"
    nt.links.new(bsdf.outputs[0], out.inputs[0])
    if strip > 1:
        coord = nt.nodes.new("ShaderNodeTexCoord")
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.name = "Strip"
        mapping.inputs["Scale"].default_value = (1.0, 1.0 / strip, 1.0)
        mapping.inputs["Location"].default_value = (0.0, (strip - 1) / strip, 0.0)
        nt.links.new(coord.outputs["UV"], mapping.inputs["Vector"])
        nt.links.new(mapping.outputs[0], tex.inputs["Vector"])
    color = tex.outputs["Color"]
    if tint is not None:
        mul = nt.nodes.new("ShaderNodeMix")
        mul.data_type = "RGBA"
        mul.blend_type = "MULTIPLY"
        _socket(mul.inputs, "Factor_Float").default_value = 1.0
        _socket(mul.inputs, "B_Color").default_value = (*tint, 1.0)
        nt.links.new(color, _socket(mul.inputs, "A_Color"))
        color = _socket(mul.outputs, "Result_Color")
    nt.links.new(color, bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 1.0
    for name in ("Specular IOR Level", "Specular"):
        if name in bsdf.inputs:
            bsdf.inputs[name].default_value = 0.0
    if emit > 0:
        nt.links.new(color, bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emit
    if sky:
        bw = nt.nodes.new("ShaderNodeRGBToBW")
        gain = nt.nodes.new("ShaderNodeMath")
        gain.operation = "MULTIPLY"
        gain.use_clamp = True
        gain.inputs[1].default_value = 2.5
        nt.links.new(tex.outputs["Color"], bw.inputs[0])
        nt.links.new(bw.outputs[0], gain.inputs[0])
        nt.links.new(gain.outputs[0], bsdf.inputs["Alpha"])
        bsdf.inputs["Base Color"].default_value = (0, 0, 0, 1)
        for link in list(bsdf.inputs["Base Color"].links):
            nt.links.remove(link)
    elif alpha:
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    if blend:
        bsdf.inputs["Alpha"].default_value = 0.62
    try:
        mat.surface_render_method = "BLENDED" if (blend or sky) else "DITHERED"
    except Exception:
        pass
    if sky or blend:
        try:
            mat.use_transparency_overlap = False
        except Exception:
            pass
    mat["bsdf"] = bsdf.name
    _materials[key] = mat
    return mat


def soften_shadow(light, size):
    """Blocks are big: shadows do not need millimetre detail, and coarser ones render much faster."""
    try:
        light.shadow_maximum_resolution = size
    except Exception:
        pass


def flat_material(name, color, emit=0.0, alpha=1.0):
    key = ("flat", name)
    if key in _materials:
        return _materials[key]
    mat = bpy.data.materials.new(name)
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs[0], out.inputs[0])
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = 1.0
    if emit > 0:
        bsdf.inputs["Emission Color"].default_value = (*color, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emit
    bsdf.inputs["Alpha"].default_value = alpha
    if alpha < 1.0:
        try:
            mat.surface_render_method = "BLENDED"
        except Exception:
            pass
    mat["bsdf"] = bsdf.name
    _materials[key] = mat
    return mat


def set_emission(mat, strength):
    mat.node_tree.nodes[mat["bsdf"]].inputs["Emission Strength"].default_value = strength


def set_alpha(mat, value):
    mat.node_tree.nodes[mat["bsdf"]].inputs["Alpha"].default_value = value


def set_strip_frame(mat, k, strip):
    node = mat.node_tree.nodes.get("Strip")
    if node:
        node.inputs["Location"].default_value[1] = (strip - 1 - (k % strip)) / strip


# --------------------------------------------------------------------------
# blocks
# --------------------------------------------------------------------------
def _b(side, top=None, bottom=None, **kw):
    return dict(side=side, top=top or side, bottom=bottom or top or side, **kw)


BLOCKS = {
    "grass": _b("block/grass_block_side.png", "block/grass_block_top.png", "block/dirt.png", tint_top=GRASS_TINT),
    "dirt": _b("block/dirt.png"),
    "coarse_dirt": _b("block/coarse_dirt.png"),
    "stone": _b("block/stone.png"),
    "cobblestone": _b("block/cobblestone.png"),
    "mossy_cobblestone": _b("block/mossy_cobblestone.png"),
    "andesite": _b("block/andesite.png"),
    "deepslate": _b("block/deepslate.png"),
    "coal_ore": _b("block/coal_ore.png"),
    "iron_ore": _b("block/iron_ore.png"),
    "sand": _b("block/sand.png"),
    "gravel": _b("block/gravel.png"),
    "oak_planks": _b("block/oak_planks.png"),
    "spruce_planks": _b("block/spruce_planks.png"),
    "stone_bricks": _b("block/stone_bricks.png"),
    "bricks": _b("block/bricks.png"),
    "oak_log": _b("block/oak_log.png", "block/oak_log_top.png"),
    "spruce_log": _b("block/spruce_log.png"),
    "oak_leaves": _b("block/oak_leaves.png", tint=LEAF_TINT, clear=True),
    "glass": _b("block/glass.png", clear=True),
    "glowstone": _b("block/glowstone.png", emit=3.0),
    "bookshelf": _b("block/bookshelf.png", "block/oak_planks.png"),
    "crafting_table": _b("block/crafting_table_front.png", "block/crafting_table_top.png", "block/oak_planks.png"),
    "furnace": _b("block/furnace_front.png", "block/furnace_top.png"),
    "white_wool": _b("block/white_wool.png"),
    "red_wool": _b("block/red_wool.png"),
    "water": _b("block/water_still.png", tint=WATER_TINT, clear=True, blend=True, strip=32),
}


def block_materials(name):
    """(side, top, bottom) materials for a block."""
    d = BLOCKS[name]
    kw = dict(alpha=d.get("clear", False) and not d.get("blend", False), emit=d.get("emit", 0.0), blend=d.get("blend", False),
              strip=d.get("strip", 1))
    tint = d.get("tint")
    return (material(d["side"], tint=tint, **kw),
            material(d["top"], tint=d.get("tint_top", tint), **kw),
            material(d["bottom"], tint=tint, **kw))


# face: (neighbour offset, four corner offsets counter-clockwise seen from outside, which texture)
_FACES = [
    ((1, 0, 0), ((1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)), 0),
    ((-1, 0, 0), ((0, 1, 0), (0, 0, 0), (0, 0, 1), (0, 1, 1)), 0),
    ((0, 1, 0), ((1, 1, 0), (0, 1, 0), (0, 1, 1), (1, 1, 1)), 0),
    ((0, -1, 0), ((0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)), 0),
    ((0, 0, 1), ((0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)), 1),
    ((0, 0, -1), ((0, 1, 0), (1, 1, 0), (1, 0, 0), (0, 0, 0)), 2),
]
_UV = ((0, 0), (1, 0), (1, 1), (0, 1))


class Voxels:
    """A grid of blocks that becomes one mesh, with hidden faces left out."""

    def __init__(self):
        self.cells = {}

    def set(self, x, y, z, name):
        if name is None:
            self.cells.pop((x, y, z), None)
        else:
            self.cells[(x, y, z)] = name

    def get(self, x, y, z):
        return self.cells.get((x, y, z))

    def fill(self, x0, y0, z0, x1, y1, z1, name):
        for x in range(min(x0, x1), max(x0, x1) + 1):
            for y in range(min(y0, y1), max(y0, y1) + 1):
                for z in range(min(z0, z1), max(z0, z1) + 1):
                    self.set(x, y, z, name)

    def column(self, x, y, top, surface="grass", below="dirt", depth=3, floor=None):
        """A ground column whose top block sits at z = top - 1 (so the ground level is top)."""
        lo = top - depth if floor is None else floor
        for z in range(lo, top):
            self.set(x, y, z, surface if z == top - 1 else below)

    def build(self, name, coll, only=None):
        verts, faces, uvs, mats = [], [], [], []
        slots, slot_of = [], {}

        def slot(mat):
            if mat.name not in slot_of:
                slot_of[mat.name] = len(slots)
                slots.append(mat)
            return slot_of[mat.name]

        cache = {}
        for (x, y, z), block in self.cells.items():
            if only is not None and (block in only) is False:
                continue
            if block not in cache:
                cache[block] = block_materials(block)
            clear = BLOCKS[block].get("clear", False)
            for (dx, dy, dz), corners, which in _FACES:
                other = self.cells.get((x + dx, y + dy, z + dz))
                if other is not None:
                    if not BLOCKS[other].get("clear", False) or (clear and other == block):
                        continue
                if block == "water" and which != 1:
                    continue                      # only the surface of water is drawn
                base = len(verts)
                drop = 0.12 if block == "water" else 0.0
                for cx, cy, cz in corners:
                    verts.append((x + cx, y + cy, z + cz - (drop if cz else 0.0)))
                faces.append((base, base + 1, base + 2, base + 3))
                for u, v in _UV:
                    uvs.extend((u, v))
                mats.append(slot(cache[block][which]))
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts, [], faces)
        layer = mesh.uv_layers.new(name="UV")
        layer.data.foreach_set("uv", uvs)
        for m in slots:
            mesh.materials.append(m)
        mesh.polygons.foreach_set("material_index", mats)
        mesh.update()
        ob = bpy.data.objects.new(name, mesh)
        coll.objects.link(ob)
        return ob


_block_meshes = {}


def _block_mesh(block):
    if block not in _block_meshes:
        side, top, bottom = block_materials(block)
        verts, faces, uvs, mats = [], [], [], []
        for (dx, dy, dz), corners, which in _FACES:
            base = len(verts)
            for cx, cy, cz in corners:
                verts.append((cx - 0.5, cy - 0.5, cz - 0.5))
            faces.append((base, base + 1, base + 2, base + 3))
            for u, v in _UV:
                uvs.extend((u, v))
            mats.append(which)
        mesh = bpy.data.meshes.new("Block_" + block)
        mesh.from_pydata(verts, [], faces)
        mesh.uv_layers.new(name="UV").data.foreach_set("uv", uvs)
        for m in (side, top, bottom):
            mesh.materials.append(m)
        mesh.polygons.foreach_set("material_index", mats)
        mesh.update()
        _block_meshes[block] = mesh
    return _block_meshes[block]


def single_block(name, block, coll, loc):
    """One loose block (for blocks that appear during the animation). Origin at its centre."""
    ob = bpy.data.objects.new(name, _block_mesh(block))
    coll.objects.link(ob)
    ob.location = (loc[0] + 0.5, loc[1] + 0.5, loc[2] + 0.5)
    return ob


def swap_block(ob, block):
    """Turn a loose block into another kind (dirt growing grass)."""
    if ob.data is not _block_mesh(block):
        ob.data = _block_mesh(block)


_plant_meshes = {}


def plant(name, rel, coll, loc, tint=None, size=1.0):
    """Two crossed planes: flowers, tall grass, saplings. Origin at the base."""
    key = (rel, tint)
    if key not in _plant_meshes:
        mat = material(rel, tint=tint, alpha=True)
        verts, faces, uvs = [], [], []
        k = 0.5 * 0.92
        for (ax, ay, bx, by) in ((-k, -k, k, k), (-k, k, k, -k)):
            base = len(verts)
            verts += [(ax, ay, 0), (bx, by, 0), (bx, by, 1), (ax, ay, 1)]
            faces.append((base, base + 1, base + 2, base + 3))
            for u, v in _UV:
                uvs.extend((u, v))
        mesh = bpy.data.meshes.new("Plant_" + pathlib.Path(rel).stem)
        mesh.from_pydata(verts, [], faces)
        mesh.uv_layers.new(name="UV").data.foreach_set("uv", uvs)
        mesh.materials.append(mat)
        mesh.update()
        _plant_meshes[key] = mesh
    ob = bpy.data.objects.new(name, _plant_meshes[key])
    coll.objects.link(ob)
    ob.location = (loc[0] + 0.5, loc[1] + 0.5, loc[2])
    ob.scale = (size, size, size)
    return ob


# --------------------------------------------------------------------------
# box models (mobs)
# --------------------------------------------------------------------------
def box_part(name, coll, size, uv, tex_size, mat, lo, mirror=False, parent=None, pivot=(0, 0, 0)):
    """A Minecraft model box.

    size   (w, h, d) in pixels: across, up, front-to-back
    uv     top-left corner of its area on the texture
    lo     its minimum corner in pixels, measured from the pivot
    pivot  where the part hangs from its parent, in pixels
    """
    w, h, d = size
    u0, v0 = uv
    tw, th = tex_size
    x0, y0, z0 = lo
    x1, y1, z1 = x0 + w, y0 + d, z0 + h

    # each face: corners (counter-clockwise from outside) and how they map to texture pixels
    def right(p):  return (u0 + (y1 - p[1]), v0 + d + (z1 - p[2]))
    def front(p):  return (u0 + d + (p[0] - x0), v0 + d + (z1 - p[2]))
    def left(p):   return (u0 + d + w + (p[1] - y0), v0 + d + (z1 - p[2]))
    def back(p):   return (u0 + 2 * d + w + (x1 - p[0]), v0 + d + (z1 - p[2]))
    def top(p):    return (u0 + d + (p[0] - x0), v0 + (y1 - p[1]))
    def bottom(p): return (u0 + d + w + (p[0] - x0), v0 + (y1 - p[1]))

    def flip(fn, a, width):
        return lambda p: (2 * a + width - fn(p)[0], fn(p)[1])

    if mirror:   # the other side of the body reuses the same picture, flipped
        right, left = flip(left, u0 + d + w, d), flip(right, u0, d)
        front = flip(front, u0 + d, w)
        back = flip(back, u0 + 2 * d + w, w)
        top = flip(top, u0 + d, w)
        bottom = flip(bottom, u0 + d + w, w)

    quads = [
        (((x0, y1, z0), (x0, y0, z0), (x0, y0, z1), (x0, y1, z1)), right),
        (((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)), front),
        (((x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)), left),
        (((x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1)), back),
        (((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)), top),
        (((x0, y1, z0), (x1, y1, z0), (x1, y0, z0), (x0, y0, z0)), bottom),
    ]
    verts, faces, uvs = [], [], []
    for corners, fn in quads:
        base = len(verts)
        for p in corners:
            verts.append((p[0] * PX, p[1] * PX, p[2] * PX))
            pu, pv = fn(p)
            uvs.extend((pu / tw, 1.0 - pv / th))
        faces.append((base, base + 1, base + 2, base + 3))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.uv_layers.new(name="UV").data.foreach_set("uv", uvs)
    mesh.materials.append(mat)
    mesh.update()
    ob = bpy.data.objects.new(name, mesh)
    coll.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    ob.location = (pivot[0] * PX, pivot[1] * PX, pivot[2] * PX)
    return ob


class Mob:
    """A set of named parts under one root. Root origin is at the feet."""

    def __init__(self, name, coll, scale=1.0):
        self.root = bpy.data.objects.new(name, None)
        coll.objects.link(self.root)
        self.root.scale = (scale, scale, scale)
        self.base_scale = scale
        self.parts = {}
        self.coll = coll

    def add(self, key, *args, **kw):
        self.parts[key] = box_part(f"{self.root.name}_{key}", self.coll, *args, parent=self.root, **kw)
        return self.parts[key]

    def place(self, loc, yaw=0.0, pitch=0.0, roll=0.0):
        self.root.location = loc
        self.root.rotation_euler = (pitch, roll, yaw)

    def show(self, visible):
        self.root.hide_render = not visible
        for ob in self.parts.values():
            ob.hide_render = not visible

    def pose(self, **angles):
        """pose(head=(pitch, yaw), arm_r=pitch, ...) in radians."""
        for key, val in angles.items():
            ob = self.parts.get(key)
            if ob is None:
                continue
            if isinstance(val, (tuple, list)):
                ob.rotation_euler = (val[0], val[2] if len(val) > 2 else 0.0, val[1])
            else:
                ob.rotation_euler = (val, 0.0, 0.0)


def humanoid(name, coll, rel, old_layout=False):
    """Player or zombie. old_layout: the left limbs reuse the right limbs' picture, flipped."""
    mat = material(rel, key=("mob", rel))
    size = (64, 64)
    mob = Mob(name, coll, scale=0.9375)
    mob.add("body", (8, 12, 4), (16, 16), size, mat, (-4, -2, 0), pivot=(0, 0, 12))
    mob.add("head", (8, 8, 8), (0, 0), size, mat, (-4, -4, 0), pivot=(0, 0, 24))
    mob.add("arm_r", (4, 12, 4), (40, 16), size, mat, (-2, -2, -10), pivot=(-6, 0, 22))
    mob.add("leg_r", (4, 12, 4), (0, 16), size, mat, (-2, -2, -12), pivot=(-2, 0, 12))
    if old_layout:
        mob.add("arm_l", (4, 12, 4), (40, 16), size, mat, (-2, -2, -10), pivot=(6, 0, 22), mirror=True)
        mob.add("leg_l", (4, 12, 4), (0, 16), size, mat, (-2, -2, -12), pivot=(2, 0, 12), mirror=True)
    else:
        mob.add("arm_l", (4, 12, 4), (32, 48), size, mat, (-2, -2, -10), pivot=(6, 0, 22))
        mob.add("leg_l", (4, 12, 4), (16, 48), size, mat, (-2, -2, -12), pivot=(2, 0, 12))
    return mob


def creeper(name, coll):
    mat = material("entity/creeper/creeper.png", key=("mob", "creeper"))
    size = (64, 32)
    mob = Mob(name, coll, scale=1.0)
    mob.add("body", (8, 12, 4), (16, 16), size, mat, (-4, -2, 0), pivot=(0, 0, 6))
    mob.add("head", (8, 8, 8), (0, 0), size, mat, (-4, -4, 0), pivot=(0, 0, 18))
    for key, px, py in (("leg_fr", -2, -4), ("leg_fl", 2, -4), ("leg_br", -2, 4), ("leg_bl", 2, 4)):
        mob.add(key, (4, 6, 4), (0, 16), size, mat, (-2, -2, -6), pivot=(px, py, 6))
    return mob


def walk_pose(mob, phase, stride=0.75, arms=True, zombie=False, lean=0.0):
    """Swing legs (and arms) for a walk. phase grows with the distance walked."""
    s = math.sin(phase)
    pose = dict(leg_r=-stride * s, leg_l=stride * s)
    if zombie:
        pose.update(arm_r=-math.pi / 2 + 0.09 * math.sin(phase * 0.5) - lean,
                    arm_l=-math.pi / 2 - 0.09 * math.sin(phase * 0.5) - lean)
    elif arms:
        pose.update(arm_r=stride * s, arm_l=-stride * s)
    mob.pose(**pose)


def torch(name, coll, loc):
    """A standing torch. loc is the block it stands in; returns the torch and its light."""
    mat = material("block/torch.png", emit=1.4, key=("torch",))
    a, h = PX, 10 * PX                       # the stick is 2 pixels wide, 10 tall, at columns 7-8
    u0, u1, v0, v1, vt = 7 / 16, 9 / 16, 0.0, 10 / 16, 8 / 16
    verts, faces, uvs = [], [], []
    for (ax, ay, bx, by) in ((-a, -a, a, -a), (a, -a, a, a), (a, a, -a, a), (-a, a, -a, -a)):
        base = len(verts)
        verts += [(ax, ay, 0), (bx, by, 0), (bx, by, h), (ax, ay, h)]
        faces.append((base, base + 1, base + 2, base + 3))
        uvs += [u0, v0, u1, v0, u1, v1, u0, v1]
    base = len(verts)
    verts += [(-a, -a, h), (a, -a, h), (a, a, h), (-a, a, h)]
    faces.append((base, base + 1, base + 2, base + 3))
    uvs += [u0, vt, u1, vt, u1, v1, u0, v1]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.uv_layers.new(name="UV").data.foreach_set("uv", uvs)
    mesh.materials.append(mat)
    mesh.update()
    ob = bpy.data.objects.new(name, mesh)
    coll.objects.link(ob)
    ob.location = (loc[0] + 0.5, loc[1] + 0.5, loc[2])
    light = bpy.data.lights.new(name + "_light", "POINT")
    light.color = (1.0, 0.62, 0.25)
    light.energy = 0.0
    light.shadow_soft_size = 0.35
    soften_shadow(light, 0.02)
    lob = bpy.data.objects.new(name + "_light", light)
    coll.objects.link(lob)
    lob.location = (loc[0] + 0.5, loc[1] + 0.5, loc[2] + 0.85)
    return ob, lob


def tree(vox, x, y, ground, height=5, seed=0):
    """A small oak written straight into a Voxels grid."""
    rng = random.Random(seed * 7919 + x * 31 + y)
    for z in range(ground, ground + height):
        vox.set(x, y, z, "oak_log")
    top = ground + height
    for dz, r in ((-2, 2), (-1, 2), (0, 1), (1, 1)):
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                if abs(dx) == r and abs(dy) == r and (r == 2 and rng.random() < 0.6 or dz == 1):
                    continue
                if vox.get(x + dx, y + dy, top + dz) is None:
                    vox.set(x + dx, y + dy, top + dz, "oak_leaves")


def tree_blocks(x, y, ground, height=6):
    """The same oak as a list of (x, y, z, block) in growing order, for trees that grow on screen."""
    out = [(x, y, z, "oak_log") for z in range(ground, ground + height)]
    top = ground + height
    leaves = []
    for dz, r in ((-2, 2), (-1, 2), (0, 1), (1, 1)):
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                if abs(dx) == r and abs(dy) == r and dz in (-2, 1):
                    continue
                if dx == 0 and dy == 0 and dz < 0:
                    continue
                leaves.append((x + dx, y + dy, top + dz, "oak_leaves"))
    leaves.sort(key=lambda b: (b[2], abs(b[0] - x) + abs(b[1] - y)))
    return out, leaves


# --------------------------------------------------------------------------
# sky
# --------------------------------------------------------------------------
def _mix(a, b, k):
    return tuple(a[i] + (b[i] - a[i]) * k for i in range(len(a)))


# keyed by how high the sun is (sine of its angle): zenith, horizon, sun colour, sun power, sky power
_SKY_KEYS = [
    (-0.45, (0.010, 0.018, 0.055), (0.03, 0.05, 0.12), (0.5, 0.6, 1.0), 0.0, 0.6),
    (-0.14, (0.014, 0.026, 0.08), (0.07, 0.08, 0.18), (1.0, 0.5, 0.3), 0.0, 0.6),
    (-0.03, (0.06, 0.10, 0.28), (0.75, 0.32, 0.14), (1.0, 0.45, 0.2), 0.3, 0.6),
    (0.06, (0.16, 0.26, 0.55), (1.0, 0.52, 0.22), (1.0, 0.55, 0.28), 1.6, 0.75),
    (0.22, (0.22, 0.42, 0.85), (0.85, 0.72, 0.6), (1.0, 0.82, 0.62), 2.6, 0.9),
    (0.5, (0.20, 0.45, 0.95), (0.60, 0.78, 1.0), (1.0, 0.96, 0.9), 3.0, 1.0),
]


def sky_colors(height):
    keys = _SKY_KEYS
    if height <= keys[0][0]:
        return keys[0][1:]
    if height >= keys[-1][0]:
        return keys[-1][1:]
    for a, b in zip(keys, keys[1:]):
        if a[0] <= height <= b[0]:
            k = (height - a[0]) / (b[0] - a[0])
            k = k * k * (3 - 2 * k)
            return (_mix(a[1], b[1], k), _mix(a[2], b[2], k), _mix(a[3], b[3], k),
                    a[4] + (b[4] - a[4]) * k, a[5] + (b[5] - a[5]) * k)
    return keys[-1][1:]


class Sky:
    """World colour, sun, moon and stars, all driven from the sun's position."""

    def __init__(self, scene, coll, tilt=0.42, stars=True, distance=150.0, azimuth=0.0, moon_power=0.5):
        self.tilt = tilt
        self.azimuth = azimuth          # turns the sunrise point from +Y towards +X
        self.moon_power = moon_power
        self.ambient = 1.0              # how much the sky lights the scene (the sky you see is not changed)
        self.distance = distance
        world = bpy.data.worlds.new("Sky")
        scene.world = world
        try:
            world.use_nodes = True
        except Exception:
            pass
        nt = world.node_tree
        nt.nodes.clear()
        coord = nt.nodes.new("ShaderNodeTexCoord")
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        rng = nt.nodes.new("ShaderNodeMapRange")
        rng.inputs["From Min"].default_value = -0.02
        rng.inputs["From Max"].default_value = 0.55
        self.ramp = nt.nodes.new("ShaderNodeValToRGB")
        self.bg = nt.nodes.new("ShaderNodeBackground")
        self.bg_light = nt.nodes.new("ShaderNodeBackground")
        path = nt.nodes.new("ShaderNodeLightPath")
        mix = nt.nodes.new("ShaderNodeMixShader")
        out = nt.nodes.new("ShaderNodeOutputWorld")
        nt.links.new(coord.outputs["Generated"], sep.inputs[0])
        nt.links.new(sep.outputs[2], rng.inputs["Value"])
        nt.links.new(rng.outputs[0], self.ramp.inputs[0])
        nt.links.new(self.ramp.outputs[0], self.bg.inputs[0])
        nt.links.new(self.ramp.outputs[0], self.bg_light.inputs[0])
        nt.links.new(path.outputs["Is Camera Ray"], mix.inputs[0])
        nt.links.new(self.bg_light.outputs[0], mix.inputs[1])
        nt.links.new(self.bg.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], out.inputs[0])

        def lamp(name):
            data = bpy.data.lights.new(name, "SUN")
            data.angle = math.radians(1.2)
            soften_shadow(data, 0.03)
            ob = bpy.data.objects.new(name, data)
            coll.objects.link(ob)
            return ob
        self.sun_lamp = lamp("SunLamp")
        self.moon_lamp = lamp("MoonLamp")
        self.moon_lamp.data.color = (0.55, 0.68, 1.0)

        def disc(name, rel, size):
            mat = material(rel, emit=1.0, sky=True, key=("sky", rel))
            mesh = bpy.data.meshes.new(name)
            h = size / 2
            mesh.from_pydata([(-h, -h, 0), (h, -h, 0), (h, h, 0), (-h, h, 0)], [], [(0, 1, 2, 3)])
            mesh.uv_layers.new(name="UV").data.foreach_set("uv", [0, 0, 1, 0, 1, 1, 0, 1])
            mesh.materials.append(mat)
            ob = bpy.data.objects.new(name, mesh)
            coll.objects.link(ob)
            try:
                ob.visible_shadow = False
            except Exception:
                pass
            return ob, mat
        self.sun, self.sun_mat = disc("Sun", "environment/celestial/sun.png", distance * 0.42)
        self.moon, self.moon_mat = disc("Moon", "environment/celestial/moon/full_moon.png", distance * 0.30)

        self.star_mat = flat_material("Stars", (1.0, 1.0, 1.0), emit=1.0)
        self.stars = None
        if stars:
            rnd = random.Random(3)
            verts, faces = [], []
            for _ in range(420):
                v = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(0.03, 1))).normalized()
                c = v * (distance * 1.15)
                s = rnd.uniform(0.35, 0.9) * distance / 300.0 * 1.15
                side = v.cross(Vector((0, 0, 1))).normalized() * s
                up = v.cross(side).normalized() * s
                base = len(verts)
                verts += [tuple(c - side - up), tuple(c + side - up), tuple(c + side + up), tuple(c - side + up)]
                faces.append((base, base + 1, base + 2, base + 3))
            mesh = bpy.data.meshes.new("Stars")
            mesh.from_pydata(verts, [], faces)
            mesh.materials.append(self.star_mat)
            self.stars = bpy.data.objects.new("Stars", mesh)
            coll.objects.link(self.stars)
            try:
                self.stars.visible_shadow = False
            except Exception:
                pass
        self.center = Vector((0, 0, 0))

    def direction(self, angle):
        """Unit vector to the sun. angle 0 = rising in +Y, pi/2 = high, pi = setting in -Y."""
        s, c = math.sin(angle), math.cos(angle)
        x, y = self.tilt * s, c
        ca, sa = math.cos(self.azimuth), math.sin(self.azimuth)
        return Vector((x * ca + y * sa, -x * sa + y * ca, math.sqrt(max(0.0, 1 - self.tilt ** 2)) * s)).normalized()

    def set(self, angle, center=(0, 0, 0), gloom=0.0, floor=None, tone=None):
        """gloom 0..1 greys the sky (rain). floor keeps nights from going fully dark (time-lapse).
        tone sets the colour of the light by itself (a sun height), for a dawn glow before the sun shows."""
        d = self.direction(angle)
        height = d.z if tone is None else tone
        if floor is not None:
            height = max(height, floor)
        zen, hor, sun_col, sun_pow, sky_pow = sky_colors(height)
        if gloom > 0:
            grey = (0.33, 0.36, 0.42)
            zen, hor = _mix(zen, _mix(grey, (0, 0, 0), 0.25), gloom), _mix(hor, grey, gloom)
            sun_pow *= 1 - 0.75 * gloom
        els = self.ramp.color_ramp.elements
        els[0].color = (*hor, 1.0)
        els[1].color = (*zen, 1.0)
        self.bg.inputs["Strength"].default_value = sky_pow
        self.bg_light.inputs["Strength"].default_value = sky_pow * self.ambient
        self.center = Vector(center)

        ld = Vector((d.x, d.y, max(d.z, 0.03))).normalized()      # sunlight never comes from below the ground
        self.sun_lamp.rotation_euler = (-ld).to_track_quat("-Z", "Y").to_euler()
        self.sun_lamp.data.energy = sun_pow
        self.sun_lamp.hide_render = sun_pow <= 0.0          # a lamp that is off should not cost shadow memory
        self.daylight = max(0.0, min(1.0, (height + 0.05) / 0.25))
        set_emission(flat_material("Cloud", (1.0, 1.0, 1.0)), 0.03 + 0.22 * self.daylight * (1 - 0.6 * gloom))
        self.sun_lamp.data.color = sun_col
        night = max(0.0, min(1.0, (-height + 0.02) / 0.2))
        md = Vector((-d.x, -d.y, abs(d.z) * 0.6 + 0.45)).normalized()
        self.moon_lamp.rotation_euler = (-md).to_track_quat("-Z", "Y").to_euler()
        self.moon_lamp.data.energy = self.moon_power * night
        self.moon_lamp.hide_render = night <= 0.0

        for ob, vec in ((self.sun, d), (self.moon, -d)):
            ob.location = self.center + vec * self.distance
            ob.rotation_euler = (-vec).to_track_quat("Z", "Y").to_euler()
        set_emission(self.sun_mat, 1.8 * (1 - 0.8 * gloom))
        set_emission(self.moon_mat, 1.6)
        set_emission(self.star_mat, 2.2 * night * (1 - gloom))
        if self.stars is not None:
            self.stars.location = self.center
            self.stars.hide_render = night < 0.02
        return height


def clouds(coll, count=14, area=120.0, z=46.0, seed=4):
    """Flat blocky clouds. Returns (object, home position, drift) for slow movement."""
    rng = random.Random(seed)
    mat = flat_material("Cloud", (1.0, 1.0, 1.0), emit=0.25)
    out = []
    for k in range(count):
        w, d = rng.randint(8, 22), rng.randint(6, 14)
        mesh = bpy.data.meshes.new(f"Cloud{k}")
        v = [(0, 0, 0), (w, 0, 0), (w, d, 0), (0, d, 0), (0, 0, 3), (w, 0, 3), (w, d, 3), (0, d, 3)]
        f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        mesh.from_pydata(v, [], f)
        mesh.materials.append(mat)
        ob = bpy.data.objects.new(f"Cloud{k}", mesh)
        coll.objects.link(ob)
        try:
            ob.visible_shadow = False
        except Exception:
            pass
        home = Vector((rng.uniform(-area, area), rng.uniform(-area * 0.2, area * 1.4), z + rng.uniform(-4, 10)))
        ob.location = home
        out.append((ob, home, rng.uniform(4.0, 10.0)))
    return out


def pop(age, grow=0.16):
    """Scale of a block that was just placed: quick overshoot, then settle at 1."""
    if age < 0:
        return 0.0
    if age >= grow * 2:
        return 1.0
    k = age / grow
    if k < 1:
        return 1.18 * k * (2 - k)
    return 1.0 + 0.18 * (2 - k)


def look_at(ob, target):
    direction = Vector(target) - ob.location
    ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
