"""What every Beera Python step shares: read the job JSON, report progress, print the result.

A step is run as   python python/<step>.py --job <stage-folder>/job.json
and talks back to the core with lines on stdout:

    @@PROGRESS 0.40 saying line 3 of 7
    @@RESULT {"...": "..."}          (exactly one, at the end)

Anything else it prints goes into the stage's log. A failure exits non-zero with one
line starting "@@ERROR <kind> " so the core can show a clear reason.
"""
import json
import pathlib
import sys
import traceback

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "blender" / "lib"))      # story.py is plain Python and shared with Blender


class StepError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind


def say(*parts):
    print(*parts, flush=True)


def progress(fraction, note=""):
    print(f"@@PROGRESS {max(0.0, min(1.0, fraction)):.3f} {note}".rstrip(), flush=True)


def read_job():
    if "--job" not in sys.argv:
        raise StepError("bad_input", "missing --job <job.json>")
    path = pathlib.Path(sys.argv[sys.argv.index("--job") + 1])
    job = json.loads(path.read_text(encoding="utf-8-sig"))
    job["_dir"] = path.parent
    return job


def run(main):
    """Run a step's main(job) -> result dict, and report the way the core expects."""
    try:
        job = read_job()
        result = main(job)
        print("@@RESULT " + json.dumps(result), flush=True)
    except StepError as e:
        print(f"@@ERROR {e.kind} {e}", flush=True)
        sys.exit(2)
    except Exception as e:                                  # noqa: BLE001 - report anything unexpected
        traceback.print_exc()
        print(f"@@ERROR tool_failed {type(e).__name__}: {e}", flush=True)
        sys.exit(1)


def write_json(path, data):
    pathlib.Path(path).write_text(json.dumps(data, indent=2), encoding="utf-8")


def package_version(name):
    try:
        from importlib.metadata import version
        return version(name)
    except Exception:                                       # noqa: BLE001
        return None
