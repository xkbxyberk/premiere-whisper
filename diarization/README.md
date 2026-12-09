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

Varsayılan **`"auto"`**: Apple Silicon'da MPS (GPU), NVIDIA'da CUDA, ikisi de yoksa CPU.
Modeli hızlandırıcıya taşımak ya da diarization'ı orada çalıştırmak hata verirse otomatik
olarak CPU'da bir kez yeniden denenir. Kullanılan cihaz çıktı JSON'unda `"device"` alanındadır.

Ölçüm (Apple Silicon, 12 dk Türkçe toplantı, community-1): CPU **497 sn**, MPS **88 sn**
(~5,6× hızlı); iki çalıştırmanın konuşmacı ataması zamanın %99,8'inde aynı.

**wav2vec2 hizalama** (`align_mms.py`) da aynı `device` ayarını kullanır: wav2vec2 modeli
hızlandırıcıda çalışır, `forced_align` ise yalnız CPU/CUDA çekirdeği olduğundan CPU'da yapılır
(emission CPU'ya alınır). MPS'te hata olursa o andan itibaren CPU'ya düşülür. Ölçüm (aynı kayıt,
227 segment penceresi, 1454 kelime, model yükleme dahil): CPU **42,5 sn**, MPS **24,7 sn**
(~1,7×); kelime zamanları iki cihazda **birebir aynı**.

Belirli bir cihazı zorlamak için `config.json` → `"device": "cpu"` / `"mps"` / `"cuda"`.

## FFmpeg (gerekli)

pyannote 4 ve torchaudio sesi **torchcodec** ile okur; torchcodec de FFmpeg'in paylaşımlı
kütüphanelerini (`libavutil.*.dylib` …) yükler. FFmpeg yoksa diarization ve wav2vec2 hizalama
`Could not load libtorchcodec` hatasıyla düşer. Kurulum:

```bash
brew install ffmpeg
```

torchcodec bu kütüphaneleri yalnızca `/opt/homebrew/opt/ffmpeg/lib` altında arar. Companion,
Homebrew'ün keg-only kurulumlarını (`ffmpeg-full`, `ffmpeg@N`) ve Intel Homebrew yollarını da
bulup alt süreçlere `DYLD_FALLBACK_LIBRARY_PATH` ile verir; bu yüzden bunlardan biri de yeterlidir.
(LaunchAgent `/bin/sh` üzerinden başladığı için SIP `DYLD_*` değişkenlerini siler; değişkeni
plist'e yazmak işe yaramaz, companion her alt süreç için kendisi ayarlar.) `/health` yanıtındaki
`ffmpeg` alanı durumu gösterir.

## Sorun giderme

- "Pipeline yüklenemedi" → token yanlış veya model şartları kabul edilmemiş.
- torch kurulmuyor → Python sürümü uyumsuz olabilir; setup.sh python@3.12 kurmayı dener.
- Çok yavaş → CPU'da normaldir; `config.json` → `"device": "auto"` olduğundan emin ol.
- "Could not load libtorchcodec" → FFmpeg kurulu değil: `brew install ffmpeg` (bkz. yukarı).
