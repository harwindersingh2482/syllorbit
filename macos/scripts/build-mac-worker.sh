#!/bin/bash
# Builds the speech-to-text worker (Python + faster-whisper) as a stand-alone
# folder, so friends do not need Python on their Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
PYTHON="${HARVIONYX_PYTHON:-python3}"
if ! "$PYTHON" -c 'import sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] <= (3, 12) else 1)'; then
  echo "Python 3.10, 3.11 or 3.12 is needed (found: $("$PYTHON" --version 2>&1)). Set HARVIONYX_PYTHON to one of those." >&2
  exit 1
fi
"$PYTHON" -m venv .venv-build
# shellcheck disable=SC1091
source .venv-build/bin/activate
python -m pip install --upgrade pip
# The audio decoder is our own build, without the GPL video encoders in PyAV's package.
export MACOSX_DEPLOYMENT_TARGET=12.0 DECODER_WORK="$PWD/.decoder-build"
if [ -s "$DECODER_WORK/wheel/build-info.txt" ]; then
  echo "Using the decoder that was built before:"
else
  bash ../scripts/decoder/build-ffmpeg.sh "$DECODER_WORK/ffmpeg-out"
  bash ../scripts/decoder/build-pyav.sh "$DECODER_WORK/ffmpeg-out" "$DECODER_WORK/wheel" python
fi
shasum -a 256 "$DECODER_WORK"/wheel/av-*.whl
python -m pip install --find-links "$DECODER_WORK/wheel" -r python/requirements-mac.lock.txt "PyInstaller==6.22.3"
python ../scripts/decoder/check-decoder.py ../tests/fixtures/known-speech.wav
rm -rf python/dist python/build
python -m PyInstaller --noconfirm --clean --onedir --name HarvionyxWhisperWorker \
  --distpath python/dist --workpath python/build --specpath python/build \
  --collect-all faster_whisper --collect-all ctranslate2 --collect-all av \
  --collect-all huggingface_hub --collect-all tokenizers --copy-metadata faster-whisper \
  python/transcribe.py
deactivate
WORKER="python/dist/HarvionyxWhisperWorker/HarvionyxWhisperWorker"
if [ ! -x "$WORKER" ]; then
  echo "The worker was not produced: $WORKER" >&2
  exit 1
fi
echo "Built $WORKER"
