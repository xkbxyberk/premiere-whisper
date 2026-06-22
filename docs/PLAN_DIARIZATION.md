# Konuşmacı Ayrımı (Diarization) — Mimari Plan

> Amaç: Panelde gösterdiğimiz "Konuşmacı 1" yer tutucusunu, **pyannote.audio**'dan gelen
> GERÇEK konuşmacı verisiyle değiştirmek. whisper *ne* söylendiğini verir; pyannote *kim*
> söyledi'yi verir. İkisini companion'da birleştiririz.

Doğrulanmış gerçekler (kaynak: pyannote/pyannote-audio):
- whisper.cpp diarization YAPMAZ (`--diarize` sadece stereo kanal; `--tinydiarize` sadece
  dönüş tespiti, İngilizce). Gerçek ayrım için **pyannote.audio** standart.
- Güncel pipeline: **`pyannote/speaker-diarization-community-1`** (HuggingFace).
- Gerektirir: ücretsiz HF hesabı + model şartlarını kabul + **erişim token'ı**. İndirdikten
  sonra **tamamen offline** çalışır.
- Çıktı: konuşmacı zaman aralıkları → `(start, end, "SPEAKER_00")` listesi.
- PyTorch tabanlı; Apple Silicon'da MPS kısmi, gerekirse CPU'ya düşer.

---

## 1) Temel mimari ilke

**whisper.cpp'yi koru; pyannote'u AYRI/İZOLE/OPSİYONEL bir adım olarak ekle.**

- `companion/server.py` **stdlib kalır** ve orkestra şefidir: whisper-cli → kelimeler,
  diarize.py → konuşmacı aralıkları, **birleştirme server.py'de**.
- pyannote'un ağır bağımlılıkları (torch + pyannote, ~birkaç GB) **ayrı bir venv**'de izole
  edilir; sistem python'una ya da companion'a bulaşmaz.
- Bu, mevcut "companion subprocess çağırır" desenimizin aynısı (whisper-cli gibi).

```
~/PremiereWhisper/
├── companion/server.py        # stdlib; whisper + diarize subprocess + BİRLEŞTİRME
├── diarization/               # YENİ — izole, ağır, opsiyonel
│   ├── venv/                  #   pyannote + torch (setup.sh kurar)
│   ├── diarize.py             #   wav -> JSON {turns:[{start,end,speaker}]}
│   ├── config.json            #   { "hfToken": "...", "model": "...", "enabled": true }
│   ├── setup.sh               #   tek seferlik: venv + pip install + token sorar
│   └── README.md              #   kurulum adımları
└── models/                    # whisper modelleri (değişmez)
```

## 2) Akış (uçtan uca)

1. Panel → `/transcribe` (opsiyonel `diarize: true`).
2. server.py whisper-cli'yi çalıştırır → kelime düzeyli `-ojf` (mevcut).
3. **Eğer diarization etkin & kurulu:** server.py `diarization/venv/bin/python diarize.py <wav>`
   subprocess'ini çağırır → `{ "turns": [{start,end,speaker}], "speakers": N }`.
4. **Birleştirme (server.py):** her whisper kelimesine, zaman ortasının düştüğü konuşmacı
   aralığını ata (whisperX yaklaşımı). Sonra kelimeleri konuşmacıya göre yeniden segmentle
   (konuşmacı değişiminde/duraklamada yeni segment). Adobe-JSON `speakers[]` çoklu olur.
5. Diarization yoksa/kapalıysa/başarısızsa → **tek konuşmacı'ya düş** (mevcut davranış). Sağlam.
6. Panel: gerçek "Konuşmacı 1 / 2 / 3" gösterir; rename/split/merge zaten çalışıyor.

## 3) Birleştirme algoritması (standart, whisperX)

- pyannote turns: `[(start,end,label)]`.
- Her kelime `w` için: `mid = (w.start + w.end)/2`; `mid`'i kapsayan turn'ün label'ı → `w.speaker`.
  Kapsayan yoksa: en çok örtüşen turn, o da yoksa bir önceki kelimenin konuşmacısı.
- Segmentleme: kelimeleri sırayla gez; konuşmacı değişince ya da duraklama eşiğinde yeni
  segment başlat. Her segmentin tek `speaker`'ı olur.
- `speakers[]`: benzersiz label'lar → UUID + ad ("Konuşmacı 1..N"). label sırası ilk görülme.

## 4) `diarize.py` sözleşmesi (companion'ın beklediği)

- Girdi: `python diarize.py <wav_yolu>` (token + model `config.json`'dan).
- Çıktı (stdout, JSON): `{ "ok": true, "speakers": 2, "turns": [ {"start":0.0,"end":4.3,"speaker":"SPEAKER_00"}, ... ] }`
- Hata: `{ "ok": false, "error": "..." }` + sıfırdan farklı çıkış kodu.
- Cihaz: MPS dene, olmazsa CPU.

## 5) `/health` genişletmesi

- `/health` yanıtına `diarization: { available: bool, reason: "..." }` ekle (venv + config +
  token var mı). Panel buna göre "Konuşmacıları ayır" anahtarını etkin/pasif gösterir.

## 6) Tek seferlik kurulum (kullanıcı yapar, online)

1. **HF hesabı + token:** hf.co → ücretsiz hesap → Settings > Access Tokens → token oluştur.
2. **Model şartlarını kabul:** huggingface.co/pyannote/speaker-diarization-community-1 → "Agree".
3. **setup.sh çalıştır:** venv oluşturur, `pip install pyannote.audio torch`, token'ı
   `config.json`'a yazar, modeli ilk indirir. Sonrası offline.
   - Komut: `bash ~/PremiereWhisper/diarization/setup.sh`

## 7) Sağlamlık / ödünleşimler

- Diarization tamamen **opsiyonel**: kurulu değilse companion eskisi gibi (tek konuşmacı) çalışır.
- İlk indirme online; sonrası offline.
- Süre: her transkripsiyona diarization eklenir (ses uzunluğuna bağlı).
- Doğruluk: net diyalogda iyi; örtüşen konuşma/müzikte zayıf.
- Disk: torch + pyannote + model ~birkaç GB (izole venv'de).

## 8) Uygulama sırası

1. **Scaffolding (kod, hafif):** `diarization/` klasörü — `diarize.py`, `setup.sh`,
   `config.json` şablonu, `README.md`. (Kurulum gerektirmez; dosyalar hazır olur.)
2. **Kullanıcı kurulum:** HF token + `setup.sh` (tek seferlik, online).
3. **server.py entegrasyonu:** `/health` diarization durumu; `/transcribe` diarize çağrısı +
   birleştirme + segmentleme; yoksa tek-konuşmacı'ya düş.
4. **Panel:** "Konuşmacıları ayır" anahtarı; gerçek konuşmacı adları (zaten render ediyor).
5. **Test:** çok-konuşmacılı bir ses ile doğrula.
6. Sonra → native özelliklere devam (Export, split, playhead).
