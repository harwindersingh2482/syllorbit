import json, sys, os
# Between two pieces of work the threads stay awake for a moment, as they did
# with Intel's OpenMP runtime. LLVM's lets them sleep at once, which costs speed.
os.environ.setdefault("KMP_BLOCKTIME", "200")
import faster_whisper
from faster_whisper import WhisperModel
from pathlib import Path
try:
    from faster_whisper.tokenizer import _LANGUAGE_CODES as WHISPER_LANGUAGES
except ImportError:  # pragma: no cover - older faster-whisper
    WHISPER_LANGUAGES = ("en", "es", "fr", "de", "hi", "ja", "zh", "pt", "it", "nl", "ko", "pa", "ur")
import gc
from model_catalog import MODEL_SPECS, install_model, is_model_cached, supported_models


# Whisper copies the style of the text it is prompted with. A short, well
# punctuated sentence makes it write sentence case with commas and full stops
# instead of one long unpunctuated run. faster-whisper only applies
# `initial_prompt` to the first 30-second window when
# condition_on_previous_text is off, so the primer travels in `hotwords`,
# which is prepended to every window.
STYLE_PRIMERS = {
    "en": "Hi, thanks for the update. I'll review the plan today, and we can discuss the next steps tomorrow. Does that work?",
    "hi": "नमस्ते, अपडेट के लिए धन्यवाद। मैं आज योजना देखूँगा, और हम कल अगले कदमों पर बात कर सकते हैं। ठीक है?",
    "pa": "ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ਅਪਡੇਟ ਲਈ ਧੰਨਵਾਦ। ਮੈਂ ਅੱਜ ਯੋਜਨਾ ਵੇਖਾਂਗਾ, ਅਤੇ ਅਸੀਂ ਕੱਲ੍ਹ ਅਗਲੇ ਕਦਮਾਂ ਬਾਰੇ ਗੱਲ ਕਰ ਸਕਦੇ ਹਾਂ। ਠੀਕ ਹੈ?",
}

# faster-whisper keeps only about 220 tokens of hotwords and silently cuts the
# rest, so vocabulary stops at a character budget instead of being truncated
# mid-term. The app sends the newest terms first.
VOCABULARY_BUDGET_CHARS = 600

# Phrases Whisper invents on silence or noise. They are dropped only when the
# model itself thinks the segment is probably not speech.
HALLUCINATIONS = {
    "thank you", "thank you.", "thanks for watching", "thanks for watching!", "thank you for watching",
    "thank you for watching.", "please subscribe", "subscribe to my channel", "you", "bye", "bye.",
}

SAMPLE_RATE = 16000
SHORT_CLIP_SECONDS = 20


def decoding_prompt(language, vocabulary):
    parts = []
    primer = STYLE_PRIMERS.get(language)
    if primer:
        parts.append(primer)
    terms = []
    used = 0
    for word in vocabulary:
        term = word.strip()
        if not term:
            continue
        if used + len(term) + 2 > VOCABULARY_BUDGET_CHARS:
            break
        terms.append(term)
        used += len(term) + 2
    if terms:
        parts.append(("Names and terms: " if primer else "") + ", ".join(terms) + ("." if primer else ""))
    return " ".join(parts) or None


def _normalise(text):
    return "".join(ch for ch in text.lower() if ch.isalnum() or ch == " ").split()


def is_primer_echo(piece):
    # On near-silent or very short audio Whisper can repeat its prompt; never
    # let the style primer leak into the user's text.
    words = _normalise(piece)
    # Six words keeps short real phrases such as "thanks for the update".
    if len(words) < 6:
        return False
    joined = " ".join(words)
    return any(joined in " ".join(_normalise(primer)) for primer in STYLE_PRIMERS.values())


def emit_progress(message):
    print(json.dumps({"progress": message}), file=sys.stderr, flush=True)


