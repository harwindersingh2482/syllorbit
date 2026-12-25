#!/bin/bash
# Compiles the small keyboard helper (hold key, paste, app in front).
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v swiftc >/dev/null; then
  echo "swiftc was not found. Install Apple's command line tools first:  xcode-select --install" >&2
  exit 1
fi
# Without a target it would only be made for the macOS of the build computer.
swiftc -O -target "$(uname -m)-apple-macosx12.0" native/mac/HarvionyxKeyHelper.swift -o native/mac/HarvionyxKeyHelper
chmod +x native/mac/HarvionyxKeyHelper
echo "Built native/mac/HarvionyxKeyHelper"
