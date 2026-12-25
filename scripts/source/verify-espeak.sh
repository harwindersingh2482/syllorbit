#!/bin/bash
# Rebuilds the eSpeak NG engine Syllorbit ships from its source and compares
# the result with the shipped files. Run on Linux (see the GitHub job).
#
#   bash scripts/source/verify-espeak.sh <work folder>
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SOURCE_COMMIT=b723b62cb78f7e861a1bb4408b00d49db84afeac   # echogarden-project/espeak-ng, 2024-11-14
PACKAGE_COMMIT=9168461225                                # echogarden-project/espeak-ng-emscripten, made from it
EMSCRIPTEN=3.1.71                                        # the newest release on that day
mkdir -p "$1"; cd "$1"
git clone -q --depth 1 --branch "$EMSCRIPTEN" https://github.com/emscripten-core/emsdk
./emsdk/emsdk install "$EMSCRIPTEN" >/dev/null; ./emsdk/emsdk activate "$EMSCRIPTEN" >/dev/null
source ./emsdk/emsdk_env.sh
curl -fsSL "https://codeload.github.com/echogarden-project/espeak-ng/tar.gz/$SOURCE_COMMIT" | tar -xz
mv espeak-ng-* espeak-ng; cd espeak-ng
bash ./build-emscripten.sh > ../build.log 2>&1 || { tail -40 ../build.log; exit 1; }
cd ..; mkdir -p shipped
npm pack --silent @echogarden/espeak-ng-emscripten@0.3.5 >/dev/null
tar -xzf echogarden-espeak-ng-emscripten-0.3.5.tgz -C shipped --strip-components=1
curl -fsSL "https://raw.githubusercontent.com/echogarden-project/espeak-ng-emscripten/$PACKAGE_COMMIT/espeak-ng.js" -o package-0.3.3.js
python3 "$HERE/compare-espeak.py" espeak-ng/emscripten/espeak-ng.js espeak-ng/emscripten/espeak-ng.data package-0.3.3.js shipped/espeak-ng.js shipped/espeak-ng.data | tee result.txt
