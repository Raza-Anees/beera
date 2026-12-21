"""Thumbnail stage, Blender part: the background pictures for the thumbnail (wide) and the cover (tall).

job.json adds:  heroes [{"kind": "wide"|"tall", "res": [w, h], "out": path}], hero_samples
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "lib"))
import bpy  # noqa: E402

import build  # noqa: E402


def run(job):
    ctx, world, used = build.build(job)
    scene = ctx.scene
    fps = int(job["render"]["fps"])
    override = build.drive(ctx, world, fps)
    samples = int(job.get("hero_samples", job["render"]["samples"]))
    if scene.render.engine == "CYCLES":
        scene.cycles.samples = samples
    else:
        scene.eevee.taa_render_samples = samples
    out = []
    heroes = job["heroes"]
    for k, h in enumerate(heroes):
        build.progress(0.1 + 0.85 * k / len(heroes), f"{h['kind']} picture")
        t, pos, look, lens = world.story.hero(h["kind"])
        override["cam"] = (pos, look, lens)
        build.set_resolution(scene, *h["res"])
        build.still(scene, override, fps, t, h["out"])
        out.append({"kind": h["kind"], "file": pathlib.Path(h["out"]).name, "t": t})
    build.progress(1.0, "done")
    return {"pictures": out, "samples": samples, "render": used, "blender": bpy.app.version_string}


build.main(run)
