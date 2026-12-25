# The exact sources of the audio decoder. Both are checked before they are used.
FFMPEG_VERSION=8.1.4
FFMPEG_URL="https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz"
# Signed by the FFmpeg release key FCF986EA15E6E293A5644F10B4322F04D67658D8.
FFMPEG_SHA256=8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac
PYAV_VERSION=18.1.1
PYAV_URL="https://files.pythonhosted.org/packages/source/a/av/av-$PYAV_VERSION.tar.gz"
PYAV_SHA256=2e364c39521e10a1599c3cffad3f1039999fe727f56bd8545746beb311a060a2

# fetch <url> <sha256> <folder>: download once, refuse anything unexpected.
fetch() {
  local file="$3/$(basename "$1")" got
  mkdir -p "$3"
  [ -s "$file" ] || curl -fsSL --retry 3 -o "$file" "$1"
  got="$( (sha256sum "$file" 2>/dev/null || shasum -a 256 "$file") | cut -c1-64 | tr -d '\\')"
  [ "$got" = "$2" ] || { echo "Wrong checksum for $file: $got" >&2; exit 1; }
}
