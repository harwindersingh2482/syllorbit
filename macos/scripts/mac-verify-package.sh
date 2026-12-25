#!/bin/bash
# Checks the packaged app and its DMG after a build: the right processor type,
# the helpers inside it, the update key, and the signature. Fails on any problem.
#
#   bash scripts/mac-verify-package.sh arm64|x64
set -euo pipefail
cd "$(dirname "$0")/.."
WANT="${1:?Say which build to check: arm64 or x64}"
case "$WANT" in arm64) MACHINE=arm64 ;; x64) MACHINE=x86_64 ;; *) echo "Unknown build: $WANT" >&2; exit 1 ;; esac
VERSION="$(node -p "require('./package.json').version")"
APP="$(ls -d release/mac*/Syllorbit.app | head -1)"
DMG="release/Syllorbit-$VERSION-mac-$WANT.dmg"
RES="$APP/Contents/Resources"
fail() { echo "FAIL $1" >&2; exit 1; }
ok() { echo "PASS $1"; }

[ "$(uname -m)" = "$MACHINE" ] || fail "this Mac is $(uname -m), expected $MACHINE"
ok "build Mac is $MACHINE"
[ -s "$DMG" ] || fail "missing $DMG"
[ "$(ls release/*.dmg | wc -l | tr -d ' ')" = "1" ] || fail "expected exactly one DMG"
ok "DMG is $(basename "$DMG") ($(stat -f %z "$DMG") bytes)"

for binary in "$APP/Contents/MacOS/Syllorbit" "$RES/HarvionyxKeyHelper" "$RES/whisper/HarvionyxWhisperWorker"; do
  [ -x "$binary" ] || fail "missing or not executable: $binary"
  [ "$(lipo -archs "$binary")" = "$MACHINE" ] || fail "$binary is built for $(lipo -archs "$binary")"
  ok "$(basename "$binary") is $MACHINE"
done

[ "$(defaults read "$PWD/$APP/Contents/Info" CFBundleShortVersionString)" = "$VERSION" ] || fail "app version is not $VERSION"
[ "$(defaults read "$PWD/$APP/Contents/Info" CFBundleIdentifier)" = "com.harvionyx.flow" ] || fail "unexpected bundle identifier"
ok "app reports version $VERSION"

"$RES/whisper/HarvionyxWhisperWorker" --runtime-status > /tmp/worker-status.json || fail "speech worker did not start"
ok "speech worker starts: $(head -c 200 /tmp/worker-status.json)"

# The app must carry the committed update key, and the same key as the Windows app.
PACKED="$(mktemp -d)"
npx --no-install asar extract-file "$RES/app.asar" electron/update-public.pem
mv update-public.pem "$PACKED/update-public.pem"
cmp -s "$PACKED/update-public.pem" electron/update-public.pem || fail "packaged update key differs from the committed key"
cmp -s electron/update-public.pem ../electron/update-public.pem || fail "Mac and Windows update keys differ"
ok "update key SHA-256 $(shasum -a 256 "$PACKED/update-public.pem" | cut -c1-64)"
for module in electron/updater.cjs electron/update-host.cjs; do
  npx --no-install asar extract-file "$RES/app.asar" "$module"
  cmp -s "$(basename "$module")" "$module" || fail "packaged $module differs from source"
  rm -f "$(basename "$module")"
done
ok "updater modules are packaged"
for packed in node_modules/onnxruntime-node node_modules/@echogarden/espeak-ng-emscripten; do
  [ -d "$RES/app.asar.unpacked/$packed" ] || fail "missing packaged dependency $packed"
done
ok "native dependencies are packaged"
# The newest macOS that any part asks for is the oldest one the app can promise.
NEEDS="$(mktemp)"
find "$RES/.." -type f \( -name '*.dylib' -o -name '*.so' -o -name '*.node' -o -perm -u+x \) | while read -r file; do
  needs="$(vtool -show-build "$file" 2>/dev/null | awk '$1=="minos"||$1=="version"{print $2; exit}')"
  if [ -n "$needs" ]; then echo "$needs ${file#"$RES/"}"; fi
done | sort -rV > "$NEEDS"
awk '++count[$1] <= 3 && ++lines <= 14 {print "INFO needs macOS " $0}' "$NEEDS"
PROMISED=14
newest="$(head -1 "$NEEDS" | cut -d. -f1)"
if [ -n "$newest" ] && [ "$newest" -le "$PROMISED" ]; then ok "every part runs on macOS $PROMISED"; else fail "a part needs macOS ${newest:-unknown}, the guide promises $PROMISED"; fi
node ../scripts/check-parts.cjs "$RES" || fail "the app holds a part that may not ship"

codesign --verify --deep --strict "$APP" || fail "app signature does not verify"
codesign -dv "$APP" 2>&1 | grep -q "Signature=adhoc" || fail "app is not ad hoc signed"
ok "app is ad hoc signed and verifies"

# The DMG must hold the same app.
MOUNT="$(mktemp -d)"
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$MOUNT" "$DMG" >/dev/null
trap 'hdiutil detach "$MOUNT" -force >/dev/null 2>&1 || true' EXIT
[ -d "$MOUNT/Syllorbit.app" ] || fail "DMG has no Syllorbit.app"
codesign --verify --deep --strict "$MOUNT/Syllorbit.app" || fail "app in the DMG does not verify"
[ "$(lipo -archs "$MOUNT/Syllorbit.app/Contents/MacOS/Syllorbit")" = "$MACHINE" ] || fail "app in the DMG has the wrong processor type"
[ -L "$MOUNT/Applications" ] || fail "DMG has no Applications shortcut"
ok "DMG holds a verified $MACHINE app and an Applications shortcut"
echo "Package checks passed for $WANT"