def _transcribe(audio_path, model_name, language, vocabulary, model_cache=None, request_id=None, preferred_languages=None):
    def progress(message):
        payload = {"progress": message}
        if request_id is not None:
            payload["id"] = request_id
        print(json.dumps(payload), file=sys.stderr, flush=True)

    if model_name not in MODEL_SPECS: raise ValueError("Unsupported model")
    if language != "auto" and language not in WHISPER_LANGUAGES: raise ValueError("Unsupported language")
    if not isinstance(vocabulary, list) or len(vocabulary) > 200 or any(not isinstance(word, str) or not word.strip() or len(word.strip()) > 80 for word in vocabulary): raise ValueError("Invalid custom vocabulary")
    if not os.path.isfile(audio_path) or os.path.getsize(audio_path) == 0: raise ValueError("Audio file is missing or empty")
    preferred_languages = [code for code in (preferred_languages or []) if isinstance(code, str) and code in WHISPER_LANGUAGES][:5]
    if not is_model_cached(model_root(), model_name):
        raise FileNotFoundError(f"The {model_name} model is not downloaded. Download it from Model settings first.")
    if model_cache is None:
        model_cache = {}
    if model_cache.get("model") is None or model_cache.get("name") != model_name:
        progress(f"Loading local {model_name} model")
        model_cache.pop("model", None)
        gc.collect()
        model, device = _load_model(model_name, allow_gpu=not model_cache.get("gpu_failed"))
        model_cache.update({"name": model_name, "model": model, "device": device})
    try:
        result = _decode(model_cache["model"], audio_path, language, vocabulary, preferred_languages, progress)
        return _with_device(result, model_cache)
    except Exception as exc:
        # A GPU can load the model but still fail on the first decode when the
        # CUDA libraries are missing. Retry once on the CPU and stay there.
        if model_cache.get("device") != "cuda" or not _is_gpu_error(exc):
            raise
        progress("GPU unavailable; transcribing on the CPU")
        model_cache.update({"gpu_failed": True, "model": None})
        gc.collect()
        model, device = _load_model(model_name, allow_gpu=False)
        model_cache.update({"name": model_name, "model": model, "device": device})
        return _with_device(_decode(model, audio_path, language, vocabulary, preferred_languages, progress), model_cache)


def _with_device(result, model_cache):
    # Lets the app show whether the graphics card or the processor did the work.
    if isinstance(result, dict):
        result["device"] = model_cache.get("device") or "cpu"
    return result


def _is_gpu_error(exc):
    message = str(exc).lower()
    return any(word in message for word in ("cuda", "cublas", "cudnn", "gpu", "out of memory"))


def _load_model(model_name, allow_gpu=True):
    """Load on an NVIDIA GPU when one is usable, otherwise on the CPU.

    Set HARVIONYX_DEVICE=cpu to force the CPU."""
    common = dict(download_root=str(model_root()), local_files_only=True)
    if allow_gpu and os.environ.get("HARVIONYX_DEVICE", "auto").lower() in ("auto", "cuda"):
        try:
            _add_cuda_dll_dirs()
            import ctranslate2
            if ctranslate2.get_cuda_device_count() > 0:
                return WhisperModel(model_name, device="cuda", compute_type="int8_float16", **common), "cuda"
        except Exception:
            pass
    threads = max(1, min(8, os.cpu_count() or 4))
    return WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads, **common), "cpu"


def _add_cuda_dll_dirs():
    """Make CUDA libraries findable on Windows. They come from the optional
    nvidia-cublas-cu12 / nvidia-cudnn-cu12 packages, or from a folder named
    in HARVIONYX_CUDA_DIR (for example a GPU pack next to the app)."""
    if not hasattr(os, "add_dll_directory"):
        return
    folders = [os.environ.get("HARVIONYX_CUDA_DIR", "")]
    for name in ("nvidia.cublas", "nvidia.cudnn"):
        try:
            module = __import__(name, fromlist=["__path__"])
            folders.extend(str(Path(item) / "bin") for item in module.__path__)
        except Exception:
            continue
    for folder in folders:
        if folder and os.path.isdir(folder):
            try:
                os.add_dll_directory(folder)
                os.environ["PATH"] = folder + os.pathsep + os.environ.get("PATH", "")
            except OSError:
                pass


