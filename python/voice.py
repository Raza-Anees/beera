"""Voice stage: speak every beat with Kokoro, check it with faster-whisper, and time each word.

Ported from mc-shorts scripts/tts.py and scripts/align.py. Lines whisper did not hear
correctly are spoken again, once, a little slower; the stage fails if the whole script is
still under the minimum match.

job.json:
  beats         [{"text", "label"}]
  voice, speed  Kokoro voice name and starting speed
  duration      video length in seconds; lead, tail: seconds before the first word / after the last
  whisper       {"model": "small.en", "hint": "..."}
  min_match     0.90
Writes narration.wav (24 kHz) and voice.json (sentences, words, check) in the stage folder.
"""
import difflib

import numpy as np
import soundfile as sf

from sidecar import StepError, package_version, progress, run, say, write_json
from story import norm_word

ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()


def spell(n):
    """41 -> "fortyone", the way norm_word writes "forty-one" (whisper writes numbers as digits)."""
    if n < 20:
        return ONES[n]
    if n < 100:
        return TENS[n // 10] + (ONES[n % 10] if n % 10 else "")
    if n < 1000:
        return ONES[n // 100] + "hundred" + (spell(n % 100) if n % 100 else "")
    if n < 10000:
        return spell(n // 1000) + "thousand" + (spell(n % 1000) if n % 1000 else "")
    return str(n)


def norm(w):
    n = norm_word(w)
    return spell(int(n)) if n.isdigit() and len(n) <= 4 else n

SR = 24000
MIN_GAP, MAX_GAP = 0.30, 0.95
MAX_SPEED = 1.3


def trim(a, thresh=0.012, pad=0.03):
    idx = np.where(np.abs(a) > thresh)[0]
    if len(idx) == 0:
        return a
    lo = max(0, idx[0] - int(pad * SR))
    hi = min(len(a), idx[-1] + int(pad * SR))
    return a[lo:hi]


def make_pipe(voice="am_liam"):
    """Kokoro's pipeline for the voice's language: the first letter of its name (a: American, b: British)."""
    from kokoro import KPipeline
    lang = voice[0] if voice[:1] in ("a", "b") else "a"
    try:
        return KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M")
    except TypeError:
        return KPipeline(lang_code=lang)


def speak(pipe, text, voice, speed):
    parts = []
    for result in pipe(text, voice=voice, speed=speed, split_pattern=r"\n+"):
        audio = result.audio if hasattr(result, "audio") else result[2]
        if hasattr(audio, "detach"):
            audio = audio.detach().cpu().numpy()
        parts.append(np.asarray(audio, dtype=np.float32).reshape(-1))
    if not parts:
        raise StepError("tool_failed", f"the voice made no sound for: {text!r}")
    return trim(np.concatenate(parts))


def lay_out(clips, texts, duration, lead, tail):
    """Place the clips with even gaps so the last word ends `tail` seconds before the end."""
    room = duration - lead - tail
    speech = sum(len(c) for c in clips) / SR
    gap = (room - speech) / max(1, len(clips) - 1)
    gap = max(MIN_GAP, min(MAX_GAP, gap))
    total = int(round(duration * SR))
    out = np.zeros(total, dtype=np.float32)
    sentences, cursor = [], int(lead * SR)
    for i, clip in enumerate(clips):
        end = min(total, cursor + len(clip))
        out[cursor:end] = clip[: end - cursor]
        sentences.append({"i": i, "text": texts[i], "start": round(cursor / SR, 4), "end": round(end / SR, 4)})
        cursor = end + int(gap * SR)
    peak = float(np.max(np.abs(out))) or 1.0
    return out / peak * 0.89, sentences, gap                # about -1 dBFS peak


def to_16k(audio):
    n = int(round(len(audio) * 16000 / SR))
    return np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype("float32")


def listen(model, hint, sent, audio):
    segments, _ = model.transcribe(
        to_16k(audio), language="en", beam_size=5, word_timestamps=True,
        condition_on_previous_text=False, initial_prompt=hint)
    heard = []
    last_end = sent[-1]["end"] + 0.5                       # whisper can invent a word in trailing silence
    for seg in segments:
        for w in seg.words or []:
            if norm(w.word) and float(w.start) < last_end:          # numbers count as their words
                heard.append({"text": w.word.strip(), "n": norm(w.word), "start": float(w.start), "end": float(w.end)})

    words = []
    for s in sent:
        for tok in s["text"].split():
            if norm(tok):
                words.append({"text": tok, "n": norm(tok), "si": s["i"], "start": None, "end": None, "ok": False})

    sm = difflib.SequenceMatcher(a=[w["n"] for w in words], b=[h["n"] for h in heard], autojunk=False)
    problems = []
    for tag, a0, a1, b0, b1 in sm.get_opcodes():
        if tag == "equal":
            for k in range(a1 - a0):
                words[a0 + k].update(start=heard[b0 + k]["start"], end=heard[b0 + k]["end"], ok=True)
            continue
        exp = " ".join(w["text"] for w in words[a0:a1])
        got = " ".join(h["text"] for h in heard[b0:b1])
        at = heard[b0]["start"] if b0 < len(heard) else None
        line = words[a0]["si"] if a0 < len(words) else words[-1]["si"]
        problems.append({"line": line, "expected": exp, "heard": got, "at": at})
        if tag == "replace" and (a1 - a0) == (b1 - b0):
            for k in range(a1 - a0):                       # same count: keep whisper's timing
                words[a0 + k].update(start=heard[b0 + k]["start"], end=heard[b0 + k]["end"])

    # fill words whisper did not time, and keep each word inside its sentence
    for s in sent:
        idx = [i for i, w in enumerate(words) if w["si"] == s["i"]]
        lo, hi = s["start"], s["end"]
        for i in idx:
            w = words[i]
            if w["start"] is not None and not (lo - 0.25 <= w["start"] <= hi + 0.25):
                w["start"] = w["end"] = None
        k = 0
        while k < len(idx):
            if words[idx[k]]["start"] is not None:
                k += 1
                continue
            j = k
            while j < len(idx) and words[idx[j]]["start"] is None:
                j += 1
            t0 = words[idx[k - 1]]["end"] if k > 0 else lo
            t1 = words[idx[j]]["start"] if j < len(idx) else hi
            step = (t1 - t0) / (j - k)
            for m in range(k, j):
                words[idx[m]]["start"] = t0 + step * (m - k)
                words[idx[m]]["end"] = t0 + step * (m - k + 1)
            k = j
    prev = 0.0
    for w in words:
        w["start"] = round(max(prev, w["start"]), 3)
        w["end"] = round(max(w["start"] + 0.06, w["end"]), 3)
        prev = w["start"]

    matched = sum(1 for w in words if w["ok"])
    check = {"scriptWords": len(words), "heardWords": len(heard), "matched": matched,
             "matchRatio": round(matched / max(1, len(words)), 4), "problems": problems}
    return [{"text": w["text"], "start": w["start"], "end": w["end"], "si": w["si"]} for w in words], check


def main(job):
    out_dir = job["_dir"]
    beats = job["beats"]
    texts = [b["text"] for b in beats]
    voice = job.get("voice", "am_liam")
    speed = float(job.get("speed", 1.0))
    duration, lead, tail = float(job["duration"]), float(job["lead"]), float(job["tail"])
    min_match = float(job.get("min_match", 0.90))
    room = duration - lead - tail

    progress(0.02, "loading the voice")
    pipe = make_pipe(voice)
    speeds = [speed] * len(texts)
    clips = None
    for attempt in range(4):
        clips = []
        for i, t in enumerate(texts):
            progress(0.05 + 0.45 * i / len(texts), f"saying line {i + 1} of {len(texts)}")
            clips.append(speak(pipe, t, voice, speeds[i]))
        speech = sum(len(c) for c in clips) / SR
        need = speech + MIN_GAP * (len(clips) - 1)
        say(f"[voice] {voice} speed {speeds[0]:.3f}: {speech:.2f}s of speech, {room:.2f}s of room")
        if need <= room:
            break
        factor = need / room * 1.02                         # too long: speak a little faster
        speeds = [round(s * factor, 3) for s in speeds]
        if max(speeds) > MAX_SPEED:
            raise StepError("bad_input", f"the script is too long for {duration:.0f}s: it needs {need:.1f}s of speech "
                                         f"at normal speed. Cut about {int((need - room) * 2.75) + 1} words.")

    audio, sent, gap = lay_out(clips, texts, duration, lead, tail)
    progress(0.55, "loading whisper")
    from faster_whisper import WhisperModel
    whisper = job.get("whisper", {})
    model_name = whisper.get("model", "small.en")
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    hint = whisper.get("hint", "A short story set in Minecraft.")
    progress(0.65, "listening to the narration")
    words, check = listen(model, hint, sent, audio)

    redone = []
    bad_lines = sorted({p["line"] for p in check["problems"]})
    if bad_lines and check["matchRatio"] < 0.999:
        # say only the lines that were misheard again, a little slower, and keep the better take
        for i in bad_lines:
            progress(0.75, f"saying line {i + 1} again")
            speeds[i] = round(speeds[i] * 0.93, 3)
            clips[i] = speak(pipe, texts[i], voice, speeds[i])
        audio2, sent2, gap2 = lay_out(clips, texts, duration, lead, tail)
        words2, check2 = listen(model, hint, sent2, audio2)
        if check2["matchRatio"] >= check["matchRatio"] and sent2[-1]["end"] <= duration - tail + 0.3:
            audio, sent, gap, words, check = audio2, sent2, gap2, words2, check2
            redone = bad_lines
        say(f"[voice] said lines {', '.join(str(i + 1) for i in bad_lines)} again: "
            f"{check2['matchRatio']:.1%} heard ({'kept' if redone else 'kept the first take'})")

    sf.write(out_dir / "narration.wav", audio, SR, subtype="PCM_16")
    sent = [dict(s, label=beats[s["i"]].get("label")) for s in sent]
    result = {"voice": voice, "speeds": speeds, "gap": round(gap, 3), "sampleRate": SR,
              "sentences": sent, "words": words, "check": check, "redone_lines": redone,
              "versions": {"kokoro": package_version("kokoro"), "faster_whisper": package_version("faster-whisper"),
                           "whisper_model": model_name}}
    write_json(out_dir / "voice.json", result)
    say(f"[voice] {check['matched']}/{check['scriptWords']} words heard correctly ({check['matchRatio']:.1%}); "
        f"last word ends {sent[-1]['end']:.2f}s")
    for pr in check["problems"]:
        say(f"[voice]   line {pr['line'] + 1}: expected '{pr['expected']}' but heard '{pr['heard']}'")
    if check["matchRatio"] < min_match:
        raise StepError("qc_failed", f"only {check['matchRatio']:.1%} of the script was heard correctly "
                                     f"(needs {min_match:.0%}); see the lines in the log")
    progress(1.0, "done")
    return {"narration": "narration.wav", "voice_json": "voice.json", "match": check["matchRatio"],
            "last_word_end": sent[-1]["end"], "versions": result["versions"]}


if __name__ == "__main__":
    run(main)
