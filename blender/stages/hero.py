"""Thumbnail stage, Blender part: the background pictures for the thumbnail (wide) and the cover (tall).

job.json adds:  heroes [{"kind": "wide"|"tall", "res": [w, h], "out": path, "before": path?}], hero_samples

A hero with "before" also gets that picture, when the story has one (story.hero_before): the same camera at
an earlier moment of the video, for a split thumbnail (before | after). Both halves are real moments.

A template whose story.hero(kind, k) takes an angle number gives several camera angles. Each one is
rendered small and quickly, then scored: is the subject in the picture, clear of the words and not
hidden behind something; is the picture bright enough, with contrast and colour. Only the best one is
rendered at full size. Dark scenes (night, underground) get a soft light from the camera's side, the
way a photographer would light them; nothing is added to the world itself.
"""
import inspect
import math
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "lib"))
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from bpy_extras.object_utils import world_to_camera_view  # noqa: E402
from mathutils import Vector  # noqa: E402

import build  # noqa: E402

PREVIEW_W = 480            # the size each angle is tried at (the long side)
DARK = 0.30                # a picture darker than this (mean brightness 0..1) is lifted: fill light and exposure
FILL_W = 450.0             # the fill light's power, in watts
MAX_EXPOSURE = 1.6         # the most a dark picture is brightened, in stops


def stats(path):
    """Mean brightness, contrast (spread of brightness) and colour (mean saturation), all 0..1."""
    img = bpy.data.images.load(str(path), check_existing=False)
    px = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    rgb = px.reshape(-1, 4)[:, :3]
    y = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    hi, lo = rgb.max(axis=1), rgb.min(axis=1)
    sat = np.where(hi > 0.04, (hi - lo) / np.maximum(hi, 1e-6), 0.0)
    return {"bright": float(y.mean()), "contrast": float(y.std()), "colour": float(sat.mean())}


def visible_to(scene, dg, origin, point, near=0.6):
    """Nothing the render shows stands between the camera and the point (hidden objects, such as blocks
    not placed yet, are still in the scene, so a ray that hits one goes on past it)."""
    d = (point - origin).normalized()
    start, left = origin.copy(), (point - origin).length
    for _ in range(12):
        hit, loc, _n, _i, ob, _m = scene.ray_cast(dg, start, d, distance=left)
        if not hit:
            return True
        gone = (loc - start).length
        if left - gone < near:                     # the hit is the subject itself (or right in front of it)
            return True
        name = ob.original.name
        if not (ob.original.hide_render or name.startswith("Hero") or "glass" in name):   # glass: you see through it
            return False
        start, left = loc + d * 0.01, left - gone - 0.01
    return True


def subject_view(scene, cam, kind, points, third, mark=None):
    """For each subject point: in the picture and clear of the words, and not hidden; and how tall the subject is."""
    dg = bpy.context.evaluated_depsgraph_get()
    origin = cam.matrix_world.translation.copy()
    inside = clear = 0
    at = None
    if mark is not None:                                          # the scene says what a ring should go round
        v = world_to_camera_view(scene, cam, Vector(mark))
        if v.z > 0 and 0 < v.x < 1 and 0 < v.y < 1:
            at = [round(v.x, 3), round(1 - v.y, 3)]
    for p in points:
        v = world_to_camera_view(scene, cam, Vector(p))
        if at is None and v.z > 0 and 0 < v.x < 1 and 0 < v.y < 1:
            at = [round(v.x, 3), round(1 - v.y, 3)]              # where it is in the picture, from the top left
        if v.z > 0 and ((0.45 < v.x < 0.97 and 0.08 < v.y < 0.92) if kind == "wide"
                        else (0.08 < v.x < 0.92 and 0.24 < v.y < 0.72)):
            inside += 1
        if visible_to(scene, dg, origin, Vector(p)):
            clear += 1
    size = None
    if third and points:
        top = world_to_camera_view(scene, cam, Vector(points[0]))
        foot = world_to_camera_view(scene, cam, Vector((points[0][0], points[0][1], 0.0)))
        size = abs(top.y - foot.y)
    n = max(1, len(points))
    return {"in_frame": inside / n, "clear": clear / n, "size": size, "at": at}


def score(kind, sub, st, face=False):
    """Higher is better. The subject in the picture and not hidden counts most; a face looking at the camera
    (people click on faces), the subject's size, contrast, colour and brightness add to it."""
    near = lambda v, goal, width: max(0.0, 1.0 - abs(v - goal) / width)  # noqa: E731
    s = 3.0 * sub["in_frame"] + 2.0 * sub["clear"] + (1.5 * sub["clear"] if face else 0.0)
    if sub["size"] is not None:
        s += 1.5 * near(sub["size"], 0.42 if kind == "wide" else 0.26, 0.3)
    s += 1.5 * min(1.0, st["contrast"] / 0.22) + 1.0 * min(1.0, st["colour"] / 0.35) + 1.0 * near(st["bright"], 0.42, 0.42)
    return round(s, 3)