def _pick_language(model, source, preferred_languages):
    """Detect the spoken language from several windows. When the user listed
    the languages they speak, choose the most likely of those only, so a
    short English clip is never transcribed as, say, Welsh."""
    if not hasattr(model, "detect_language") or isinstance(source, str):
        return None
    if getattr(getattr(model, "model", None), "is_multilingual", True) is False:
        return "en", 1.0
    detected, probability, all_probs = model.detect_language(audio=source, vad_filter=True, language_detection_segments=4)
    if preferred_languages:
        probs = dict(all_probs or [])
        best = max(preferred_languages, key=lambda code: probs.get(code, 0.0))
        total = sum(probs.get(code, 0.0) for code in preferred_languages) or 1.0
        return best, probs.get(best, 0.0) / total
    return detected, probability


def _decode(model, audio_path, language, vocabulary, preferred_languages, progress, use_primer=True):
    progress("Transcribing audio")
    source = audio_path
    try:
        # Decode once so language detection and transcription share the samples.
        source = faster_whisper.decode_audio(audio_path, sampling_rate=SAMPLE_RATE)
    except Exception:
        source = audio_path
    seconds = len(source) / SAMPLE_RATE if not isinstance(source, str) else None
    short_clip = seconds is not None and seconds <= SHORT_CLIP_SECONDS
    options = dict(
        beam_size=5,
        word_timestamps=True,
        vad_filter=True,
        # Short dictations use a gentler speech detector so soft first and
        # last words are not cut; long recordings keep the stricter one.
        vad_parameters={"threshold": 0.35, "min_silence_duration_ms": 1000, "speech_pad_ms": 500} if short_clip else {"min_silence_duration_ms": 700, "speech_pad_ms": 400},
        # Each window is decoded on its own so one misheard phrase cannot
        # cascade into repeated or invented text later in the recording.
        condition_on_previous_text=False,
    )
    detected_probability = None
    if language == "auto":
        picked = _pick_language(model, source, preferred_languages)
        if picked is not None:
            language, detected_probability = picked
    if language == "auto":
        # Fallback when the model cannot detect separately: detection happens
        # when transcribe() is called and segments decode only when iterated.
        # If the detected language has a style primer, decode again with it.
        segments, info = model.transcribe(source, language=None, hotwords=decoding_prompt("", vocabulary), language_detection_segments=4, **options)
        detected = getattr(info, "language", None)
        if detected in STYLE_PRIMERS:
            segments, info = model.transcribe(source, language=detected, hotwords=decoding_prompt(detected, vocabulary), **options)
    else:
        segments, info = model.transcribe(source, language=language, hotwords=decoding_prompt(language if use_primer else "", vocabulary), **options)
    duration = getattr(info, "duration", None)
    pieces = []
    timeline = []
    last_reported = -1
    for segment in segments:
        piece = segment.text.strip()
        if not piece or is_primer_echo(piece):
            continue
        no_speech = getattr(segment, "no_speech_prob", 0.0)
        if piece.lower() in HALLUCINATIONS and isinstance(no_speech, (int, float)) and no_speech > 0.3:
            continue
        pieces.append(piece)
        start = getattr(segment, "start", None)
        end = getattr(segment, "end", None)
        if isinstance(start, (int, float)) and isinstance(end, (int, float)):
            timeline.append({"start": round(float(start), 2), "end": round(float(end), 2), "text": piece})
            words = getattr(segment, "words", None)
            if words:
                timeline[-1]["words"] = [
                    {"word": w.word, "start": round(float(w.start), 3), "end": round(float(w.end), 3)}
                    for w in words if w.word and w.start is not None and w.end is not None
                ]
            if isinstance(duration, (int, float)) and duration > 0:
                percent = min(99, int(end / duration * 100))
                if percent >= last_reported + 10:
                    last_reported = percent
                    progress(f"Transcribing audio ({percent}%)")
    # A short partial echo may be genuine speech. Decode again without the
    # example sentence instead of deleting potentially genuine words.
    detected_language = getattr(info, "language", language)
    primer_words = set(_normalise(STYLE_PRIMERS.get(detected_language, "")))
    tail = _normalise(pieces[-1]) if pieces else []
    if use_primer and len(tail) >= 4 and all(word in primer_words for word in tail):
        return _decode(model, audio_path, detected_language, vocabulary, preferred_languages, progress, use_primer=False)
    text = " ".join(pieces).strip()
    probability = detected_probability if detected_probability is not None else info.language_probability
    return {"text": text, "language": info.language, "languageProbability": probability, "segments": timeline}


