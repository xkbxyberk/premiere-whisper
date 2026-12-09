#!/usr/bin/env python3
"""
align_mms.py — wav2vec2 (Meta MMS) forced alignment ile kelime düzeyli hassas zamanlama.

whisper.cpp transkripti zaten ELDE (ne söylendiği). Bu script ses + kelime listesini alıp
her kelimenin TAM start/end'ini akustik hizalamayla bulur (<100ms, karaoke seviyesi).
torchaudio.pipelines.MMS_FA: 1100+ dil (Türkçe dahil), tek model.

Kullanım:
    python align_mms.py <girdi.json>

Tek pencere modu:
  Girdi:  { "wav": "/yol/ses.wav", "words": ["Bize","öyle", ...], "start": 12.3, "end": 18.9 }
          (start/end opsiyonel: verilirse yalnız o ses penceresi hizalanır)
  Çıktı:  { "ok": true, "words": [ {"start": 0.14, "end": 0.40}, ... ] }   # girdiyle AYNI sırada/uzunlukta

Çoklu pencere (batch) modu — model ve ses BİR KEZ yüklenir, pencereler sırayla hizalanır:
  Girdi:  { "wav": "/yol/ses.wav",
            "windows": [ {"start": 0.0, "end": 4.2, "words": [...]}, ... ] }
  Çıktı:  { "ok": true,
            "windows": [ {"ok": true, "words": [...]},
                         {"ok": false, "error": "...", "words": [{"start":null,"end":null}, ...]}, ... ] }
  Bir pencerenin hatası diğerlerini etkilemez (çağıran o pencere için eski zamanları korur).

Zamanlar her iki modda da MUTLAKTIR (dosyanın başından saniye).
Hizalanamayan kelimeler için start/end = null → çağıran interpolasyon yapar.
"""
import sys
import json
import re

# Türkçe (ve yaygın aksanlı) harfleri MMS sözlüğüne (a-z ') indirger.
_TR_MAP = str.maketrans({
    "ç": "c", "ğ": "g", "ı": "i", "İ": "i", "ö": "o", "ş": "s", "ü": "u",
    "â": "a", "î": "i", "û": "u", "Ç": "c", "Ğ": "g", "Ö": "o", "Ş": "s",
    "Ü": "u", "I": "i", "œ": "oe", "ß": "ss",
})


def normalize(word):
    """Kelimeyi MMS sözlük tokenlarına indirger; sözlük dışı karakterleri atar."""
    w = (word or "").translate(_TR_MAP).lower()
    # "-" sözlükte BLANK token'dır (index 0). Hedefe girerse ("28-12", "-Bir") aligner tüm
    # isteği "targets Tensor shouldn't contain blank index" ile düşürür → sözlük dışı say, at.
    return re.sub(r"[^a-z']", "", w)


def _null_words(n):
    return [{"start": None, "end": None} for _ in range(n)]


def align_window(ctx, in_words, win_start=None, win_end=None):
    """Bir kelime listesini (opsiyonel [win_start,win_end] penceresinde) hizalar.
    Dönüş: (words_out, error_or_None); words_out girdiyle aynı uzunlukta."""
    torch, bundle, wav, model, tokenizer, aligner = ctx
    norms = [normalize(w) for w in in_words]
    align_idx = [i for i, n in enumerate(norms) if n]
    tokens_in = [norms[i] for i in align_idx]
    if not tokens_in:
        return _null_words(len(in_words)), "hizalanacak geçerli kelime yok"

    # Opsiyonel ses penceresi: yalnız [start,end] aralığını kırpıp hizala (yerel, hızlı).
    # Çıktı zamanları mutlak kalsın diye 'offset' eklenir.
    sr_b = bundle.sample_rate
    offset = 0.0
    if isinstance(win_start, (int, float)) and isinstance(win_end, (int, float)) and win_end > win_start:
        a = max(0, int(win_start * sr_b))
        b = min(wav.size(1), int(win_end * sr_b))
        if b <= a:
            return _null_words(len(in_words)), "pencere ses dışında"
        wav = wav[:, a:b]
        offset = a / sr_b

    try:
        with torch.inference_mode():
            emission, _ = model(wav)
            token_spans = aligner(emission[0], tokenizer(tokens_in))
        ratio = wav.size(1) / emission.size(1) / sr_b
    except Exception as exc:
        return _null_words(len(in_words)), f"hizalama hatası: {exc}"

    out = _null_words(len(in_words))
    for span, idx in zip(token_spans, align_idx):
        start = round(span[0].start * ratio + offset, 3)
        end = round(span[-1].end * ratio + offset, 3)
        out[idx] = {"start": start, "end": max(end, start)}
    return out, None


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
    windows = req.get("windows")
    batch = isinstance(windows, list)
    if batch:
        windows = [w for w in windows if isinstance(w, dict)]
        if not wav_path or not windows:
            print(json.dumps({"ok": False, "error": "eksik 'wav' veya 'windows'"}))
            return 1
    else:
        in_words = req.get("words") or []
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

    # Ses + model BİR KEZ yüklenir (batch modunda tüm pencereler paylaşır).
    try:
        wav, sr = torchaudio.load(wav_path)
        if wav.size(0) > 1:
            wav = wav.mean(0, keepdim=True)  # mono
        if sr != bundle.sample_rate:
            wav = torchaudio.functional.resample(wav, sr, bundle.sample_rate)
        model = bundle.get_model()
        tokenizer = bundle.get_tokenizer()
        aligner = bundle.get_aligner()
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"hizalama hatası: {exc}"}))
        return 1
    ctx = (torch, bundle, wav, model, tokenizer, aligner)

    if batch:
        results = []
        for w in windows:
            words = [str(x) for x in (w.get("words") or [])]
            out, err = align_window(ctx, words, w.get("start"), w.get("end"))
            results.append({"ok": True, "words": out} if not err else {"ok": False, "error": err, "words": out})
        print(json.dumps({"ok": True, "windows": results}))
        return 0

    out, err = align_window(ctx, in_words, req.get("start"), req.get("end"))
    if err:
        print(json.dumps({"ok": False, "error": err}))
        return 1
    print(json.dumps({"ok": True, "words": out}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
