"""Scene stage: build the world from the shot list, save it as scene.blend, and render a few small
preview pictures so the scene can be checked before the long render.

job.json adds:  stills [seconds ...], preview_res [w, h]
Writes scene.blend, stills/t_SS.SS.jpg and scene_manifest.json in the stage folder.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "lib"))
import bpy  # noqa: E402

import build  # noqa: E402


def run(job):
    out = job["_dir"]
    ctx, world, used = build.build(job)
    fps = int(job["render"]["fps"])
    override = build.drive(ctx, world, fps)
    build.set_resolution(ctx.scene, *job.get("preview_res", [270, 480]))
    stills_dir = out / "stills"
    stills_dir.mkdir(exist_ok=True)
    stills = []
    times = job.get("stills", [])
    for k, t in enumerate(times):
        build.progress(0.2 + 0.7 * k / max(1, len(times)), f"preview {k + 1} of {len(times)}")
        path = stills_dir / f"t_{t:05.2f}.jpg"
        build.still(ctx.scene, override, fps, t, path)
        stills.append(path.name)
    override.clear()
    world.apply(0.0)
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "scene.blend"), compress=True)
    manifest = {
        "template": job.get("template", "mc_world"), "seed": world.seed, "blender": bpy.app.version_string,
        "objects": used["objects"], "build_seconds": used["build_seconds"], "world": world.counts,
        "licences": build.licences(), "stills": stills,
    }
    (out / "scene_manifest.json").write_text(__import__("json").dumps(manifest, indent=2), encoding="utf-8")
    build.progress(1.0, "done")
    return {"blend": "scene.blend", "stills": stills, "objects": used["objects"], "seed": world.seed,
            "build_seconds": used["build_seconds"], "textures": len(manifest["licences"]), "blender": bpy.app.version_string}


build.main(run)
