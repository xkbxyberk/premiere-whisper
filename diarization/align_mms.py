#!/usr/bin/env python3
"""
align_mms.py — wav2vec2 (Meta MMS) forced alignment ile kelime düzeyli hassas zamanlama.

whisper.cpp transkripti zaten ELDE (ne söylendiği). Bu script ses + kelime listesini alıp
her kelimenin TAM start/end'ini akustik hizalamayla bulur (<100ms, karaoke seviyesi).
torchaudio.pipelines.MMS_FA: 1100+ dil (Türkçe dahil), tek model.

Kullanım:
    python align_mms.py <girdi.json>
Girdi JSON:  { "wav": "/yol/ses.wav", "words": ["Bize","öyle", ...] }
Çıktı (stdout, JSON):
    { "ok": true, "words": [ {"start": 0.14, "end": 0.40}, ... ] }   # girdiyle AYNI sırada/uzunlukta
    (hizalanamayan kelimeler için start/end = null → çağıran interpolasyon yapar)
"""
import sys
import json
import re

# Türkçe (ve yaygın aksanlı) harfleri MMS sözlüğüne (a-z ' -) indirger.
_TR_MAP = str.maketrans({
    "ç": "c", "ğ": "g", "ı": "i", "İ": "i", "ö": "o", "ş": "s", "ü": "u",
    "â": "a", "î": "i", "û": "u", "Ç": "c", "Ğ": "g", "Ö": "o", "Ş": "s",
    "Ü": "u", "I": "i", "œ": "oe", "ß": "ss",
})


def normalize(word):
    """Kelimeyi MMS sözlük tokenlarına indirger; sözlük dışı karakterleri atar."""
    w = (word or "").translate(_TR_MAP).lower()
    return re.sub(r"[^a-z'\-]", "", w)


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "girdi JSON yolu gerekli"}))
        return 1
    try:
        with open(sys.argv[1], "r", encoding="utf-8") as f:
            req = json.load(f)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"girdi okunamadı: {exc}"}))
        return 1

    wav_path = req.get("wav")
    in_words = req.get("words") or []
    win_start = req.get("start")  # opsiyonel: yalnız [start,end] ses penceresini hizala
    win_end = req.get("end")
    if not wav_path or not in_words:
        print(json.dumps({"ok": False, "error": "eksik 'wav' veya 'words'"}))
        return 1

    try:
        import torch
        import torchaudio
        from torchaudio.pipelines import MMS_FA as bundle
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"torch/torchaudio yüklenemedi: {exc}"}))
        return 1

    # Hizalanabilir kelimeleri (normalize edilince boş kalmayanları) seç; sıra eşlemesini tut.
    norms = [normalize(w) for w in in_words]
    align_idx = [i for i, n in enumerate(norms) if n]
    align_words = [norms[i] for i in align_idx]
    if not align_words:
        print(json.dumps({"ok": False, "error": "hizalanacak geçerli kelime yok"}))
        return 1

    try:
        wav, sr = torchaudio.load(wav_path)
        if wav.size(0) > 1:
            wav = wav.mean(0, keepdim=True)  # mono
        if sr != bundle.sample_rate:
            wav = torchaudio.functional.resample(wav, sr, bundle.sample_rate)

        # Opsiyonel ses penceresi: yalnız [start,end] aralığını kırpıp hizala (yerel, hızlı).
        # Çıktı zamanları mutlak kalsın diye 'offset' eklenir.
        offset = 0.0
        if isinstance(win_start, (int, float)) and isinstance(win_end, (int, float)) and win_end > win_start:
            sr_b = bundle.sample_rate
            a = max(0, int(win_start * sr_b))
            b = min(wav.size(1), int(win_end * sr_b))
            if b > a:
                wav = wav[:, a:b]
                offset = a / sr_b

        model = bundle.get_model()
        tokenizer = bundle.get_tokenizer()
        aligner = bundle.get_aligner()
        with torch.inference_mode():
            emission, _ = model(wav)
            token_spans = aligner(emission[0], tokenizer(align_words))

        ratio = wav.size(1) / emission.size(1) / bundle.sample_rate
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"hizalama hatası: {exc}"}))
        return 1

    # Çıktıyı girdiyle aynı uzunlukta kur; hizalanamayanlar null.
    out = [{"start": None, "end": None} for _ in in_words]
    for span, idx in zip(token_spans, align_idx):
        start = round(span[0].start * ratio + offset, 3)
        end = round(span[-1].end * ratio + offset, 3)
        out[idx] = {"start": start, "end": max(end, start)}

    print(json.dumps({"ok": True, "words": out}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
