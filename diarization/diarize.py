#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Premiere Whisper — konuşmacı ayrımı (diarization) çalıştırıcısı.

Bu script, pyannote.audio ile bir ses dosyasını konuşmacı zaman aralıklarına böler ve
sonucu stdout'a JSON olarak yazar. companion/server.py bunu bir subprocess olarak çağırır
ve whisper'ın kelime zamanlamalarıyla birleştirir.

Bu script, ağır bağımlılıkları (pyannote + torch) içeren AYRI bir venv içinde çalışır:
  ~/PremiereWhisper/diarization/venv/bin/python diarize.py <ses.wav>

Çıktı (stdout, JSON):
  { "ok": true, "speakers": 2,
    "turns": [ { "start": 0.0, "end": 4.3, "speaker": "SPEAKER_00" }, ... ] }
Hata:
  { "ok": false, "error": "..." }  + sıfırdan farklı çıkış kodu.

Kullanım:
  python diarize.py <ses_dosyasi.wav>     # diarization çalıştır
  python diarize.py --selftest            # kurulum/model doğrulama (sese gerek yok)
"""

import json
import os
import sys

DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(DIR, "config.json")


def emit_ok(payload):
    payload["ok"] = True
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def fail(message, code=1):
    sys.stdout.write(json.dumps({"ok": False, "error": message}, ensure_ascii=False))
    sys.stdout.flush()
    sys.exit(code)


def load_config():
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError) as exc:
        fail(f"config.json okunamadı: {exc}")


def extract_turns(result):
    """
    pyannote sonucundan konuşmacı aralıklarını çıkarır.
    Sürüme göre sonuç ya doğrudan bir Annotation'dır ya da .speaker_diarization içinde.
    """
    annotation = getattr(result, "speaker_diarization", result)
    turns = []
    if hasattr(annotation, "itertracks"):
        for turn, _, speaker in annotation.itertracks(yield_label=True):
            turns.append({
                "start": round(float(turn.start), 3),
                "end": round(float(turn.end), 3),
                "speaker": str(speaker),
            })
    return turns


def main():
    args = sys.argv[1:]
    selftest = "--selftest" in args
    wav = None
    for a in args:
        if not a.startswith("--"):
            wav = a

    cfg = load_config()
    token = (cfg.get("hfToken") or "").strip()
    model = cfg.get("model") or "pyannote/speaker-diarization-community-1"
    # "auto" (varsayılan): Apple Silicon'da MPS, NVIDIA'da CUDA, yoksa CPU.
    # Ölçüm (M-serisi, 12 dk ses, community-1): CPU 497 sn, MPS 88 sn.
    device = (cfg.get("device") or "auto").strip().lower()

    if not token:
        fail("config.json içinde 'hfToken' boş. Kurulumu (setup.sh) çalıştırın.")

    # Ağır bağımlılıkları içeri al.
    try:
        import torch
        from pyannote.audio import Pipeline
    except Exception as exc:  # ImportError ve diğerleri
        fail(f"pyannote/torch import edilemedi: {exc}")

    # Pipeline'ı yükle (ilk seferde modeli indirir; sonrası önbellekten/offline).
    # pyannote sürümüne göre parametre adı 'token' ya da 'use_auth_token' olabilir.
    pipeline = None
    last_err = None
    for kwargs in ({"token": token}, {"use_auth_token": token}):
        try:
            pipeline = Pipeline.from_pretrained(model, **kwargs)
            break
        except Exception as exc:
            last_err = exc
    if pipeline is None:
        fail(f"Pipeline yüklenemedi (token/model şartlarını kontrol edin): {last_err}")

    # Cihaz seçimi: istenen/otomatik hızlandırıcı varsa ona taşı; olmazsa CPU.
    mps_ok = bool(getattr(torch.backends, "mps", None)) and torch.backends.mps.is_available()
    cuda_ok = torch.cuda.is_available()
    if device == "auto":
        device = "mps" if mps_ok else ("cuda" if cuda_ok else "cpu")
    elif (device == "mps" and not mps_ok) or (device == "cuda" and not cuda_ok):
        device = "cpu"
    if device != "cpu":
        try:
            pipeline.to(torch.device(device))
        except Exception as exc:
            sys.stderr.write(f"[diarize] {device} kullanılamadı, CPU'ya düşülüyor: {exc}\n")
            device = "cpu"

    if selftest:
        emit_ok({"message": "pyannote yüklendi, model hazır.", "device": device})
        return

    if not wav or not os.path.isfile(os.path.expanduser(wav)):
        fail(f"Ses dosyası bulunamadı: {wav}")
    wav = os.path.expanduser(wav)

    try:
        result = pipeline(wav)
    except Exception as exc:
        if device == "cpu":
            fail(f"Diarization çalıştırılamadı: {exc}")
        # Hızlandırıcıda desteklenmeyen bir işlem vb. → CPU'da bir kez daha dene.
        sys.stderr.write(f"[diarize] {device} üzerinde hata, CPU ile yeniden deneniyor: {exc}\n")
        try:
            pipeline.to(torch.device("cpu"))
            device = "cpu"
            result = pipeline(wav)
        except Exception as exc2:
            fail(f"Diarization çalıştırılamadı: {exc2}")

    turns = extract_turns(result)
    speakers = sorted({t["speaker"] for t in turns})
    emit_ok({"speakers": len(speakers), "turns": turns, "device": device})


if __name__ == "__main__":
    main()
