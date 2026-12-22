# Speech stage: (a) speech-to-text in the owner's language, (b) translation to English.
# Model: faster-whisper (MIT licence), runs on CPU. Usage: transcribe.py <audio> <lang>
import sys, os, json, math
from faster_whisper import WhisperModel
sys.stdout.reconfigure(encoding="utf-8")
path, lang = sys.argv[1], sys.argv[2]
model = WhisperModel(os.environ.get("WHISPER_MODEL", "base"), device="cpu", compute_type="int8")
segs, _ = model.transcribe(path, language=None if lang == 'auto' else lang, task="transcribe", beam_size=1)
segs = list(segs)
text = " ".join(s.text.strip() for s in segs).strip()
# confidence = average word probability, taken from the segments' log-probabilities
conf = math.exp(sum(s.avg_logprob for s in segs) / len(segs)) if segs else 0.0
eng = ""
# With a Groq key the LLM reads the original text, so the weak translation pass is skipped
if text and not os.environ.get("GROQ_API_KEY"):
    es, _ = model.transcribe(path, language=None if lang == 'auto' else lang, task="translate", beam_size=1)
    eng = " ".join(s.text.strip() for s in es).strip()
eng = eng or text
print(json.dumps({"transcript": text, "english": eng, "confidence": round(conf, 2)}, ensure_ascii=False))
