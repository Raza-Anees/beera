"""Quality check: listen to the final mix (narration + music + sound effects) with faster-whisper
and compare what is heard with the script, using the same word matching as the voice stage.

job.json:
  audio       a mono 24 kHz WAV of the final video's sound
  sentences   [{"i", "text", "start", "end"}] from 02-voice/voice.json
  hint        words whisper should expect (names in the story)
  model       faster-whisper model, e.g. "small.en"
"""
import soundfile as sf

from sidecar import StepError, package_version, progress, run, say
from voice import SR, listen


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
    _, check = listen(model, job.get("hint", ""), sentences, audio)
    say(f"[qc] heard {check['matched']}/{check['scriptWords']} words in the final mix ({check['matchRatio']:.1%})")
    for pr in check["problems"][:12]:
        say(f"[qc]   line {pr['line'] + 1}: expected '{pr['expected']}' but heard '{pr['heard']}'")
    progress(1.0, "done")
    return {"match": check["matchRatio"], "problems": check["problems"][:20],
            "versions": {"faster_whisper": package_version("faster-whisper"), "whisper_model": model_name}}


if __name__ == "__main__":
    run(main)