def run(job):
    ctx, world, used = build.build(job)
    scene = ctx.scene
    fps = int(job["render"]["fps"])
    override = build.drive(ctx, world, fps)
    samples = int(job.get("hero_samples", job["render"]["samples"]))
    cycles = scene.render.engine == "CYCLES"

    def set_samples(n):
        if cycles:
            scene.cycles.samples = n
        else:
            scene.eevee.taa_render_samples = n

    story = world.story
    takes_angle = "k" in inspect.signature(story.hero).parameters
    tries = getattr(story, "HERO_VARIANTS", 1) if takes_angle else 1

    def shot(kind, k):
        h = story.hero(kind, k) if takes_angle else story.hero(kind)
        if isinstance(h, tuple):                                       # older templates: (t, pos, look, lens)
            t, pos, look, lens = h
            h = {"t": t, "pos": pos, "look": look, "lens": lens, "view": None, "subject": []}
        return h

    fill = bpy.data.lights.new("HeroFill", "POINT")
    fill.color = (0.85, 0.9, 1.0)
    fill.shadow_soft_size = 1.5
    fill_ob = bpy.data.objects.new("HeroFill", fill)
    scene.collection.objects.link(fill_ob)

    extra = []
    base_exposure = scene.view_settings.exposure

    def pose(h, light, exposure=0.0):
        if hasattr(world, "hero_view"):
            world.hero_view = h["view"]
            world.hero_player = h.get("player", True)
        override["cam"] = (h["pos"], h["look"], h["lens"])
        scene.view_settings.exposure = base_exposure + exposure
        for ob in extra:
            bpy.data.objects.remove(ob)
        extra.clear()
        for k, (p, colour, watts) in enumerate(h.get("lights", [])):
            data = bpy.data.lights.new(f"HeroLight{k}", "POINT")
            data.color, data.energy, data.shadow_soft_size = colour, watts, 0.6
            ob = bpy.data.objects.new(f"HeroLight{k}", data)
            ob.location = p
            scene.collection.objects.link(ob)
            extra.append(ob)
        fill.energy = light
        # up and to the left of the camera, the way a photographer sets a key light: the face gets shape
        fwd = (Vector(h["look"]) - Vector(h["pos"])).normalized()
        left = Vector((0.0, 0.0, 1.0)).cross(fwd).normalized()
        fill_ob.location = Vector(h["fill"]) if h.get("fill") else Vector(h["pos"]) - fwd * 0.3 + left * 1.6 + Vector((0.0, 0.0, 1.4))

    out, tried = [], []
    heroes = job["heroes"]
    steps = len(heroes) * (tries + 1)
    step = 0
    tmp = pathlib.Path(heroes[0]["out"]).parent
    for h in heroes:
        kind, (w, hgt) = h["kind"], h["res"]
        best = None
        for k in range(tries):
            step += 1
            build.progress(0.05 + 0.9 * step / steps, f"{kind} picture: trying angle {k + 1} of {tries}")
            sh = shot(kind, k)
            f = PREVIEW_W / max(w, hgt)
            build.set_resolution(scene, max(2, round(w * f)), max(2, round(hgt * f)))
            set_samples(min(samples, 8))
            light, ev = 0.0, 0.0
            p = tmp / f"try_{kind}_{k}.jpg"
            pose(sh, light)
            build.still(scene, override, fps, sh["t"], p)
            st = stats(p)
            if st["bright"] < DARK:                                    # too dark to read on a phone: light it, try again
                light = sh.get("fill_w", FILL_W)
                ev = min(sh.get("max_ev", MAX_EXPOSURE), max(0.0, 0.8 * math.log2(DARK / max(st["bright"], 0.02))))
                pose(sh, light, ev)
                build.still(scene, override, fps, sh["t"], p)
                st = stats(p)
            sub = subject_view(scene, ctx.cam, kind, sh["subject"], sh["view"] == "third", sh.get("mark"))
            sc = score(kind, sub, st, sh.get("face", False))
            tried.append({"kind": kind, "angle": k, "score": sc, "light_w": round(light, 1), "exposure": round(ev, 2), **st, **sub})
            if best is None or sc > best[0]:
                best = (sc, k, sh, light, ev, sub.get("at"))
        step += 1
        build.progress(0.05 + 0.9 * step / steps, f"{kind} picture: angle {best[1] + 1}, full size")
        sc, k, sh, light, ev, at = best
        pose(sh, light, ev)
        build.set_resolution(scene, w, hgt)
        set_samples(samples)
        build.still(scene, override, fps, sh["t"], h["out"])
        entry = {"kind": kind, "file": pathlib.Path(h["out"]).name, "t": sh["t"], "angle": k, "score": sc,
                 "light_w": round(light, 1), "exposure": round(ev, 2), "at": at, "face": sh.get("face", False)}
        hb = story.hero_before(kind, sh) if h.get("before") and hasattr(story, "hero_before") else None
        if hb is not None:
            build.progress(0.05 + 0.9 * step / steps, f"{kind} picture: the before half")
            pose(hb, 0.0)
            build.still(scene, override, fps, hb["t"], h["before"])
            st = stats(h["before"])
            if st["bright"] < DARK:                                    # same rule as above: never a muddy half
                pose(hb, hb.get("fill_w", FILL_W), min(MAX_EXPOSURE, 0.8 * math.log2(DARK / max(st["bright"], 0.02))))
                build.still(scene, override, fps, hb["t"], h["before"])
            entry["before"] = {"file": pathlib.Path(h["before"]).name, "t": hb["t"]}
        out.append(entry)
    build.progress(1.0, "done")
    return {"pictures": out, "tried": tried, "samples": samples, "render": used, "blender": bpy.app.version_string}


build.main(run)
