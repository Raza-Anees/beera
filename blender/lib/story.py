"""Small timing helpers shared by the scene templates. Pure Python, no Blender. Ported from mc-shorts."""
import math
import re


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


def smooth(v):
    v = clamp(v)
    return v * v * (3.0 - 2.0 * v)


def lerp(a, b, k):
    return a + (b - a) * k


def lerp3(a, b, k):
    return tuple(a[i] + (b[i] - a[i]) * k for i in range(3))


def norm_word(w):
    return re.sub(r"[^a-z0-9']", "", w.lower().replace("’", "'"))


def knots(points, t, ease=False, step=False):
    """Value at time t on a list of (time, value) points. Values can be numbers or 3-tuples."""
    if t <= points[0][0]:
        return points[0][1]
    if t >= points[-1][0]:
        return points[-1][1]
    for (t0, v0), (t1, v1) in zip(points, points[1:]):
        if t0 <= t <= t1:
            if step:
                return v0
            k = (t - t0) / (t1 - t0) if t1 > t0 else 1.0
            if ease:
                k = smooth(k)
            if isinstance(v0, (tuple, list)):
                return lerp3(v0, v1, k)
            return lerp(v0, v1, k)
    return points[-1][1]


def bump(t, start, peak, hold, end):
    """0 -> 1 between start and peak, stays 1 until hold, back to 0 by end."""
    if t <= start or t >= end:
        return 0.0
    if t < peak:
        return smooth((t - start) / (peak - start))
    if t <= hold:
        return 1.0
    return 1.0 - smooth((t - hold) / (end - hold))


class Timeline:
    """Narration timing: when each beat and each word happens."""

    def __init__(self, cfg, sentences, words):
        self.fps = int(cfg["fps"])
        self.duration = float(cfg["durationSeconds"])
        self.frames = int(round(self.duration * self.fps))
        self.sentences = sentences
        self.words = words

    def start(self, i):
        return float(self.sentences[i]["start"])

    def end(self, i):
        return float(self.sentences[i]["end"])

    def next(self, i):
        """When beat i hands over to the next one."""
        return self.start(i + 1) if i + 1 < len(self.sentences) else self.duration

    def length(self, i):
        return self.next(i) - self.start(i)

    def word(self, i, token, nth=0, default=None):
        """Start time of the nth word matching token in beat i."""
        token = norm_word(token)
        hits = [w for w in self.words if w["si"] == i and norm_word(w["text"]) == token]
        if len(hits) > nth:
            return float(hits[nth]["start"])
        if default is not None:
            return default
        return self.start(i) + 0.5 * (self.end(i) - self.start(i))


def rnd(seed):
    """Deterministic 0..1 number from an integer."""
    x = math.sin(seed * 127.1 + 311.7) * 43758.5453
    return x - math.floor(x)
