#!/bin/bash
# =============================================================================
# Premiere Whisper — Konuşmacı Ayrımı (Diarization) tek seferlik kurulum
# =============================================================================
# Ne yapar:
#   1) pyannote/torch için UYUMLU bir Python bulur (3.11–3.13). Yoksa Homebrew ile kurar.
#   2) İzole bir sanal ortam (venv) oluşturur ve pyannote.audio + torch yükler.
#   3) HuggingFace token'ınızı config.json'a yazar.
#   4) Modeli ilk kez indirir/doğrular (bundan sonrası offline çalışır).
#
# Kullanım:
#   bash ~/PremiereWhisper/diarization/setup.sh
#   bash ~/PremiereWhisper/diarization/setup.sh <HF_TOKEN>   # token'ı argümanla ver
# =============================================================================

set -e

DIR="$HOME/PremiereWhisper/diarization"
VENV="$DIR/venv"
CONFIG="$DIR/config.json"
MODEL="pyannote/speaker-diarization-community-1"

echo "============================================================"
echo " Premiere Whisper — Diarization kurulumu"
echo "============================================================"

# --- 1) Uyumlu Python bul (torch çoğu zaman en yeni Python'u hemen desteklemez) ---
PY=""
for cand in python3.12 python3.13 python3.11 \
            /opt/homebrew/bin/python3.12 /opt/homebrew/bin/python3.13 /opt/homebrew/bin/python3.11 \
            /usr/local/bin/python3.12 /usr/local/bin/python3.11; do
  if command -v "$cand" >/dev/null 2>&1; then
    PY="$(command -v "$cand")"
    break
  fi
done

if [ -z "$PY" ]; then
  echo "Uyumlu Python (3.11–3.13) bulunamadı."
  if command -v brew >/dev/null 2>&1; then
    echo "Homebrew ile python@3.12 kuruluyor (birkaç dakika sürebilir)…"
    brew install python@3.12
    PY="$(brew --prefix)/bin/python3.12"
  else
    echo "HATA: Homebrew yok ve uyumlu Python bulunamadı."
    echo "Lütfen Python 3.12 kurun (brew install python@3.12) ve tekrar deneyin."
    exit 1
  fi
fi
echo "Kullanılan Python: $PY ($("$PY" --version 2>&1))"

# --- 2) Sanal ortam (venv) ---
if [ ! -d "$VENV" ]; then
  echo "Sanal ortam oluşturuluyor: $VENV"
  "$PY" -m venv "$VENV"
else
  echo "Sanal ortam zaten var: $VENV"
fi

# --- 3) pyannote.audio + torch kur (büyük; birkaç dakika + indirme) ---
echo "pip güncelleniyor…"
"$VENV/bin/pip" install --upgrade pip >/dev/null
echo "pyannote.audio + torch + torchaudio kuruluyor (BÜYÜK indirme, sabırlı olun)…"
"$VENV/bin/pip" install "pyannote.audio" torch torchaudio

# --- 4) HF token'ı al ve config.json'a yaz ---
HF_TOKEN="$1"
if [ -z "$HF_TOKEN" ]; then
  echo
  echo "HuggingFace erişim token'ınızı yapıştırıp Enter'a basın"
  echo "(hf.co/settings/tokens'ten oluşturduğunuz token):"
  read -r HF_TOKEN
fi

"$VENV/bin/python" - "$HF_TOKEN" "$MODEL" "$CONFIG" <<'PY'
import json, sys
token, model, path = sys.argv[1], sys.argv[2], sys.argv[3]
json.dump(
    {"hfToken": token.strip(), "model": model, "enabled": True, "device": "auto"},
    open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2,
)
print("config.json yazıldı:", path)
PY

# --- 5) Modeli indir/doğrula (ilk seferde internet gerekir; sonrası offline) ---
echo
echo "Model indiriliyor / doğrulanıyor (ilk seferde internet gerekir)…"
if "$VENV/bin/python" "$DIR/diarize.py" --selftest; then
  echo
  echo "============================================================"
  echo " ✓ Kurulum tamam! Diarization kullanıma hazır."
  echo "   Premiere Whisper panelinde 'Konuşmacıları ayır' artık çalışacak."
  echo "============================================================"
else
  echo
  echo "Model doğrulanamadı. Olası nedenler:"
  echo "  - HuggingFace token yanlış/eksik."
  echo "  - huggingface.co/$MODEL şartlarını 'Agree' ile kabul etmediniz."
  echo "  - İnternet bağlantısı (ilk indirme için gerekli)."
  exit 1
fi
