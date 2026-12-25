#!/bin/bash
# Builds FFmpeg for the speech worker, which only ever reads audio. Nothing
# that would put FFmpeg under the GPL is switched on, and no outside codec
# library is used, so the result is LGPL 2.1 or later.
#
#   bash scripts/decoder/build-ffmpeg.sh <install folder>
#
# On Windows run it in an MSYS2 MINGW64 shell with gcc, make and nasm.
set -euo pipefail
PREFIX="${1:?Say where to install FFmpeg}"
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/sources.sh"
WORK="${DECODER_WORK:-$HERE/../../.decoder-build}"
mkdir -p "$WORK"; WORK="$(cd "$WORK" && pwd)"
fetch "$FFMPEG_URL" "$FFMPEG_SHA256" "$WORK/sources"
rm -rf "$WORK/ffmpeg"; mkdir -p "$WORK/ffmpeg"
tar -xJf "$WORK/sources/ffmpeg-$FFMPEG_VERSION.tar.xz" -C "$WORK/ffmpeg" --strip-components=1
cd "$WORK/ffmpeg"

OPTIONS=(
  --prefix="$PREFIX" --enable-shared --disable-static
  --disable-autodetect --disable-programs --disable-doc --disable-debug --disable-network
  --disable-encoders --disable-muxers --disable-devices --disable-hwaccels
  --disable-filters --enable-filter=abuffer,abuffersink,aformat,anull,aresample
)
case "$(uname -s)" in
  MINGW*|MSYS*)
    # The compiler adds its thread helper on its own. Found here first, it goes
    # into the libraries instead of shipping as one more DLL.
    mkdir -p "$WORK/static"; cp "$MINGW_PREFIX"/lib/lib{win,}pthread.a "$WORK/static/"
    OPTIONS+=(--target-os=mingw32 --arch=x86_64 --disable-pthreads --enable-w32threads "--extra-ldflags=-static-libgcc -L$(cygpath -m "$WORK/static")") ;;
  Darwin) OPTIONS+=(--cc=clang --disable-audiotoolbox --disable-videotoolbox) ;;
esac
./configure "${OPTIONS[@]}" > configured.txt || { cat configured.txt; tail -40 ffbuild/config.log; exit 1; }
cat configured.txt
grep -q '^License: LGPL version 2.1 or later' configured.txt || { echo "This would not be an LGPL build" >&2; exit 1; }
make -j"$(nproc 2>/dev/null || sysctl -n hw.ncpu)"
make install
# On Windows the link libraries land beside the DLLs.
for name in "$PREFIX"/bin/*.lib; do [ -e "$name" ] && mv "$name" "$PREFIX/lib/"; done
printf '%s\n' "FFmpeg $FFMPEG_VERSION" "${OPTIONS[@]}" > "$PREFIX/ffmpeg-options.txt"
(gcc --version || clang --version) 2>/dev/null | head -1 >> "$PREFIX/ffmpeg-options.txt"
echo "Built FFmpeg in $PREFIX"
