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
"$PYTHON" -m venv --clear .venv-build
# shellcheck disable=SC1091
source .venv-build/bin/activate
python -m pip install --upgrade pip
# The audio decoder is our own build, without the GPL video encoders in PyAV's package.
export MACOSX_DEPLOYMENT_TARGET=12.0 DECODER_WORK="$PWD/.decoder-build"
if [ -s "$DECODER_WORK/wheel/build-info.txt" ]; then
  echo "Using the decoder that was built before:"
else
  # Its build tools get an environment of their own. In the one that is packaged
  # below, Cython and setuptools would end up in the app.
  python -m venv --clear .venv-decoder
  (
    # shellcheck disable=SC1091
    source .venv-decoder/bin/activate
    bash ../scripts/decoder/build-ffmpeg.sh "$DECODER_WORK/ffmpeg-out"
    bash ../scripts/decoder/build-pyav.sh "$DECODER_WORK/ffmpeg-out" "$DECODER_WORK/wheel" python
  )
fi
shasum -a 256 "$DECODER_WORK"/wheel/av-*.whl
python -m pip install --find-links "$DECODER_WORK/wheel" -r python/requirements-mac.lock.txt "PyInstaller==6.22.3"
python ../scripts/decoder/check-decoder.py ../tests/fixtures/known-speech.wav
# Intel Macs: Intel's OpenMP file makes way for LLVM's; ../scripts/openmp/replace.py
# says why and how. The tools stay outside the environment that gets packaged.
SPEECH="$(python -c 'import ctranslate2, os; print(os.path.dirname(ctranslate2.__file__))')"
rm -rf .openmp-build && mkdir -p .openmp-build/before .openmp-build/after
cp -R "$SPEECH" .openmp-build/before/
python -m pip install --quiet --target .openmp-build/tools --only-binary :all: --require-hashes -r ../scripts/openmp/tools.txt
PYTHONPATH="$PWD/.openmp-build/tools" python ../scripts/openmp/replace.py "$SPEECH"
if [ -e "$SPEECH/.dylibs/libomp.dylib" ] && [ -n "${SYLLORBIT_COMPARE_SPEECH:-}" ]; then
  # The same recordings through both must give the same words at the same times.
  cp -R "$SPEECH" .openmp-build/after/
  export HARVIONYX_MODEL_DIR="$PWD/.openmp-build/models"
  python python/transcribe.py --download base
  python ../scripts/openmp/compare.py .openmp-build/before .openmp-build/after base cpu 3 ../tests/fixtures/known-speech.wav ../tests/fixtures/ten-sentences.wav
  unset HARVIONYX_MODEL_DIR
fi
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
