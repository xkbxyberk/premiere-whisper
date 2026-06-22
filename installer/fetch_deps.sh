#!/bin/bash
# =============================================================================
# Premiere Whisper — kurucu binary bağımlılıklarını indirir (.build/ içine)
#   - python-build-standalone (taşınabilir CPython 3.12, macOS arm64)
#   - whisper.cpp prebuilt (arm64 + Metal, kendine yeten)
# Kullanım: bash installer/fetch_deps.sh
# =============================================================================
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BUILD="$HERE/.build"
mkdir -p "$BUILD"
cd "$BUILD"

PY_URL="https://github.com/astral-sh/python-build-standalone/releases/download/20260610/cpython-3.12.13+20260610-aarch64-apple-darwin-install_only.tar.gz"
WH_URL="https://github.com/bizenlabs/whisper-cpp-macos-bin/releases/download/v1.8.2-2/whisper-cpp-v1.8.2-macos-arm64-metal.zip"

echo "==> Taşınabilir Python (3.12, arm64)"
if [ ! -x python/bin/python3 ]; then
  curl -fsSL -o python.tar.gz "$PY_URL"
  tar -xzf python.tar.gz
fi
echo "==> whisper-cli (arm64 + Metal)"
if [ ! -x whisper-cpp-v1.8.2-macos-arm64-metal/bin/whisper-cli ]; then
  curl -fsSL -o whisper.zip "$WH_URL"
  unzip -q -o whisper.zip
fi
echo "Hazır → python/ + whisper-cpp-v1.8.2-macos-arm64-metal/"
