# Faz 1 — Test Sonrası Düzeltmeler + Gelişmiş Kurulum (D) Planı

> 2026-06-22 · Durum: ANALİZ + PLAN (kod yok). Kullanıcı testinde bulunan sorunlar.

## A) Kullanıcının bulduğu sorunlar

### Sorun 1 — Ek model indirilemiyor (keşfedilebilirlik)
İndirme arayüzü yalnızca **hiç model yokken** (`models.length===0`) görünüyor. Bir model
inince kayboluyor → ikinci modeli indirmek imkânsız. Kullanıcı önerisi: model indirme
**her zaman erişilebilir** olsun; kurulu modeller listede kalır, kurulmamışlar yanında
bir "indir" işaretiyle gösterilir.

### Sorun 2 — wav2vec2 seçilebiliyor ama kurulu değil (sessiz başarısızlık)
Sıfırdan kuran kullanıcıda torch/pyannote venv'i YOK. Ama "Kelime zamanlama" picker'ında
**En hassas — wav2vec2** seçilebiliyor; seçilince sessizce atlanıyor (Durum:
"Hizalama atlandı: kurulu değil"). Kullanıcı haklı: kurulu olmayan özellik seçilebilir
olmamalı; kurulum yolu sunulmalı.

## B) KRİTİK KEŞİF — "gelişmiş" iki AYRI katman (farklı gereksinimler)

Kodu inceledim (`align_mms.py`, `diarize.py`):

| Özellik | Gerektirdiği | Token? | Lisans? |
|---|---|---|---|
| **Hassas hizalama (wav2vec2)** | `torch` + `torchaudio` (MMS_FA, ~2 GB) | ❌ YOK | ❌ YOK |
| **Konuşmacı ayrımı (diarization)** | + `pyannote.audio` + gated model | ✅ HF token | ✅ kabul |

`torchaudio.pipelines.MMS_FA` modeli torchaudio'nun sunucusundan iner (gated HF değil).
→ **wav2vec2'yi token olmadan, kolayca kurabiliriz.** Diarization ise token + lisans ister.
İkisi aynı venv'i paylaşır: torch+torchaudio kur → wav2vec2 açılır; +pyannote+token → diarization açılır.

## C) Benim ek bulduğum sorunlar/iyileştirmeler
1. **Model dropdown ham dosya adı gösteriyor** (`ggml-large-v3-turbo.bin`) → dostça ad ("Large v3 Turbo").
2. **İndirme devam ettirilemiyor/iptal yok** — 1.5–3 GB'da yarıda kesilirse baştan başlar.
   HTTP Range ile **resume** + bir **İptal** butonu değerli.
3. **wav2vec2 ilk kullanımda MMS modeli iner** (~1 GB, torchaudio) → ilk sefer çevrimiçi; UX'te belirt.
4. **Manuel "Başlat" butonu** hâlâ dev yolunu işaret ediyor (LaunchAgent otomatik başlattığı için düşük öncelik).
5. **Disk alanı kontrolü** indirme/kurulum öncesi yok (geç başarısızlık).
6. **Gelişmiş kurulum uzun sürer** (pip GB'larca) → arka plan + ilerleme + hata yönetimi şart (model indirme gibi).

## D) Önerilen düzeltmeler (önce bunlar)

### Düzeltme 1 — Model indirme her zaman erişilebilir
İki seçenek (→ tartışma):
- **(A) Dropdown + ayrı "İndir/yönet" affordance:** dropdown kurulu modelleri (dostça adla)
  gösterir; yanında küçük bir indirme kontrolü tüm katalogu indirilmiş/indirilmemiş durumuyla
  listeler. UXP'de **sağlam**.
- **(B) Tamamen dropdown içinde:** kurulmamış modeller dropdown'da `⬇` ile; seçilince indirir
  (sonra seçim kurulu modele geri döner). Kullanıcının vizyonu; ama UXP picker geri-alma
  davranışı **kırılgan** olabilir.

### Düzeltme 2 — wav2vec2 (ve diarization) kurulu değilken kilitli
- `timingPicker`'da `wav2vec2` seçeneği `disabled` + etiket "(gelişmiş kurulum gerekir)".
  (DTW her zaman açık — whisper-cli'nin kendi özelliği, torch gerekmez.)
- Seçili wav2vec2 iken kurulum kaybolursa otomatik DTW'ye düş.
- Kilitli özellik bir **kurulum girişi** olsun (D adımına kapı).
- Diarization checkbox zaten disabled "(kurulu değil)" — tutarlı.

### Polish (fix turunda)
- Dropdown'da dostça model adları (katalog label eşlemesi).
- İndirmeye **İptal** + (mümkünse) **resume** (HTTP Range).

## E) Sonraki iş — Gelişmiş kurulum akışı (D adımı)

İki katmanlı, paketteki Python ile venv kurar (arka plan + ilerleme):
- **"Hassas hizalama (wav2vec2)"** → `python -m venv` + `pip install torch torchaudio`. Token YOK.
  Bitince `/health` → alignment available → wav2vec2 açılır.
- **"Konuşmacı ayrımı"** → + `pip install pyannote.audio` + **HF token girişi** + lisans
  kabulü için **tarayıcı linki** (huggingface.co/...community-1). Bitince diarization açılır.
- Yeni endpoint'ler: `POST /install-advanced {tier}` + `GET /install-status` (pip çıktısından
  kaba ilerleme). venv konumu: `<BASE>/diarization/venv` (server.py zaten oraya bakıyor;
  .pkg `diarize.py`/`align_mms.py`/`config.example.json`'u zaten içeriyor).

## F) Kararlar (2026-06-22) ✅
1. **Model indirme UX:** ✅ **(A) Dropdown + ayrı "indir" kontrolü** — dropdown kurulu modelleri
   dostça adla; ayrı bir kontrol tüm katalogu indirilmiş/indirilmemiş durumuyla listeler.
2. **Gelişmiş kurulum:** ✅ **Tek "Gelişmiş paket"** — torch+torchaudio+pyannote birlikte kurulur;
   HF token yalnız diarization için istenir (wav2vec2 token'sız çalışır).

## G) Sıra
1. Düzeltme 1 + 2 (+ polish) → 2. D (gelişmiş kurulum) → 3. E (README + Release).

### İlerleme
- [x] **Düzeltme 2 (2026-06-22):** wav2vec2 seçeneği kurulu değilken `disabled` + etiket
      "(gelişmiş kurulum gerekir)"; seçili wav2vec2 kullanılamazsa DTW'ye düşer;
      `_timingMode()` savunmacı (sessiz atlamayı önler).
- [x] **Düzeltme 1 (2026-06-22):** dropdown dostça adlar (`friendlyModelName`);
      her zaman görünür "Model indir/yönet" ikon butonu → tüm katalogu kurulu (✓ Kurulu) /
      indirilebilir (İndir) durumuyla listeler + "← Geri".
- [ ] Polish: indirme İptal + (HTTP Range) resume; disk alanı kontrolü.
- [ ] D — Tek "Gelişmiş paket" kurulumu (torch+torchaudio+pyannote; token yalnız diarization).
- [ ] E — README + Release.
