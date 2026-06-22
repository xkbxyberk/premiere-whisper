# Konuşmacı Ayrımı (Diarization) — Kurulum

Bu klasör, **gerçek konuşmacı ayrımını** (kim ne zaman konuştu) sağlayan opsiyonel
parçadır. whisper yalnızca *ne söylendiğini* verir; bunun için **pyannote.audio** kullanılır.

Ağır bağımlılıklar (pyannote + torch, ~birkaç GB) burada **izole bir venv**'de durur;
ana companion (stdlib) bundan etkilenmez.

## Tek seferlik kurulum

**Önkoşullar (bir kez, online):**
1. **HuggingFace hesabı + token:** https://hf.co/settings/tokens → "New token" → kopyala.
2. **Model şartlarını kabul et:**
   https://huggingface.co/pyannote/speaker-diarization-community-1 → **Agree**.

**Kurulum komutu (Terminal):**
```bash
bash ~/PremiereWhisper/diarization/setup.sh
```
- İstenince HuggingFace token'ını yapıştır.
- Uyumlu Python yoksa Homebrew ile `python@3.12` kurar (otomatik).
- venv oluşturur, pyannote+torch yükler, modeli indirir.
- **Bittikten sonra tamamen offline** çalışır.

> Token'ı argümanla da verebilirsin: `bash …/setup.sh hf_xxxxx`

## Doğrulama

```bash
~/PremiereWhisper/diarization/venv/bin/python ~/PremiereWhisper/diarization/diarize.py --selftest
```
`{"ok": true, "message": "pyannote yüklendi, model hazır."}` görmelisin.

## Kullanım (manuel test)

```bash
~/PremiereWhisper/diarization/venv/bin/python \
  ~/PremiereWhisper/diarization/diarize.py ~/PremiereWhisper/temp/sequence_audio.wav
```
Çıktı: `{"ok": true, "speakers": N, "turns": [{"start":..,"end":..,"speaker":"SPEAKER_00"}, ...]}`

Panel/companion bunu otomatik çağıracak (server.py entegrasyonu sonraki adım).

## Dosyalar

- `diarize.py` — pyannote'u çalıştırıp JSON döndüren script.
- `config.json` — `{ hfToken, model, enabled, device }`. setup.sh doldurur.
- `setup.sh` — tek seferlik kurulum.
- `venv/` — izole Python ortamı (setup.sh oluşturur; büyük).

## Cihaz / hız

Varsayılan **CPU** (en güvenilir). Apple Silicon'da MPS denemek için `config.json` →
`"device": "mps"` yapabilirsin (deneysel; bazı işlemler CPU'ya düşebilir).

## Sorun giderme

- "Pipeline yüklenemedi" → token yanlış veya model şartları kabul edilmemiş.
- torch kurulmuyor → Python sürümü uyumsuz olabilir; setup.sh python@3.12 kurmayı dener.
- Çok yavaş → CPU normaldir; uzun seslerde sürebilir.
