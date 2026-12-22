"""Where everything is at any moment in the mc_world template. Plain Python, no Blender, so it can be tested.

The world is a meadow with a path running along +Y. Steve walks, runs or hops along the path as the
shot list says; Gary (a zombie) and a creeper join from the first shot they are the subject of.
Every shot picks a camera move, a time of day and the weather. Cuts happen at shot boundaries.
"""
import math

from story import clamp, knots, lerp, rnd, smooth

TWO_PI = 2 * math.pi
# sun angle: 0 rising, pi/2 overhead, pi setting, 3pi/2 midnight (mc.Sky.direction)
SUN = {"dawn": 0.10, "day": 1.15, "sunset": 3.02, "night": 4.75}
SPEED = {"idle": 0.0, "look": 0.0, "wave": 0.0, "walk": 2.2, "run": 4.6, "hop": 2.0}
ZOMBIE_SPEED = {"idle": 0.0, "look": 0.0, "wave": 0.0, "walk": 1.9, "run": 3.4, "hop": 1.8}
STEP = 1.0 / 30.0


def _shot_at(shots, t):
    for s in shots:
        if s["start"] <= t < s["end"]:
            return s
    return shots[-1] if t >= shots[-1]["start"] else shots[0]


class Story:
    def __init__(self, timeline):
        self.tl = timeline
        self.shots = timeline["shots"]
        self.duration = float(timeline["durationSeconds"])
        self.seed = int(timeline.get("seed", 1))
        self._sun_knots = self._make_sun()
        self._paths = self._walk_all()

    # ------------------------------------------------------------ time of day
    def _make_sun(self):
        pts, cur = [], None
        for s in self.shots:
            base = SUN[s["time"]]
            if cur is None:
                cur = base
            if s.get("lapse"):
                target = base
                while target < cur + 0.5:                     # time only goes forward; a lapse to the same time is a day
                    target += TWO_PI
                # the time passes in the first part of the shot, so the new time of day is seen
                length = s["end"] - s["start"]
                end = s["start"] + max(0.2, min(length - 0.3, max(1.5, 0.55 * length)))
                pts += [(s["start"], cur), (end, target), (s["end"], target + 0.01)]
                cur = target + 0.01
            else:
                target = base
                while target < cur - 0.05:
                    target += TWO_PI
                target = max(target, cur)                      # same time of day as before: carry on from there
                drift = 0.012 * (s["end"] - s["start"])        # the sun keeps moving a little inside a shot
                pts += [(s["start"], target), (s["end"] - 1e-3, target + drift)]
                cur = target + drift
        return pts

    def sun_angle(self, t):
        return knots(self._sun_knots, t, ease=True)

    def in_lapse(self, t):
        s = _shot_at(self.shots, t)
        if not s.get("lapse"):
            return 0.0
        length = s["end"] - s["start"]
        return 1.0 if t < s["start"] + max(0.2, min(length - 0.3, max(1.5, 0.55 * length))) else 0.0

    def gloom(self, t):
        s = _shot_at(self.shots, t)
        return 0.8 if s["weather"] == "rain" else 0.0

    # ------------------------------------------------------------ the actors
    def _walk_all(self):
        """Step through the video once and record where each actor is, frame by frame."""
        n = int(math.ceil(self.duration / STEP)) + 2
        steve = {"y": 0.0, "action": "idle", "dist": 0.0}
        gary = {"y": None, "action": "walk", "dist": 0.0}
        creeper = {"y": None, "action": "idle", "dist": 0.0}
        out = []
        for k in range(n):
            t = k * STEP
            s = _shot_at(self.shots, t)
            if s["subject"] == "steve":
                steve["action"] = s["action"]
            elif s["subject"] == "zombie":
                if gary["y"] is None:
                    gary["y"] = steve["y"] - 9.0
                gary["action"] = s["action"]
            elif s["subject"] == "creeper":
                if creeper["y"] is None:
                    creeper["y"] = steve["y"] + 6.0
                creeper["action"] = s["action"]
            v = SPEED[steve["action"]]
            steve["y"] += v * STEP
            steve["dist"] += v * STEP
            if gary["y"] is not None:
                gv = ZOMBIE_SPEED[gary["action"]]
                new = min(gary["y"] + gv * STEP, steve["y"] - 2.6)   # it never quite catches him
                gary["dist"] += max(0.0, new - gary["y"])
                gary["y"] = max(gary["y"], new) if gv > 0 else gary["y"]
            if creeper["y"] is not None and creeper["action"] in ("walk", "run", "hop"):
                new = max(creeper["y"] - 1.1 * STEP, steve["y"] + 2.2)
                creeper["dist"] += max(0.0, creeper["y"] - new)
                creeper["y"] = new
            out.append((steve["y"], steve["dist"], steve["action"], gary["y"], gary["dist"], gary["action"],
                        creeper["y"], creeper["dist"], creeper["action"]))
        return out

    def _frame(self, t):
        return self._paths[max(0, min(len(self._paths) - 1, int(round(t / STEP))))]

    def path_length(self):
        return self._paths[-1][0]

    def actor(self, who, t):
        """loc, yaw, pose angles and whether it is shown."""
        f = self._frame(t)
        if who == "steve":
            y, dist, action, x = f[0], f[1], f[2], 0.0
        elif who == "zombie":
            y, dist, action, x = f[3], f[4], f[5], 0.6
        else:
            y, dist, action, x = f[6], f[7], f[8], 2.5
        hidden = y is None
        if who == "zombie" and not hidden:
            # honest footage: zombies burn in daylight, so Gary is gone after a cut to dawn or day
            s = _shot_at(self.shots, t)
            if s["subject"] != "zombie" and s["time"] in ("dawn", "day") and s["weather"] != "rain":
                hidden = True
        if hidden:
            return {"show": False, "loc": (0.0, -50.0, 0.0), "yaw": 0.0, "pose": {}, "phase": 0.0, "stride": 0.0}
        z = 0.0
        if action == "hop":
            z = 1.05 * abs(math.sin(math.pi * 1.7 * t))
        moving = action in ("walk", "run", "hop") and (who != "creeper")
        stride = {"walk": 0.7, "run": 1.0, "hop": 0.35}.get(action, 0.0) if moving else 0.0
        phase = dist * (2.6 if action != "run" else 1.9)
        head_yaw = 0.0
        if action == "look":
            head_yaw = 0.65 * math.sin(t * 1.6)
        elif action == "idle":
            head_yaw = 0.18 * math.sin(t * 0.7 + (1.0 if who == "zombie" else 0.0))
        pose = {"head": (0.04 * math.sin(t * 1.3), head_yaw)}
        if action == "wave" and who == "steve":
            # arm out to the side and up (a roll), not forward across the face
            pose["arm_r"] = (0.0, 0.0, 2.1 + 0.4 * math.sin(t * 9.0))
        yaw = 0.0 if who == "creeper" else math.pi                 # mobs face -Y; the path runs to +Y
        lean = 0.12 if action == "run" else 0.0
        return {"show": True, "loc": (x, y, z), "yaw": yaw, "pose": pose, "phase": phase, "stride": stride,
                "lean": lean, "action": action}

    # ------------------------------------------------------------ the camera
    def subject_point(self, s, t):
        who = s["subject"]
        if who == "none":
            a = self.actor("steve", t)
            x, y, _ = a["loc"]
            return (x, y + 12.0, 0.0)
        a = self.actor(who, t)
        if not a["show"]:
            a = self.actor("steve", t)
        return a["loc"]

    CLEAR = 2.2      # metres the camera keeps from any character it is not filming

    def camera(self, t):
        """(camera position, look-at point, lens). The camera never stands in another character: in a long
        shot the one it films may stop while the other walks on, right up to the camera."""
        pos, look, lens = self._camera_at(t)
        s = _shot_at(self.shots, t)
        filmed = s["subject"] if s["subject"] != "none" and self.actor(s["subject"], t)["show"] else "steve"
        if s["subject"] == "none":
            filmed = None
        x, y, z = pos
        if z < 2.6:                                                # a high camera is above everyone
            for who in ("steve", "zombie", "creeper"):
                if who == filmed:
                    continue
                a = self.actor(who, t)
                if not a["show"]:
                    continue
                dx, dy = x - a["loc"][0], y - a["loc"][1]
                d = math.hypot(dx, dy)
                if d < self.CLEAR:
                    if d < 1e-6:
                        dx, dy, d = 1.0, 0.0, 1.0
                    k = (self.CLEAR - d) / d                       # pushed out to the edge, smoothly: no jump
                    x, y = x + dx * k, y + dy * k
        return (x, y, z), look, lens

    # radians a second the camera circles what it films, so no shot ever holds still (a still camera on an
    # idle character at night is a frozen picture to QC). Close cameras turn faster: they are nearer.
    # (orbit turns the same way as its own move, which runs clockwise: a drift the other way would cancel it)
    DRIFT = {"close": 0.05, "over_shoulder": 0.045, "low": 0.03, "orbit": -0.03}
    DRIFT_DEFAULT = 0.018

    def _camera_at(self, t):
        pos, look, lens = self._camera_base(t)
        s = _shot_at(self.shots, t)
        px, py, _ = self.subject_point(s, t)
        side = 1.0 if rnd(self.seed * 13 + int(s["start"] * 10)) > 0.5 else -1.0
        a = side * self.DRIFT.get(s["camera"], self.DRIFT_DEFAULT) * max(0.0, t - s["start"])
        dx, dy = pos[0] - px, pos[1] - py
        ca, sa = math.cos(a), math.sin(a)
        return (px + dx * ca - dy * sa, py + dx * sa + dy * ca, pos[2]), look, lens

    def _camera_base(self, t):
        s = _shot_at(self.shots, t)
        length = max(0.5, s["end"] - s["start"])
        u = clamp((t - s["start"]) / length)
        e = 0.8 * smooth(u) + 0.2 * u                             # eased, but never quite still at the ends
        px, py, pz = self.subject_point(s, t)
        pz = 0.0                                                   # do not bob the camera with a hop
        side = 1.0 if rnd(self.seed * 13 + int(s["start"] * 10)) > 0.5 else -1.0
        cam = s["camera"]
        if s["subject"] == "none":
            return (px - 6 * side, py - 15 + 3 * e, 7.5 - e), (px, py + 8, 2.0), 30
        if cam == "wide":
            return (px + 9 * side, py - 9 + 2 * e, 10.5 - 1.0 * e), (px, py + 3, 1.0), 30
        if cam == "orbit":
            a = math.radians(55) * side + (0.55 * side) * e
            r = 6.2
            return (px + r * math.sin(a), py + r * math.cos(a), 2.3), (px, py, 1.25), 32
        if cam == "push_in":
            d = lerp(9.5, 3.6, e)
            return (px + 0.18 * d * side, py + d, 1.5 + 0.06 * d), (px, py, 1.45), 32
        if cam == "pull_out":
            d = lerp(3.4, 10.5, e)
            return (px + 0.2 * d * side, py + d, 1.6 + 0.3 * d), (px, py, 1.3), 30
        if cam == "track":
            return (px + 5.2 * side, py + 1.2 + 1.5 * e, 1.7), (px, py + 1.0, 1.2), 32
        if cam == "low":
            # a slow, steady drift (linear, not eased): a long shot (Phase 8) must not stand still at its end
            return (px + (1.8 + 0.5 * u) * side, py + 3.8 + 0.4 * u, 0.35 + 0.2 * u), (px, py, 1.75), 26
        if cam == "close":
            return (px + 0.7 * side, py + 2.3 - 0.3 * e, 1.65), (px, py, 1.55), 38
        if cam == "over_shoulder":
            return (px + 0.95 * side, py - 3.1, 2.25), (px - 0.4 * side, py + 8.0, 1.25), 30
        if cam == "top":
            ts = t - s["start"]                                    # straight down: circling barely moves it, so it slides
            return (px + 0.6 + 0.06 * ts * side, py + 0.3 + 0.04 * ts, 15.0 - 3.0 * e), (px, py, 0.0), 32
        return (px + 6, py + 6, 3), (px, py, 1.2), 30

    def hero(self, kind):
        """(t, camera position, look-at point, lens) for the thumbnail (wide) or cover (tall)."""
        h = self.tl["hero"]
        t = float(h["t"])
        s = _shot_at(self.shots, t)
        px, py, _ = self.subject_point(s, t)
        cam = (px + 2.6, py + 4.3, 1.95)
        target = [px, py, 1.25]
        if kind == "wide":                                        # subject on the right, room for words on the left
            fx, fy = px - cam[0], py - cam[1]
            n = math.hypot(fx, fy) or 1.0
            right = (fy / n, -fx / n)
            target[0] -= 1.35 * right[0]
            target[1] -= 1.35 * right[1]
            return t, cam, tuple(target), 32
        return t, (px + 2.2, py + 4.6, 1.6), (px, py, 1.75), 30

    def events(self):
        """Footsteps while someone walks on screen (the sound stage adds them to the cues)."""
        out, last = [], -1.0
        for s in self.shots:
            if s["subject"] not in ("steve", "zombie") or s["action"] not in ("walk", "run"):
                continue
            gap = 0.46 if s["action"] == "walk" else 0.3
            t = max(s["start"] + 0.1, last + gap)
            while t < s["end"] - 0.05:
                out.append({"t": round(t, 3), "type": "step", "pitch": round(0.3 + 0.4 * rnd(int(t * 100)), 3)})
                last = t
                t += gap
        return out
