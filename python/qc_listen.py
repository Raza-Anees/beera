"""Quality check: listen to the final mix (narration + music + sound effects) with faster-whisper
and compare what is heard with the script, using the same word matching as the voice stage.

job.json:
  audio       a mono 24 kHz WAV of the final video's sound
  sentences   [{"i", "text", "start", "end"}] from 02-voice/voice.json
  hint        words whisper should expect (names in the story)
  model       faster-whisper model, e.g. "small.en"
"""
import difflib

import soundfile as sf

from sidecar import StepError, package_version, progress, run, say
from voice import SR, listen, norm, to_16k


def listen_text(model, hint, sentences, audio):
    """The same match without word timing. faster-whisper's word alignment can crash on some
    audio (IndexError in find_alignment, a known bug); the check only needs the words, not their times."""
    segments, _ = model.transcribe(to_16k(audio), language="en", beam_size=5, word_timestamps=False,
                                   condition_on_previous_text=False, initial_prompt=hint)
    heard = [norm(t) for seg in segments for t in seg.text.split() if norm(t)]
    words = [(norm(t), t, s["i"]) for s in sentences for t in s["text"].split() if norm(t)]
    sm = difflib.SequenceMatcher(a=[w[0] for w in words], b=heard, autojunk=False)
    matched, problems = 0, []
    for tag, a0, a1, b0, b1 in sm.get_opcodes():
        if tag == "equal":
            matched += a1 - a0
            continue
        line = words[a0][2] if a0 < len(words) else words[-1][2]
        problems.append({"line": line, "expected": " ".join(w[1] for w in words[a0:a1]), "heard": " ".join(heard[b0:b1]), "at": None})
    n = len(words)
    return {"matched": matched, "scriptWords": n, "matchRatio": matched / n if n else 0.0, "problems": problems}


def main(job):
    audio, sr = sf.read(job["audio"], dtype="float32")
    if sr != SR:
        raise StepError("bad_input", f"the mix must be {SR} Hz, it is {sr} Hz")
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    sentences = job["sentences"]
    if not sentences:
        raise StepError("bad_input", "voice.json has no sentences")
    progress(0.1, "loading whisper")
    from faster_whisper import WhisperModel
    model_name = job.get("model", "small.en")
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    progress(0.3, "listening to the final mix")
    try:
        _, check = listen(model, job.get("hint", ""), sentences, audio)
    except IndexError as e:
        say(f"[qc] word timing failed in faster-whisper ({e}); listening again without word timing")
        check = listen_text(model, job.get("hint", ""), sentences, audio)
    say(f"[qc] heard {check['matched']}/{check['scriptWords']} words in the final mix ({check['matchRatio']:.1%})")
    for pr in check["problems"][:12]:
        say(f"[qc]   line {pr['line'] + 1}: expected '{pr['expected']}' but heard '{pr['heard']}'")
    progress(1.0, "done")
    return {"match": check["matchRatio"], "problems": check["problems"][:20],
            "versions": {"faster_whisper": package_version("faster-whisper"), "whisper_model": model_name}}


if __name__ == "__main__":
    run(main)
