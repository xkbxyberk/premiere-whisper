#!/bin/bash
# =============================================================================
# Premiere Whisper — Companion .pkg kurucusunu inşa eder (macOS arm64, /Applications)
# =============================================================================
# Önkoşul: önce binary'ler .build/ içine indirilmiş olmalı:
#   - .build/python/                                  (python-build-standalone, arm64)
#   - .build/whisper-cpp-*-macos-arm64-metal/bin/whisper-cli
# (fetch_deps.sh bunları indirir.)
#
# Çıktı: .build/out/PremiereWhisper-Companion.pkg
# Kullanım: bash installer/build_pkg.sh [VERSION]
# =============================================================================
set -euo pipefail

VERSION="${1:-0.1.0}"
IDENT="com.premierewhisper.companion"

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(dirname "$HERE")"
BUILD="$HERE/.build"
STAGE="$BUILD/stage"
PAYLOAD="$STAGE/payload"
APPSUP="$PAYLOAD/Applications/PremiereWhisper"
LAGENTS="$PAYLOAD/Library/LaunchAgents"

PY_DIR="$BUILD/python"
WHISPER_BIN="$(ls "$BUILD"/whisper-cpp-*-macos-arm64-metal/bin/whisper-cli 2>/dev/null | head -1 || true)"

echo "==> Önkoşul binary'leri kontrol"
[ -x "$PY_DIR/bin/python3" ] || { echo "HATA: $PY_DIR/bin/python3 yok. Önce: bash installer/fetch_deps.sh"; exit 1; }
[ -n "$WHISPER_BIN" ] && [ -x "$WHISPER_BIN" ] || { echo "HATA: whisper-cli bulunamadı (.build/whisper-cpp-*-arm64-metal/bin/). Önce: bash installer/fetch_deps.sh"; exit 1; }

echo "==> Stage temizleniyor"
rm -rf "$STAGE"
mkdir -p "$APPSUP/bin" "$APPSUP/companion" "$APPSUP/diarization" "$APPSUP/presets" "$APPSUP/models" "$LAGENTS"

echo "==> Payload assemble"
# Taşınabilir Python (sembolik linkler korunur)
cp -R "$PY_DIR" "$APPSUP/python"
# whisper-cli (kendine yeten arm64+Metal)
cp "$WHISPER_BIN" "$APPSUP/bin/whisper-cli"
chmod +x "$APPSUP/bin/whisper-cli"
# companion (stdlib server)
cp "$REPO/companion/server.py" "$APPSUP/companion/server.py"
# diarization scriptleri — venv ve GİZLİ config.json HARİÇ
cp "$REPO/diarization/diarize.py" \
   "$REPO/diarization/align_mms.py" \
   "$REPO/diarization/config.example.json" \
   "$REPO/diarization/README.md" \
   "$APPSUP/diarization/"
# ses export preset'i
cp "$REPO/presets/WhisperWAV.epr" "$APPSUP/presets/"
# models boş — ilk açılışta indirilir / kullanıcı kopyalar
: > "$APPSUP/models/.gitkeep"
# görünmez launcher app (bundled Python'u tercih eder)
cp -R "$REPO/StartCompanion.app" "$APPSUP/StartCompanion.app"
chmod +x "$APPSUP/StartCompanion.app/Contents/MacOS/start"
# LaunchAgent
cp "$HERE/launchd/$IDENT.plist" "$LAGENTS/$IDENT.plist"
# bundled python bin'leri çalıştırılabilir
chmod -R +x "$APPSUP/python/bin" 2>/dev/null || true

echo "==> Eklenti paketi (.ccx) — plugin/ → zip (manifest kökte, host=object)"
# Bu .ccx hem release'e konur hem de payload'a gömülür; postinstall onu UPIA ile
# Adobe UXP'ye kurar (kullanıcı Creative Cloud'a / .ccx'e dokunmaz). Dev dosyaları
# (CLAUDE.md, make_icons.py, .DS_Store) HARİÇ — release .ccx içeriğiyle birebir.
mkdir -p "$BUILD/out"
CCX_OUT="$BUILD/out/PremiereWhisper.ccx"
rm -f "$CCX_OUT"
( cd "$REPO/plugin" && /usr/bin/zip -r -X -D -q "$CCX_OUT" . \
    -x 'CLAUDE.md' -x 'icons/make_icons.py' -x '.DS_Store' -x '*/.DS_Store' -x '__MACOSX/*' )
cp "$CCX_OUT" "$APPSUP/PremiereWhisper.ccx"

echo "==> component pkg (pkgbuild)"
# .app bundle'ının "relocate" edilip yanlış yere/dev kopyasına kurulmasını ENGELLE:
# component plist üret, BundleIsRelocatable=false yap. Yoksa pkgbuild .app'i
# sistemde arar ve sabit konuma (/Applications/PremiereWhisper) kurmaz.
pkgbuild --analyze --root "$PAYLOAD" "$BUILD/out/component.plist" >/dev/null
/usr/libexec/PlistBuddy -c "Set :0:BundleIsRelocatable false" "$BUILD/out/component.plist" 2>/dev/null || true
pkgbuild --root "$PAYLOAD" \
         --install-location "/" \
         --identifier "$IDENT" \
         --version "$VERSION" \
         --component-plist "$BUILD/out/component.plist" \
         --scripts "$HERE/scripts" \
         "$BUILD/out/component.pkg"

echo "==> ürün pkg (productbuild, sistem geneli /Applications, arm64)"
sed "s/__VERSION__/$VERSION/g" "$HERE/distribution.xml" > "$BUILD/out/distribution.xml"
productbuild --distribution "$BUILD/out/distribution.xml" \
             --package-path "$BUILD/out" \
             "$BUILD/out/PremiereWhisper-Companion.pkg"

echo ""
echo "==> SHA256"
shasum -a 256 "$BUILD/out/PremiereWhisper-Companion.pkg"
echo ""
echo "BİTTİ → $BUILD/out/PremiereWhisper-Companion.pkg"
echo "Boyut: $(du -h "$BUILD/out/PremiereWhisper-Companion.pkg" | cut -f1)"
