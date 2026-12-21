"""Render stage: every frame of the video into frames/f_####.jpg.

Frames already on disk are skipped, so a render that was stopped carries on where it was.
The world is built again from the same seed, so it matches the scene stage's scene.blend.

job.json adds:  frames_dir, frames (count)
"""
import pathlib
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "lib"))
import bpy  # noqa: E402

import build  # noqa: E402


def run(job):
    ctx, world, used = build.build(job)
    scene = ctx.scene
    fps = int(job["render"]["fps"])
    build.drive(ctx, world, fps)
    frames_dir = pathlib.Path(job["frames_dir"])
    frames_dir.mkdir(parents=True, exist_ok=True)
    total = int(job["frames"])
    have = {int(p.stem[2:]) for p in frames_dir.glob("f_*.jpg") if p.stem[2:].isdigit()}
    already = len([f for f in have if 1 <= f <= total])
    state = {"done": already, "t0": time.time(), "new": 0}
    print(f"[render] {total} frames, {already} already on disk")

    def after(*_):
        state["done"] += 1
        state["new"] += 1
        spf = (time.time() - state["t0"]) / max(1, state["new"])
        left = (total - state["done"]) * spf
        build.progress(state["done"] / total, f"frame {state['done']} of {total}, {spf:.2f}s each, about {left / 60:.0f} min left")

    bpy.app.handlers.render_post.append(after)
    scene.frame_start, scene.frame_end = 1, total
    scene.render.filepath = str(frames_dir / "f_####")
    scene.render.use_overwrite = False
    t1 = time.time()
    if already < total:
        bpy.ops.render.render(animation=True)
    took = time.time() - t1
    spf = took / max(1, state["new"])
    print(f"[render] {state['new']} new frames in {took:.1f}s ({spf:.2f}s per frame)")
    return {"frames": total, "rendered": state["new"], "skipped": already, "seconds": round(took, 1),
            "seconds_per_frame": round(spf, 3), "render": used, "blender": bpy.app.version_string}


build.main(run)
