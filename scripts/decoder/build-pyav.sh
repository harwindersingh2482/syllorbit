#!/bin/bash
# Builds the Python side of the audio decoder (PyAV) against our own FFmpeg.
#
#   bash scripts/decoder/build-pyav.sh <FFmpeg folder> <output folder> [python]
set -euo pipefail
PREFIX="$(cd "${1:?Say where FFmpeg was installed}" && pwd)"
mkdir -p "${2:?Say where to put the wheel}"; OUT="$(cd "$2" && pwd)"
PYTHON="${3:-python}"
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/sources.sh"
WORK="${DECODER_WORK:-$HERE/../../.decoder-build}"
mkdir -p "$WORK"; WORK="$(cd "$WORK" && pwd)"
fetch "$PYAV_URL" "$PYAV_SHA256" "$WORK/sources"
rm -rf "$WORK/pyav" "$WORK/raw"; mkdir -p "$WORK/pyav" "$WORK/raw"
tar -xzf "$WORK/sources/av-$PYAV_VERSION.tar.gz" -C "$WORK/pyav" --strip-components=1
# The name says this is not the package from PyPI, which carries x264 and x265.
echo "__version__ = \"$PYAV_VERSION+syllorbit.lgpl\"" > "$WORK/pyav/av/about.py"
"$PYTHON" -m pip install -q "cython==3.3.2" "setuptools==80.9.0" wheel
case "$(uname -s)" in
  MINGW*|MSYS*)
    "$PYTHON" -m pip install -q delvewheel
    export INCLUDE="$(cygpath -w "$PREFIX/include")" LIB="$(cygpath -w "$PREFIX/lib")"
    "$PYTHON" -m pip wheel -q --no-deps --no-build-isolation -w "$WORK/raw" "$WORK/pyav"
    "$PYTHON" -m delvewheel repair --add-path "$(cygpath -w "$PREFIX/bin")" -w "$OUT" "$WORK"/raw/*.whl ;;
  Darwin)
    "$PYTHON" -m pip install -q delocate
    export PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig" LDFLAGS=-headerpad_max_install_names
    "$PYTHON" -m pip wheel -q --no-deps --no-build-isolation -w "$WORK/raw" "$WORK/pyav"
    delocate-wheel -w "$OUT" "$WORK"/raw/*.whl ;;
  *) echo "Only Windows and macOS are needed" >&2; exit 1 ;;
esac
cp "$PREFIX/ffmpeg-options.txt" "$OUT/build-info.txt"
{ echo "PyAV $PYAV_VERSION"; "$PYTHON" --version; "$PYTHON" -m pip freeze; } >> "$OUT/build-info.txt"
"$PYTHON" -m pip install -q --force-reinstall --no-deps "$OUT"/av-*.whl
"$PYTHON" "$HERE/check-decoder.py" "$HERE/../../tests/fixtures/known-speech.wav"
ls -l "$OUT"
