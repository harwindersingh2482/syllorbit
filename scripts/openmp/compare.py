"""Compares two builds of the speech worker on the same recordings: words,
punctuation, the time of every word, and speed.

usage: compare.py <old> <new> <model> <cpu|auto> <starts> <recording>...

<old> and <new> are packaged workers, or folders that hold a "ctranslate2"
package; those run python/transcribe.py with this Python.
HARVIONYX_MODEL_DIR says where the models are; nothing is downloaded.
Use clear recordings: for speech it is unsure about, the recogniser tries again
with some chance in it, so two runs of one build can differ as well.
"""
import json
import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "python" / "transcribe.py"


def start(worker, model, device, recordings):
    env = dict(os.environ, HARVIONYX_DEVICE=device, HF_HUB_OFFLINE="1")
    command = [worker]
    if os.path.isdir(worker):
        command = [sys.executable, str(SCRIPT)]
        env["PYTHONPATH"] = str(Path(worker).resolve())
    errors = tempfile.TemporaryFile()
    process = subprocess.Popen([*command, "--serve"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors, text=True, encoding="utf-8", env=env)
    found = {}
    try:
        for number, recording in enumerate([recordings[0], *recordings]):  # the first one only loads the model
            began = time.perf_counter()
            process.stdin.write(json.dumps({"id": str(number), "recordingPath": recording, "model": model, "language": "auto", "vocabulary": ["Harvionyx"]}) + "\n")
            process.stdin.flush()
            for line in process.stdout:
                answer = json.loads(line)
                if answer.get("id") == str(number) and "ok" in answer:
                    break
            else:
                code = process.wait(20)
                errors.seek(0)
                raise SystemExit(f"FAIL {worker} stopped with {code:#x} at {Path(recording).name}\n{errors.read().decode('utf-8', 'replace')[-1500:]}")
            if not answer["ok"]:
                raise SystemExit(f"FAIL {worker}: {str(answer)[:400]}")
            if number:
                result = answer["result"]
                words = [(w["word"], w["start"], w["end"]) for s in result["segments"] for w in s.get("words", [])]
                found[recording] = {"text": result["text"], "words": words, "device": result.get("device"), "seconds": time.perf_counter() - began}
        process.stdin.close()
        code = process.wait(30)
        if code:
            raise SystemExit(f"FAIL {worker} ended with {code:#x}")
    finally:
        if process.poll() is None:
            process.kill()
    return found


def shift(one, other):
    if [w[0] for w in one["words"]] != [w[0] for w in other["words"]]:
        return float("inf")
    return max((abs(a - b) for x, y in zip(one["words"], other["words"]) for a, b in zip(x[1:], y[1:])), default=0)


def main(old, new, model, device, starts, *recordings):
    runs = {old: [], new: []}
    for turn in range(int(starts)):
        for worker in (old, new) if turn % 2 else (new, old):
            runs[worker].append(start(worker, model, device, recordings))
    failed = False
    for recording in recordings:
        before, now = ([run[recording] for run in runs[worker]] for worker in (old, new))
        # Every new result must be one that the old build gives too, with each
        # word within a tenth of a second, on the same device and about as fast.
        moved = max(min(shift(b, a) for a in before) for b in now)
        same = {(r["text"], r["device"]) for r in now} <= {(r["text"], r["device"]) for r in before}
        a, b = (statistics.median(r["seconds"] for r in side) for side in (before, now))
        good = same and moved <= 0.1 and b <= a * 1.5 + 0.2
        print("PASS" if good else "FAIL", Path(recording).name, model, now[0]["device"], f"| {len(now[0]['words'])} words, text {'same' if same else 'different'} | words moved at most {moved:.2f} s | {a:.2f} s before, {b:.2f} s now", flush=True)
        if not same:
            print("  before:", *sorted({r["text"] for r in before}), "\n  now:   ", *sorted({r["text"] for r in now}))
        failed |= not good
    raise SystemExit(1 if failed else 0)


main(*sys.argv[1:])
