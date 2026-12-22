"""Checks for mc_world_logic.py. Plain Python, no Blender:  python blender/templates/test_mc_world_logic.py"""
import math
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "lib"))
from mc_world_logic import SUN, Story  # noqa: E402


def shot(start, end, **kw):
    s = dict(start=start, end=end, camera="orbit", subject="steve", action="idle", time="day", lapse=False, weather="clear")
    s.update(kw)
    return s


TL = {"durationSeconds": 20.0, "seed": 3, "hero": {"t": 9.0}, "shots": [
    shot(0, 4, time="sunset", action="walk", camera="track"),
    shot(4, 8, time="night", subject="zombie", action="walk", camera="low"),
    shot(8, 12, time="night", action="run", camera="over_shoulder"),
    shot(12, 20, time="dawn", action="wave", lapse=True),
]}


def main():
    st = Story(TL)
    # time only moves forward, and each shot shows its own time of day
    angles = [st.sun_angle(t / 10) for t in range(0, 200)]
    assert all(b >= a - 1e-6 for a, b in zip(angles, angles[1:])), "the sun went backwards"
    assert abs(math.sin(st.sun_angle(6.0)) - math.sin(SUN["night"])) < 0.05, "shot 2 is not night"
    end = st.sun_angle(19.5) % (2 * math.pi)
    assert abs(end - SUN["dawn"]) < 0.2, f"the time-lapse did not reach dawn ({end:.2f})"
    assert st.in_lapse(13.0) == 1.0 and st.in_lapse(19.5) == 0.0

    # Steve walks along +Y and never goes backwards; Gary follows but never catches him
    ys = [st.actor("steve", t / 10)["loc"][1] for t in range(0, 200)]
    assert all(b >= a - 1e-9 for a, b in zip(ys, ys[1:]))
    assert ys[-1] > 20, "Steve hardly moved"
    for t in (5.0, 7.0, 9.0, 11.0):
        g, s = st.actor("zombie", t), st.actor("steve", t)
        assert g["show"], f"Gary should be on screen at {t}"
        assert s["loc"][1] - g["loc"][1] >= 2.5, "Gary caught Steve"

    # honest footage: no zombie standing around after the sun is up
    assert not st.actor("zombie", 15.0)["show"], "Gary is still there at dawn"
    assert not st.actor("zombie", 2.0)["show"], "Gary shows up before his first shot"
    assert not st.actor("creeper", 10.0)["show"]

    # the wave lifts the arm out to the side
    arm = st.actor("steve", 14.0)["pose"]["arm_r"]
    assert isinstance(arm, tuple) and 1.6 < arm[2] < 2.6

    # every camera gives a finite position above the ground
    for cam in ("wide", "orbit", "push_in", "pull_out", "track", "low", "close", "over_shoulder", "top"):
        s2 = Story(dict(TL, shots=[shot(0, 20, camera=cam)]))
        for t in (0.0, 10.0, 19.9):
            pos, look, lens = s2.camera(t)
            assert all(math.isfinite(v) for v in pos + look) and pos[2] > 0.2 and 20 <= lens <= 50, cam
    # the camera never stands in a character it is not filming (a long shot let it walk into Steve)
    for cam in ("low", "close", "track", "orbit", "push_in", "over_shoulder"):
        for subject in ("zombie", "steve"):
            s3 = Story(dict(TL, shots=[shot(0, 20, camera=cam, subject=subject)]))
            for k in range(80):
                t = k * 0.25
                pos, look, lens = s3.camera(t)
                for who in ("steve", "zombie", "creeper"):
                    a = s3.actor(who, t)
                    if who != subject and a["show"] and pos[2] < 2.6:
                        assert math.dist(pos[:2], a["loc"][:2]) >= Story.CLEAR - 1e-6, (cam, subject, who, t)
    for kind in ("wide", "tall"):
        t, pos, look, lens = st.hero(kind)
        assert t == 9.0 and pos[2] > 0.5

    steps = st.events()
    assert steps and all(e["type"] == "step" for e in steps)
    assert all(0 <= e["t"] < 12 for e in steps), "footsteps outside the walking shots"
    # no frozen picture: every camera keeps moving, even on an idle character in a long shot
    # (BLOCKS OF HOPE failed QC on a still over-the-shoulder shot of an idle zombie at night)
    for cam in ("wide", "orbit", "push_in", "pull_out", "track", "low", "close", "over_shoulder", "top"):
        for length in (3.0, 6.0, 15.0):
            still = Story({"durationSeconds": length, "seed": 3, "hero": {"t": 1.0},
                           "shots": [shot(0, length, camera=cam, subject="zombie", time="night")]})
            for k in range(int((length - 0.5) * 10) + 1):
                t = k / 10
                (p0, l0, _), (p1, l1, _) = still.camera(t), still.camera(t + 0.5)
                moved = math.dist(p0, p1) + 0.3 * math.dist(l0, l1)
                assert moved > 0.04, f"{cam} stands still at {t:.1f}s of a {length:.0f}s shot ({moved:.3f} m in 0.5 s)"
    print("all mc_world logic checks passed")


if __name__ == "__main__":
    main()
