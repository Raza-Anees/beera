"""What the Blender stages share: read the job, set up the renderer, build the template's scene.

    blender -b --factory-startup [--gpu-backend opengl] --python-exit-code 1 -P blender/stages/<stage>.py -- --job <job.json>

job.json (written by the core):
  template     "mc_world" (blender/templates/<template>.py)
  timeline     path to timeline.json (shots, words, seed, hero ...)
  render       {"engine": "EEVEE"|"CYCLES", "device": "GPU"|"CPU", "res": [w, h], "samples": n, "fps": n}
Lines starting "@@PROGRESS", "@@RESULT" and "@@ERROR" are read by the core (see python/sidecar.py).
"""
import importlib
import json
import pathlib
import sys
import time
import traceback

import bpy

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
for sub in ("blender/lib", "blender/templates"):
    p = str(ROOT / sub)
    if p not in sys.path:
        sys.path.insert(0, p)


def emit(tag, payload):
    print(f"@@{tag} {payload}", flush=True)


def progress(fraction, note=""):
    emit("PROGRESS", f"{max(0.0, min(1.0, fraction)):.3f} {note}".rstrip())


def read_job():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "--job" not in argv:
        raise SystemExit("missing --job <job.json>")
    path = pathlib.Path(argv[argv.index("--job") + 1])
    job = json.loads(path.read_text(encoding="utf-8-sig"))
    job["_dir"] = path.parent
    job["_timeline"] = json.loads(pathlib.Path(job["timeline"]).read_text(encoding="utf-8-sig"))
    return job


def try_set(obj, attr, values):
    for v in values if isinstance(values, (list, tuple)) else [values]:
        try:
            setattr(obj, attr, v)
            return v
        except Exception:                                    # noqa: BLE001
            continue
    return None


def set_resolution(scene, w, h):
    scene.render.resolution_x, scene.render.resolution_y = int(w), int(h)
    scene.render.resolution_percentage = 100


def setup_render(scene, prof):
    """Ported from mc-shorts blender/render.py. Returns what was actually used, for the manifest."""
    set_resolution(scene, *prof["res"])
    samples = int(prof["samples"])
    used = {"engine": prof["engine"], "samples": samples, "res": list(prof["res"]), "device": "CPU"}
    if prof["engine"] == "CYCLES":
        scene.render.engine = "CYCLES"
        cy = scene.cycles
        cy.samples = samples
        try_set(cy, "use_denoising", True)
        try_set(cy, "use_adaptive_sampling", True)
        cy.max_bounces = 4
        try_set(cy, "diffuse_bounces", 2)
        try_set(cy, "transparent_max_bounces", 12)
        device = "CPU"
        if prof.get("device") == "GPU":
            try:
                prefs = bpy.context.preferences.addons["cycles"].preferences
                for kind in ("OPTIX", "HIP", "CUDA", "ONEAPI", "METAL"):
                    try:
                        prefs.compute_device_type = kind
                        prefs.get_devices()
                    except Exception:                        # noqa: BLE001
                        continue
                    gpus = [d for d in prefs.devices if d.type != "CPU"]
                    if gpus:
                        for d in prefs.devices:
                            d.use = d.type != "CPU"
                        device = "GPU"
                        used["gpu"] = f"{kind}: {', '.join(d.name for d in gpus)}"
                        print(f"[render] Cycles GPU: {used['gpu']}")
                        break
            except Exception as ex:                          # noqa: BLE001
                print("[render] no GPU for Cycles:", ex)
            if device == "CPU":
                print("[render] WARNING: no supported GPU found, Cycles will use the CPU")
        cy.device = device
        used["device"] = device
    else:
        try_set(scene.render, "engine", ["BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"])
        ee = scene.eevee
        ee.taa_render_samples = samples
        try_set(ee, "use_shadows", True)
        try_set(ee, "use_raytracing", False)
        used["device"] = "GPU (EEVEE)"
    vs = scene.view_settings
    used["view"] = f"{try_set(vs, 'view_transform', ['Standard', 'AgX', 'Filmic'])}/" \
                   f"{try_set(vs, 'look', ['Medium High Contrast', 'Standard - Medium High Contrast', 'AgX - Punchy', 'None'])}"
    try_set(scene.render.image_settings, "media_type", "IMAGE")
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 93
    scene.render.use_placeholder = False
    scene.render.fps = int(prof.get("fps", 30))
    print(f"[render] engine={scene.render.engine} {prof['res'][0]}x{prof['res'][1]} samples={samples} view={used['view']}")
    return used


class Ctx:
    pass


def build(job):
    """Empty the file, set up the renderer and camera, build the template's world. Returns (ctx, world, used)."""
    for block in (bpy.data.objects, bpy.data.meshes, bpy.data.lights, bpy.data.cameras):
        for item in list(block):
            block.remove(item)
    scene = bpy.context.scene
    used = setup_render(scene, job["render"])
    cam_data = bpy.data.cameras.new("Camera")
    cam_data.lens = 30
    cam_data.clip_start, cam_data.clip_end = 0.1, 300.0
    cam = bpy.data.objects.new("Camera", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    ctx = Ctx()
    ctx.scene, ctx.coll, ctx.cam, ctx.timeline, ctx.job = scene, scene.collection, cam, job["_timeline"], job
    t0 = time.time()
    template = importlib.import_module(job.get("template", "mc_world"))
    world = template.Scene(ctx)
    used["build_seconds"] = round(time.time() - t0, 2)
    used["objects"] = len(bpy.data.objects)
    print(f"[build] {job.get('template', 'mc_world')} built in {used['build_seconds']}s: {used['objects']} objects")
    return ctx, world, used


def drive(ctx, world, fps):
    """Pose the world for every frame. Returns a dict: set "t" to force a time, "cam" to force (pos, look, lens)."""
    override = {}

    def on_frame(sc, *_):
        t = override.get("t", (sc.frame_current - 1) / fps)
        world.apply(t)
        if "cam" in override:
            import mc
            pos, look, lens = override["cam"]
            ctx.cam.location = pos
            ctx.cam.data.lens = lens
            mc.look_at(ctx.cam, look)

    bpy.app.handlers.frame_change_pre.append(on_frame)
    return override


def still(scene, override, fps, t, path):
    override["t"] = t
    scene.frame_set(int(round(t * fps)) + 1)
    scene.render.filepath = str(path)
    scene.render.use_overwrite = True
    bpy.ops.render.render(write_still=True)


def licences():
    """Every game texture the scene loaded, for the manifest's licence list."""
    import mc
    return [{"asset": f"minecraft:{rel}", "source": "the owner's installed Minecraft (Mojang Studios)",
             "licence": "Minecraft Usage Guidelines: video use of the owner's own copy", "kind": "texture"}
            for rel in mc.used_textures()]


def main(fn):
    try:
        job = read_job()
        result = fn(job)
        emit("RESULT", json.dumps(result))
    except FileNotFoundError as e:
        traceback.print_exc()
        kind = "tool_missing" if "assets" in str(e) or "mc" in str(e) else "tool_failed"
        emit("ERROR", f"{kind} {e}")
        sys.exit(2)
    except Exception as e:                                   # noqa: BLE001
        traceback.print_exc()
        kind = getattr(e, "kind", None)                    # a template can say the shot list is the problem
        emit("ERROR", f"{kind} {e}" if kind else f"tool_failed {type(e).__name__}: {e}")
        sys.exit(1)
