"""Sound stage: a music bed and sound effects, made from scratch with numpy.

Ported from mc-shorts scripts/sound.py. Nothing comes from the game's own audio, so there is
no Content ID risk and no licence to track beyond "made by Beera".

job.json:
  duration   video length in seconds
  mood       warm | tense
  lift       when the music opens up for the ending (seconds)
  events     [{"t": seconds, "type": "step", "pitch": 0..1, "len": seconds}]
Writes music.wav and sfx.wav (48 kHz stereo) in the stage folder.
"""
import numpy as np
import soundfile as sf

from sidecar import progress, run, say

SR = 48000
NAMES = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}


def note(name):
    return 440.0 * 2 ** ((NAMES[name[:-1]] + 12 * (int(name[-1]) + 1) - 69) / 12)


# ------------------------------------------------------------------ building blocks
def tone(freq_from, freq_to, dur, decay, vibrato=0.0, harmonics=(1.0,)):
    t = np.arange(int(dur * SR)) / SR
    f = freq_from * (freq_to / freq_from) ** (t / dur)
    if vibrato:
        f = f * (1.0 + vibrato * np.sin(2 * np.pi * 7.0 * t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    wave = sum(a * np.sin(ph * (k + 1)) for k, a in enumerate(harmonics))
    return wave * np.exp(-t * decay) * np.clip(t / 0.004, 0, 1) * np.clip((dur - t) / 0.01, 0, 1)


def noise(dur, center, width, seed):
    """Noise in a band around `center` Hz (width in octaves-ish)."""
    n = int(dur * SR)
    rng = np.random.default_rng(seed)
    spec = np.fft.rfft(rng.standard_normal(n))
    freqs = np.fft.rfftfreq(n, 1 / SR)
    spec *= np.exp(-((np.log(np.maximum(freqs, 1.0) / center)) ** 2) / width)
    out = np.fft.irfft(spec, n)
    return out / (np.max(np.abs(out)) + 1e-9)


def thud(freq, dur, noise_amt, seed):
    t = np.arange(int(dur * SR)) / SR
    rng = np.random.default_rng(seed)
    body = np.sin(2 * np.pi * freq * t * (1.0 - 0.35 * t / dur)) * np.exp(-t * 5.4 / dur)
    crack = rng.standard_normal(len(t)) * np.exp(-t * 60.0) * noise_amt
    return body + crack


def bell(name, dur=2.0, decay=2.4):
    f = note(name)
    return tone(f, f, dur, decay) + 0.3 * tone(f * 2.01, f * 2.01, dur, decay * 1.6)


def mix(*sounds):
    """Add sounds of different lengths, all starting together."""
    out = np.zeros(max(len(s) for s in sounds))
    for s in sounds:
        out[: len(s)] += s
    return out


def swell(dur):
    x = np.linspace(0, 1, int(dur * SR))
    return np.sin(np.pi * x) ** 1.5


def place(buf, t, sound, gain=1.0, pan=0.0):
    i = int(t * SR)
    if i >= len(buf) or i < 0:
        return
    sound = sound[: len(buf) - i]
    buf[i:i + len(sound), 0] += sound * gain * (1.0 - 0.4 * max(0.0, pan))
    buf[i:i + len(sound), 1] += sound * gain * (1.0 + 0.4 * min(0.0, pan))


# ------------------------------------------------------------------ music
def pad(dur, chords, final, t_final, length=6.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    out = np.zeros((n, 2))
    k, start = 0, 0.0
    while start < dur:
        is_final = start >= t_final - 0.05
        end = dur if is_final else min(start + length, t_final)
        if end - start < 1.0:
            is_final, end = True, dur
        names = final if is_final else chords[k % len(chords)]
        env = np.clip((t - start) / 1.8, 0, 1) * np.clip((end + 1.6 - t) / 1.6, 0, 1)
        env[t < start] = 0
        for j, nm in enumerate(names):
            f = note(nm)
            for ch, det in ((0, 1.0015), (1, 0.9985)):
                ph = 2 * np.pi * f * det * t + j
                wave = np.sin(ph) + 0.28 * np.sin(2 * ph) + 0.08 * np.sin(3 * ph)
                trem = 1.0 + 0.18 * np.sin(2 * np.pi * (0.11 + 0.03 * j) * t + ch)
                out[:, ch] += wave * trem * env / len(names) * (1.25 if is_final else 1.0)
        if is_final:
            break
        start = end
        k += 1
    return out


def music_warm(dur, lift):
    chords = [["D3", "A3", "E4", "F#4"], ["B2", "A3", "D4", "F#4"], ["G2", "B3", "D4", "F#4"], ["A2", "A3", "D4", "E4"]]
    out = pad(dur, chords, ["D3", "A3", "D4", "F#4", "A4", "D5"], lift) * 0.55
    steps = ["D5", "F#5", "A5", "F#5", "B4", "D5", "F#5", "D5", "G4", "B4", "D5", "B4", "A4", "D5", "E5", "D5"]
    t, k = 1.0, 0
    while t < dur - 1.0:                                   # a slow music-box line on top
        nm = steps[k % len(steps)]
        place(out, t, bell(nm, 1.4, 3.2), 0.085 if t < lift else 0.13, 0.5 if k % 2 else -0.5)
        t += 0.75
        k += 1
    return out


def music_tense(dur, lift):
    chords = [["D3", "A3", "D4", "F4"], ["A#2", "F3", "D4", "F4"], ["G2", "G3", "A#3", "D4"], ["A2", "A3", "C#4", "E4"]]
    out = pad(dur, chords, ["D3", "A3", "D4", "F#4", "A4", "D5"], lift, length=5.0) * 0.5
    t, k = 0.6, 0
    while t < lift - 0.1:                                  # a pulse that gets faster and louder until he is safe
        prog = t / lift
        f = note(["D2", "D2", "D2", "F2", "D2", "D2", "A1", "C2"][k % 8])
        pulse = tone(f, f, 0.2, 11.0, harmonics=(1.0, 0.5, 0.33, 0.2))
        place(out, t, pulse, 0.16 + 0.2 * prog)
        if k % 2 == 1:
            place(out, t, noise(0.05, 6000, 0.4, k) * np.exp(-np.arange(int(0.05 * SR)) / (0.012 * SR)), 0.03 + 0.05 * prog)
        t += 0.5 - 0.2 * prog
        k += 1
    return out


# ------------------------------------------------------------------ effects
def effect(e, mood):
    """(sound, gain) for one cue."""
    kind = e["type"]
    p = float(e.get("pitch", 0.5))
    seed = int(e["t"] * 1000)
    ln = float(e.get("len", 1.0))
    if kind == "place":
        return mix(thud(150 + 40 * p, 0.12, 0.5, seed), 0.3 * tone(900, 500, 0.05, 40)), 0.5
    if kind == "thud":
        return thud(70, 0.3, 0.6, seed), 0.7
    if kind == "dig":                      # one hit while breaking a block (mc_play)
        return mix(thud(110 + 50 * p, 0.07, 0.8, seed), 0.5 * noise(0.07, 1800, 1.0, seed) * np.exp(-np.arange(int(0.07 * SR)) / (0.02 * SR))), 0.32
    if kind == "break":                    # the block gives way
        return mix(thud(90, 0.16, 0.9, seed), 0.6 * noise(0.16, 1400, 1.4, seed) * np.exp(-np.arange(int(0.16 * SR)) / (0.05 * SR))), 0.55
    if kind == "hit":                      # a sword strikes a mob (mc_play fight)
        return mix(thud(140 + 60 * p, 0.09, 0.9, seed), 0.7 * noise(0.09, 2600, 1.2, seed) * np.exp(-np.arange(int(0.09 * SR)) / (0.025 * SR))), 0.6
    if kind == "hurt":                     # the player is hit: a dull thump and a short grunt
        return mix(thud(80, 0.2, 0.9, seed), 0.6 * tone(220, 150, 0.16, 12, harmonics=(1.0, 0.5, 0.3))), 0.6
    if kind == "eat":                      # one bite of the eating sound: a short crunch
        return 0.8 * noise(0.07, 1500 + 900 * p, 1.4, seed) * np.exp(-np.arange(int(0.07 * SR)) / (0.02 * SR)), 0.34
    if kind == "door":                     # a wooden door swings: a creak, then the knock of the frame
        return mix(tone(260 + 120 * p, 200 + 90 * p, 0.22, 7, vibrato=0.06, harmonics=(1.0, 0.6, 0.4)) * 0.6, thud(95, 0.12, 0.7, seed)), 0.45
    if kind == "poof":                     # a mob goes up in smoke
        w = noise(0.35, 1100, 1.0, seed)
        return w * np.exp(-np.arange(len(w)) / (0.09 * SR)), 0.4
    if kind == "step" or kind == "hop":
        return thud(120 + 60 * p, 0.1, 0.25, seed), 0.4
    if kind == "leaf":
        return tone(340 + 120 * p, 520 + 120 * p, 0.06, 30) + 0.4 * noise(0.06, 4000, 0.5, seed) * np.exp(-np.arange(int(0.06 * SR)) / (0.015 * SR)), 0.28
    if kind == "plop":
        return tone(500 * (1 + 0.6 * p), 820 * (1 + 0.6 * p), 0.08, 25), 0.35
    if kind == "bubble":
        return tone(500 + 400 * p, (500 + 400 * p) * 1.6, 0.07, 20), 0.22
    if kind == "grow":
        return tone(300, 700, 0.3, 6) + 0.5 * tone(450, 1050, 0.3, 6), 0.4
    if kind == "glass":
        return tone(2100, 2100, 0.25, 14) + 0.4 * tone(3150, 3150, 0.25, 18), 0.3
    if kind == "flame":
        return thud(90, 0.3, 0.2, seed) + 0.5 * noise(0.3, 500, 1.0, seed) * np.exp(-np.arange(int(0.3 * SR)) / (0.08 * SR)), 0.5
    if kind == "tick":
        return tone(1800, 1800, 0.03, 60), 0.3
    if kind == "tock":
        return tone(1100, 1000, 0.04, 50), 0.16
    if kind == "count":
        return tone(660 * (1 + 0.25 * p), 660 * (1 + 0.25 * p), 0.14, 10, harmonics=(1.0, 0.3)), 0.45
    if kind == "blink":
        s = np.concatenate([tone(1500, 1500, 0.05, 40), np.zeros(int(0.07 * SR)), tone(1500, 1500, 0.05, 40)])
        return s, 0.3
    if kind == "whoosh":
        w = noise(ln, 700, 1.2, seed)
        return w * np.sin(np.pi * np.linspace(0, 1, len(w))) ** 1.5, 0.3
    if kind == "rain":
        x = np.arange(int(ln * SR)) / SR
        return noise(ln, 3500, 1.0, seed) * np.clip(x / 0.5, 0, 1) * np.clip((ln - x) / 0.9, 0, 1), 0.2
    if kind == "sizzle":
        x = np.arange(int(ln * SR)) / SR
        crackle = 0.6 + 0.4 * np.abs(noise(ln, 18, 1.5, seed + 1))
        return noise(ln, 5500, 0.6, seed) * crackle * np.clip(x / 0.15, 0, 1) * np.clip((ln - x) / 0.25, 0, 1), 0.3
    if kind == "riser":
        x = np.linspace(0, 1, int(ln * SR))
        both = mix(tone(180, 1100, ln, 0.0) * 0.5, noise(ln, 2500, 1.2, seed) * 0.5)
        return both * np.linspace(0, 1, len(both)) ** 2, 0.4
    if kind == "splash":
        return mix(noise(0.5, 1400, 1.1, seed) * np.exp(-np.arange(int(0.5 * SR)) / (0.14 * SR)), 0.5 * tone(300, 120, 0.2, 10)), 0.5
    if kind == "groan":
        f0 = 96 * (1 + 0.1 * p)
        g = tone(f0, f0 * 0.74, 0.85, 1.6, vibrato=0.035, harmonics=(1.0, 0.7, 0.55, 0.3, 0.2, 0.1))
        return g * swell(0.85) ** 0.5, 0.42
    if kind == "sting":
        return tone(98, 98, 1.0, 3.0, harmonics=(1.0, 0.4, 0.2)) + 0.7 * tone(104, 104, 1.0, 3.0, harmonics=(1.0, 0.4)), 0.5
    if kind == "safe":
        return mix(*[bell(nm, 2.2, 2.0) for nm in ("D5", "F#5", "A5")], thud(60, 0.4, 0.3, seed)), 0.4
    if kind == "sunrise" and mood == "tense":
        stab = sum(tone(note(nm), note(nm), 1.6, 2.2, harmonics=(1.0, 0.5, 0.33, 0.25, 0.2)) for nm in ("D3", "A3", "D4", "F4"))
        crash = noise(1.6, 7000, 0.8, seed) * np.exp(-np.arange(int(1.6 * SR)) / (0.4 * SR))
        return mix(stab * 0.5, crash * 0.5), 0.6
    if kind in ("sunrise", "chime"):
        names = ["D5", "F#5", "A5", "D6", "F#6"] if kind == "sunrise" else ["A5", "D6", "F#6"]
        total = int((2.4 + 0.13 * len(names)) * SR)
        s = np.zeros(total)
        for j, nm in enumerate(names):
            b = bell(nm, 2.2, 2.2)
            i = int(0.13 * j * SR)
            s[i:i + len(b)] += b[: total - i]
        return s, 0.3
    return None, 0.0


def main(job):
    out_dir = job["_dir"]
    dur = float(job["duration"])
    n = int(dur * SR)
    mood = job.get("mood", "warm")
    lift = float(job.get("lift", dur - 6))

    progress(0.1, "music")
    music = (music_tense if mood == "tense" else music_warm)(dur, lift)
    music /= np.max(np.abs(music))
    fade = np.clip(np.arange(n) / (0.8 * SR), 0, 1) * np.clip((n - np.arange(n)) / (0.6 * SR), 0, 1)
    music *= fade[:, None] * 0.5

    progress(0.6, "sound effects")
    events = list(job.get("events", []))
    steps = 0
    if job.get("timeline") and job.get("template"):
        # footsteps where the template has someone walking on screen
        import importlib
        import json
        import pathlib
        import sys
        sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "blender" / "templates"))
        logic = importlib.import_module(job["template"] + "_logic")
        tl = json.loads(pathlib.Path(job["timeline"]).read_text(encoding="utf-8-sig"))
        extra = logic.Story(tl).events()
        steps = len(extra)
        events += extra
    sfx = np.zeros((n, 2))
    used, skipped = 0, set()
    for k, e in enumerate(sorted(events, key=lambda e: e["t"])):
        sound, gain = effect(e, mood)
        if sound is None:
            skipped.add(e["type"])
            continue
        place(sfx, e["t"], sound, gain, pan=0.35 if k % 2 else -0.35)
        used += 1
    sfx /= max(1.0, np.max(np.abs(sfx)) / 0.9)

    sf.write(out_dir / "music.wav", music.astype(np.float32), SR, subtype="PCM_16")
    sf.write(out_dir / "sfx.wav", sfx.astype(np.float32), SR, subtype="PCM_16")

    def db(x):
        return float(20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9))
    say(f"[sound] music.wav {db(music):.1f} dB RMS ({mood}), sfx.wav {db(sfx):.1f} dB RMS, {used} cues placed"
        + (f", no sound for: {', '.join(sorted(skipped))}" if skipped else ""))
    progress(1.0, "done")
    return {"music": "music.wav", "sfx": "sfx.wav", "cues": used, "footsteps": steps, "skipped": sorted(skipped),
            "music_db": round(db(music), 1), "sfx_db": round(db(sfx), 1)}


if __name__ == "__main__":
    run(main)