def serve(stdin=None, stdout=None, transcribe_fn=None):
    stdin = stdin or sys.stdin
    stdout = stdout or sys.stdout
    transcribe_fn = transcribe_fn or _transcribe
    model_cache = {}
    for line in stdin:
        request = {}
        try:
            request = json.loads(line)
            request_id = request.get("id")
            if not isinstance(request_id, str) or not request_id or len(request_id) > 100:
                raise ValueError("Invalid transcription request id")
            if transcribe_fn is _transcribe:
                result = transcribe_fn(request.get("recordingPath"), request.get("model"), request.get("language", "auto"), request.get("vocabulary", []), model_cache, request_id, request.get("preferredLanguages", []))
            else:
                result = transcribe_fn(request)
            response = {"id": request_id, "ok": True, "result": result}
        except Exception as exc:
            response = {"id": request.get("id") if isinstance(locals().get("request"), dict) else None, "ok": False, "error": str(exc)}
        stdout.write(json.dumps(response) + "\n")
        stdout.flush()


def _fetch_model(repo, revision):
    from faster_whisper.utils import download_model
    return download_model(repo, revision=revision, cache_dir=str(model_root()), local_files_only=False)


def _try_model(folder):
    # One second of a quiet tone is enough to run every part of the model.
    import numpy
    tone = (0.01 * numpy.sin(numpy.arange(SAMPLE_RATE) * 0.17)).astype("float32")
    segments, _ = WhisperModel(folder, device="cpu", compute_type="int8", local_files_only=True).transcribe(tone, language="en", beam_size=1)
    list(segments)


def model_root():
    return Path(os.environ.get("HARVIONYX_MODEL_DIR", Path.home() / ".cache" / "harvionyx-flow" / "models"))

def main():
    if len(sys.argv) < 2:
        raise ValueError("A transcription command is required")
    if sys.argv[1] == "--runtime-status":
        print(json.dumps({"available": True, "version": faster_whisper.__version__})); return
    if sys.argv[1] == "--list-models":
        print(json.dumps({"models": supported_models(model_root())})); return
    if sys.argv[1] == "--download":
        if len(sys.argv) != 3 or sys.argv[2] not in MODEL_SPECS:
            raise ValueError("Unsupported model")
        model_name = sys.argv[2]
        if is_model_cached(model_root(), model_name):
            print(json.dumps({"downloaded": True, "alreadyPresent": True, "model": model_name})); return
        emit_progress(f"Downloading {model_name} model files. This may take several minutes.")
        install_model(model_root(), model_name, _fetch_model, _try_model, emit_progress)
        if not is_model_cached(model_root(), model_name):
            raise RuntimeError("Model download finished but the required model files are incomplete")
        print(json.dumps({"downloaded": True, "alreadyPresent": False, "model": model_name})); return
    if sys.argv[1] == "--serve":
        serve(); return
    audio_path, model_name = sys.argv[1], sys.argv[2]
    language = sys.argv[3] if len(sys.argv) > 3 else "auto"
    vocabulary = json.loads(sys.argv[4]) if len(sys.argv) > 4 else []
    print(json.dumps(_transcribe(audio_path, model_name, language, vocabulary)))
if __name__ == "__main__":
    try: main()
    except Exception as exc:
        print(json.dumps({"error":str(exc)}),file=sys.stderr);sys.exit(1)
