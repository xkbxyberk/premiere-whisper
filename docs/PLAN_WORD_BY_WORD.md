# Word-by-Word (Karaoke) Altyazı — Plan

> İstek: sosyal medya tarzı kelime-kelime altyazı. Konuşulan her kelime tam o anda ekranda
> çıkıp kaybolsun; konuşmacı susunca ekran boş; saliselik kelime saliselik gözüksün; ses ile
> metin TAM uyuşsun.

## Temel gerçek (kolay yol var)
Kelime düzeyli zamanlamayı ZATEN üretiyoruz (`whisper -ojf` → token offset'leri → kelime
gruplama; her kelimenin start/end'i var). Word-by-word = her kelimeyi (ya da N kelimelik küçük
grubu) AYRI bir caption cue yapmak. SRT'de cue'lar arası boşlukta altyazı gösterilmez → boş ekran
kendiliğinden olur.

## Hassasiyet seviyeleri (araştırma)
- **Seviye 1 — whisper.cpp `--dtw <preset>` (kolay, yerleşik, yeni bağımlılık YOK):**
  Cross-attention DTW ile token-düzeyli zamanlama. Preset model adından türetilir:
  `ggml-large-v3-turbo.bin → large.v3.turbo`, `ggml-large-v3.bin → large.v3`.
  Hassasiyet ~100–300ms. Çoğu içerik için yeterli. Önerilen BAŞLANGIÇ.
- **Seviye 2 — wav2vec2 forced alignment (whisperX tarzı, <100ms, PROFESYONEL):**
  Transkripti ses üzerinde fonem hizalamasıyla kelime kelime konumlandırır. torch venv'imiz
  (diarization) zaten var → ek bir align scripti ile yapılabilir. Dile bağlı hizalama modeli
  indirir. Daha ağır; opsiyonel üst seviye.

## Caption üretimi — word-by-word modu
Yeni fonksiyon `wordByWordCues(transcript, opts)`:
- Kelimeleri sırayla gez; her cue = 1 kelime (veya `wordsPerCue` = 1/2/3 küçük grup).
- Cue zamanı: `start = ilk kelime.start`, `end = son kelime.end`.
- **Boşluk modu:**
  - `fill` (önerilen): cue, bir sonraki kelime başlayana kadar görünür (cümle içi titreme yok);
    ama kelimeler arası boşluk ≥ `pauseThreshold` (ör. 0.3sn) ise BOŞ bırak → gerçek duraklamada
    ekran boşalır.
  - `exact`: cue tam konuşulduğu aralık `[start,end]` kadar (titreyebilir ama "tam o an").
- **Min. görünüm süresi** (`minDisplay`, ör. 0 = gerçek; 0.10–0.30 = okunabilirlik tabanı):
  çok kısa kelimeleri biraz uzatır (taşmadan). Kullanıcı 0 isterse tam zamanlama.
- Çıktı: mevcut `generateSrtFromCues` ile SRT (her kelime bir blok). Kare bazlı zaman kodu hazır.

## UI yerleşimi (Captions sekmesi)
Captions ayar çubuğuna en üste bir **"Mod" sp-picker**:
- **Standart altyazı** (mevcut maxLen/minDur/gap/lines segmentasyonu).
- **Kelime kelime (word-by-word)**.
Mod = word-by-word seçilince:
- Standart sliderlar GİZLENİR (keep-transcript gibi).
- Word-by-word seçenekleri görünür:
  - `Kelime / cue`: sp-picker (1 / 2 / 3) — vars. 1.
  - `Boşluk modu`: sp-picker (Doldur / Tam) — vars. Doldur.
  - `Duraklama eşiği (sn)`: sp-slider 0.1–1.0 — vars. 0.3 (bunun üstü = boş ekran).
  - `Min. görünüm (sn)`: sp-slider 0–0.5 — vars. 0 (gerçek; istenirse okunabilirlik tabanı).
- "Transkriptten Caption Oluştur" → `wordByWordCues` çalışır → cue listesi (her kelime bir satır).
- "Projeye Aktar (.srt)" aynen → Track'e sürükle.

## Companion değişikliği (zamanlama hassasiyeti)
- **Seviye 1:** `/transcribe`'a `dtw: true` (veya word-by-word istendiğinde) → whisper komutuna
  `-dtw <preset>` eklenir. Preset model adından türetilir. Zaten ürettiğimiz token offset'leri
  DTW ile daha doğru olur.
- **Seviye 2 (opsiyonel, sonra):** `diarization/` venv'ine (ya da yeni `align/`) wav2vec2 hizalama
  scripti; companion transkript + ses → kelime kelime hizalanmış zaman damgaları.

## Dürüst sınırlar
- whisper.cpp DTW iyi ama mükemmel değil; "tam uyuşma" için Seviye 2 (wav2vec2) daha iyi.
- Çok hızlı konuşmada kelimeler arası whisper boşlukları küçük titremeye yol açabilir → `fill`
  modu bunu giderir.
- Müzik/örtüşen konuşmada hizalama zayıflar.

## Uygulama sırası (önerilen)
1. Companion: word-by-word/dtw için `-dtw <preset>` (Seviye 1) — küçük, yerleşik.
2. Panel: Captions "Mod" seçici + word-by-word seçenekleri + `wordByWordCues` + gizleme mantığı.
3. Test: gerçek konuşmayla kelime kelime SRT → Track → senkron kontrolü.
4. (Opsiyonel sonra) Seviye 2 wav2vec2 hizalama — en yüksek hassasiyet.
