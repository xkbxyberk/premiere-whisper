# Premiere Whisper — Proje Hafızası

Bu dosya gelecekteki oturumlar için bağlam taşır. **Her faz bittiğinde güncelle.**

## Amaç

Adobe Premiere Pro için **yerel (offline)** bir altyazı/transkripsiyon eklentisi.
Kullanıcının makinesinde `whisper.cpp` ile ses yazıya dökülür, çıkan altyazı
Premiere'in caption (Subtitle) izine yerleştirilir. **Uzak sunucu YOK — her şey lokal.**

## Mimari Kararlar

- **Eklenti çerçevesi:** UXP (CEP değil). Premiere 25.6+, developer mode açık.
- **Yerel AI çağrısı — companion süreç (ÖNEMLİ, güncellendi):**
  UXP **harici binary çalıştıramaz** (`child_process` yok; UXP shell API'si yalnızca
  dosya/URL açar, komut çalıştırmaz). Bu yüzden `whisper.cpp`, **localhost'ta dinleyen
  küçük bir yerel "companion" süreç** üzerinden çağrılacak. Eklenti, companion'a HTTP
  (localhost) ile istek atıp SRT'yi geri alacak. (Companion ileriki fazda; henüz YOK.)
- **Caption basma — UXP sınırı (güncellendi):** SRT, UXP `Project.importFiles` ile
  proje paneline alınabiliyor; **ANCAK SRT'yi programatik olarak caption (Subtitle)
  izine bağlamak için UXP'de API YOK** (aşağıda "Doğrulanmış UXP" notuna bakın).
  Bu yüzden caption izine bağlama şimdilik **elle** yapılır; programatik yol ileride
  companion/alternatif yöntemle yeniden değerlendirilecek.
- **Görünüm (Faz 7'de native "Text" paneline çekildi):** Adobe Spectrum **KOYU** tema.
  Palet: arka plan `#1a1a1a`, yüzey `#232323`, kenarlık `#3a3a3a` (köşe 4px), ana metin
  `#e8e8e8`, ikincil `#a0a0a0`, vurgu `#2680eb`/hover `#378ef0`, seçili satır `#2d2d2d`
  + sol şerit `#2680eb`, zaman kodu giriş `#c8c8c8`/çıkış `#8a8a8a`. Font: `"adobe-clean",
  -apple-system, "Helvetica Neue", Arial, sans-serif`. Düz (balon değil) 4px köşeli butonlar.

## Doğrulanmış Ortam (yeniden yapma, bilgi olarak al)

- `whisper.cpp` Homebrew ile kurulu; `whisper-cli` komutu çalışıyor.
  Apple Silicon (M4), Metal hızlandırma aktif.
- Modeller: `~/PremiereWhisper/models/ggml-large-v3-turbo.bin` ve `ggml-large-v3.bin`
- Whisper'ın ürettiği SRT, Premiere'e elle import edilip caption izine bırakıldığında
  sorunsuz çalışıyor (Türkçe karakterler dahil). "SRT → caption" stratejisi sağlam.

## Doğrulanmış UXP / Premiere API Notları

Resmi kaynaklardan teyit edildi (developer.adobe.com/premiere-pro/uxp, AdobeDocs örnek
eklentileri ve **resmi `@adobe/premierepro` TypeScript tip tanımları v26.3.0**):

- Modül erişimi: `const ppro = require("premierepro");`
- Aktif proje: `await ppro.Project.getActiveProject()` → `Project` (yoksa null); `project.name`
- Aktif sekans: `await project.getActiveSequence()` → `Sequence` (yoksa null); `sequence.name`
  - Süre: `await sequence.getEndTime()` → `TickTime`; saniye = `tickTime.seconds`
- **Ses dışa aktarma:** `const enc = await ppro.EncoderManager.getManager();`
  `enc.exportSequence(sequence, ppro.Constants.ExportType.IMMEDIATELY, outPath, presetPath)`
  - Bir **export preset'i (.epr) ZORUNLU.** UXP'de yerleşik preset yolu API'si yok;
    Adobe'nin kendi örneği bile preset'i kullanıcıya seçtirir. Panelimiz önce
    `~/PremiereWhisper/presets/*.epr` arar, yoksa dosya seçtirir.
- **Dosya import:** `await project.importFiles([path], suppressUI, targetBin|null, asNumberedStills)`
- **Caption izine programatik bağlama → YOK (önemli):**
  - `CaptionTrack`: yalnızca okuma/mute (`getTrackItems`, `isMuted`, `setMute`, `name`).
  - `Sequence`: yalnızca `getCaptionTrack` / `getCaptionTrackCount` (mevcut izleri okur).
  - `createCaption` / `addCaption` / `insertCaption` / `CaptionTrackItem`: tip tanımlarında YOK.
  - `SequenceEditor`: overwrite/insert/clone/remove/mogrt eylemleri var; **caption eylemi yok.**
- **Transcript API → TİP TANIMINDA VAR ama stabil 26.0'da ÇALIŞMIYOR (Faz 9 spike sonucu):**
  - `ppro.Transcript.importFromJSON` / `createImportTextSegmentsAction` / `hasTranscript` /
    `exportToJSON` çağrıları HATA VERMİYOR ama transkript GERÇEKTEN BAĞLANMIYOR:
    `executeTransaction=true` döner, `hasTranscript=false` kalır, `exportToJSON` → "Illegal
    Parameter type". Hedef gerçek sesli MEDIA klibi olsa bile. → **stabil Premiere 26.0.0'da
    bu API işlevsel değil** (özellik Adobe'de hâlâ "beta": "Import Your Own Transcript").
  - **JSON formatımız DOĞRU (kanıtlandı):** aynı JSON dosyasını Premiere'in NATIVE menüsünden
    (Text > ⋯ > Import > Import Static Transcript) içe aktarınca transkript SORUNSUZ göründü
    (Türkçe dahil). Yani sorun formatta değil, UXP yazma API'sinin bu build'de çalışmamasında.
  - Adobe Transcript JSON şeması: `docs/adobe_transcript_format_spec.json` (TR=`tr-tr`).
    Çalışan örnek dosya: `temp/spike_transcript.json`.
  - `ClipProjectItem.getMediaFilePath()` → kaynak klibin medya yolu (whisper'a verilebilir).
- **STRATEJİ KARARI (kullanıcı onaylı):** Native panele programatik yazma stabil 26.0'da
  mümkün olmadığından, **BİRİNCİL yol = kendi panelimizi native Transcript sekmesi gibi
  zenginleştirmek** (Katman B). Native köprü = OPSİYONEL: companion Adobe-JSON üretir,
  kullanıcı isterse native menüden tek hamlede import eder (çalışıyor ama elle).
  Detay/roadmap: `docs/PLAN_TEXT_PARITY.md`.
- **Yerel dosya sistemi:** `require("uxp").storage.localFileSystem` —
  `getEntryWithUrl("file:<yol>")`, `createEntryWithUrl(url, {type: types.folder})`,
  `entry.getMetadata().size`. `require("os").homedir()` mevcut. Sabit/serbest yol erişimi
  için manifest'te **`"requiredPermissions": { "localFileSystem": "fullAccess" }`** gerekir.
- **Ağ (localhost fetch) — DİKKAT (deneyle doğrulandı):**
  - UXP'de global `fetch` var; izin için `requiredPermissions.network` gerekir.
  - **UXP IP adresine (`127.0.0.1`) izin VERMEZ** → `fetch` "Permission denied … Manifest
    entry not found" hatası verir. **Domain adı (`localhost`) kullanılmalı.** Bu yüzden panel
    `http://localhost:8765` çağırıyor (companion 127.0.0.1'de dinler; macOS'ta localhost bunu
    IPv4 olarak çözer — `curl http://localhost:8765` ile 200 doğrulandı).
  - `domains` için `"all"` kullanıldı (`{ "network": { "domains": "all" } }`). Bazı UXP
    sürümlerinde `domains` **dizisi** ayrıştırılamıyor; `"all"` string'i güvenli. İleride
    `["http://localhost:8765"]` ile daraltmayı dene (çalışırsa).
  - **Manifest değişince UDT'de Reload YETMEZ → Unload→Load (veya plugin'i kaldırıp yeniden
    ekle, gerekirse Premiere'i yeniden başlat). Aksi halde eski manifest/izin yüklü kalır.**
- **Kural:** Metot çağrıları Promise tabanlı → `await` + `try/catch`. Düz özellikler senkron.
- Manifest: `manifestVersion: 5`, host `"premierepro"`, `minVersion "25.6.0"`.

## Klasör Yapısı

```
~/PremiereWhisper/
├── altyazi_turbo.srt    # Buton B'nin içe aktardığı test SRT'si
├── temp/                # Otomatik çıktı klasörü:
│                        #   sequence_audio.wav  (Buton A — sekans sesi)
│                        #   transcript.srt      (companion — whisper SRT çıktısı)
├── presets/             # WhisperWAV.epr burada — Buton A onu otomatik bulur
├── models/              # whisper.cpp modelleri (.bin)
├── companion/           # Yerel HTTP servisi (Faz 5)
│   └── server.py        # whisper-cli'yi saran companion (yalnızca stdlib)
├── StartCompanion.app/  # Görünmez başlatıcı (Faz 8) — LSBackgroundOnly
│   └── Contents/        #   Info.plist + MacOS/start (python3 + server.py gömülü)
└── plugin/              # UXP eklentisi
    ├── manifest.json    # v5; host premierepro 25.6+; localFileSystem fullAccess + network
    ├── index.html       # Panel: model/dil dropdown + "Transkribe Et" + 3 debug butonu
    ├── index.js         # Sekans okuma + ses export + companion fetch + SRT import
    ├── styles.css       # Spectrum koyu tema
    ├── CLAUDE.md        # bu dosya
    └── icons/           # Panel ve eklenti ikonları (1x + @2x) + make_icons.py
```

## Fazlar (ortak şema)

- [x] **Faz 0–1 — whisper.cpp kurulumu + SRT testi:** binary çalışıyor, modeller hazır,
      whisper SRT üretiyor.
- [x] **Faz 2 — SRT → caption elle doğrulama:** SRT Premiere'e elle import edilip caption
      izine bırakıldığında sorunsuz (Türkçe dahil).
- [x] **Faz 3 — Minimal panel:** yüklenebilen UXP paneli; aktif proje + sekans adını ve
      süresini okuyup gösteriyor.
- [x] **Faz 4 — İki UXP-native yetenek testi (BU ADIM, TAMAMLANDI):**
      - Buton A "Sekans Sesini Dışa Aktar": `EncoderManager.exportSequence` ile aktif
        sekansın sesi `~/PremiereWhisper/temp/sequence_audio.wav` dosyasına aktarılır
        (preset .epr gerekir). Klasör otomatik oluşturulur, dosya boyutu raporlanır.
      - Buton B "Test Altyazısını Caption İzine Bas": `Project.importFiles` ile
        `~/PremiereWhisper/altyazi_turbo.srt` proje paneline alınır. **Sonuç: caption izine
        programatik bağlama için UXP API'si YOK** (yukarıda tip-tanımı doğrulaması).
- [x] **Faz 5 — Companion süreç (BU ADIM, TAMAMLANDI):** `companion/server.py` —
      localhost:8765'te dinleyen, yalnızca Python stdlib kullanan HTTP servisi.
      `whisper-cli`'yi (mutlak yol: `/opt/homebrew/bin/whisper-cli`) sarar.
      Tek başına test edildi: `sequence_audio.wav` → ~5 sn'de geçerli, caption-dostu SRT.
      (Eklenti entegrasyonu henüz YOK — o Faz 6.)
- [x] **Faz 6 — Eklenti ↔ companion entegrasyonu (BU ADIM, TAMAMLANDI):** panel /health ile
      model dropdown'ını dolduruyor; "Transkribe Et" tek butonu export → /transcribe → import
      zincirini çalıştırıyor; dönen SRT projeye import ediliyor. Caption izine bağlama (UXP
      API'si olmadığı için) kullanıcıya elle yaptırılıyor (net talimat gösteriliyor).
- [x] **Faz 7 — Native görünüm (BU ADIM, TAMAMLANDI):** panel Premiere "Text" paneline
      benzetildi. Başlık çubuğu (☰ + başlık + ⋯), arama kutusu (caption listesini filtreler),
      Spectrum koyu palet, düz 4px köşeli butonlar. Transkripsiyon sonucu artık caption
      LİSTESİ olarak gösteriliyor (numara + alt alta giriş/çıkış zaman kodu + metin; seçili
      satırda mavi sol şerit, salt-okunur). Boş durum + ilerleme + hata ekranları eklendi.
      Debug butonları varsayılan kapalı bir bölüme alındı. İŞLEV değişmedi.
      Uygulama: dropdown'lar `sp-picker`; başlık/arama/butonlar/liste native HTML + CSS
      (palet birebir). İçerik `textContent`/`createElement` ile yazılıyor (UTF-8 güvenli).
- [x] **Faz 8 — Panel içinden başlat/durdur (BU ADIM, TAMAMLANDI):** companion artık
      Terminal'siz, GÖRÜNMEZ başlatılıp durdurulabiliyor.
      - `StartCompanion.app` (LSBackgroundOnly faceless app): `Contents/MacOS/start` betiği
        python3'ün ve server.py'nin MUTLAK yollarını exec'ler. UXP `shell.openPath` argüman
        geçemediği için her şey app'e gömülü.
      - Companion'a `POST /shutdown` eklendi: 200 döner, sonra `server.shutdown()` ile düzgün kapanır.
      - Panelde companion durum satırının yanında tek buton: kapalıyken "▶ Başlat"
        (`shell.openPath(StartCompanion.app, ...)` → /health poll → "bağlı ✓"),
        açıkken "■ Durdur" (`POST /shutdown` → kapanana dek poll). Başlat'ta zaten açıksa
        "zaten çalışıyor" der. İlk açılışta macOS izin penceresi çıkar ("hatırla" denebilir).
      - manifest'e `launchProcess` izni eklendi: `{ schemes:["file","https","http"],
        extensions:["", "app", ".app"] }`. localFileSystem + network izinleri korundu.
        **DİKKAT (deneyle bulundu):** UXP `.app`'i KLASÖR sayıp uzantısını `""` olarak
        hesaplıyor; bu yüzden `extensions` listesinde **boş string `""`** ŞART (yoksa
        `Extension "" is not accepted` hatası verir, macOS'a hiç ulaşmadan reddeder).
      - **UX + hız (önemli):** `open .app` companion'ı ~0.2 sn'de başlatıyor, AMA
        `shell.openPath` UXP içinden GEÇ dönebiliyor (app çoktan hazır olsa bile) — bu
        yüzden eski "önce openPath'i await et, sonra /health yokla" sırası 20+ sn bekletiyordu.
        ÇÖZÜM: `startCompanion` artık openPath'i **beklemeden** tetikliyor (sonucu bir
        değişkene düşürür) ve `/health`'i ona **PARALEL** yokluyor → app hazır olur olmaz
        bağlanır, openPath ne zaman dönerse dönsün. Döngü sırasında durum satırında
        animasyonlu nokta + geçen saniye; ana alanda yanıp sönen ekran. Başarı mesajı
        zamanlama kırıntısı gösterir ("Companion X sn'de bağlandı, başlatıcı Y sn'de döndü").
        openPath erken hata verirse döngü erken çıkar. Durdur'da `waitForDown` onTick benzeri.
        **DOĞRULANDI (kullanıcı testi):** paralel yoklama ile bağlanma <2 sn'ye düştü
        (eskiden 20+ sn). Yani gecikme tamamen `shell.openPath`'in geç dönmesiydi; companion
        anında hazır. Bu kalıbı (openPath'i await etme, /health'i paralel yokla) BOZMA.
- [ ] **Faz 9 — Kalanlar:** caption satırını tıkla-düzenle, model/dil tercihlerini hatırlama,
      iptal etme, (opsiyonel) Premiere açılışında companion'ı otomatik başlatma.

## Companion Servisi (Faz 5 — yerel HTTP)

- **Dosya:** `~/PremiereWhisper/companion/server.py` (yalnızca Python 3 stdlib).
- **Adres:** `http://127.0.0.1:8765` — SADECE yerel makine (dışarıya kapalı).
- **whisper yolu:** PATH'te aranır, yoksa Homebrew yollarına düşer; `whisper-cli` yoksa
  `whisper-cpp` denenir. Çözülen yol /health'te de görünür.
- **Uç noktalar:**
  - `GET /health` → `{ "status":"ok", "models":[...], "whisper":"<yol>" }`
    (models = `models/` içindeki tüm `.bin` adları — dropdown için.)
  - `POST /transcribe` body: `{ audioPath, model, language, maxLen, splitOnWord }`
    → `{ "ok":true, "srtPath":".../temp/transcript.srt", "srt":"<tam SRT>" }`
    (hata: `{ "ok":false, "error":"..." }` + uygun HTTP kodu.)
  - `POST /shutdown` → `{ "ok":true }` (Faz 8); yanıttan sonra servis düzgünce kapanır.
    Tüm uçlarda CORS başlıkları + OPTIONS preflight desteği var.
  - whisper komutu: `-m <model> -f <wav> -l <dil> -osrt -of temp/transcript -ml <maxLen> -sow`
    (`-of` UZANTISIZ; `transcript.srt` üretir. Caption-dostu: `-ml 42 -sow`.)
- **Başlat:** `python3 ~/PremiereWhisper/companion/server.py`  (durdur: o terminalde Ctrl+C)
- İstek senkrondur (whisper bitene kadar bloklar). Servis çok-iş parçacıklı, yani uzun bir
  /transcribe sürerken /health yine yanıt verir.

## Entegrasyon Akışı (Faz 6 — panel ↔ companion)

- **Ağ izni (ÖNEMLİ):** manifest: `"network": { "domains": "all" }`. Panel `localhost`
  çağırır (UXP IP'ye izin vermez). CORS: companion tüm yanıtlarda
  `Access-Control-Allow-Origin: *` gönderir ve OPTIONS preflight'ı karşılar.
  **Manifest değişikliği için UDT'de Unload→Load (Reload yetmez), gerekirse Premiere restart.**
- **Panel açılışı / "Yenile":** `GET /health` → model listesi dropdown'a doldurulur,
  companion durum satırı güncellenir. Bağlantı reddedilirse "companion çalışmıyor" uyarısı.
- **"Transkribe Et" (tek buton, 3 aşama):**
  1. Aktif sekansın sesi `temp/sequence_audio.wav`'a aktarılır (Buton A çekirdeği yeniden kullanılır).
  2. `POST /transcribe` `{ audioPath, model(dropdown), language(dropdown), maxLen:42, splitOnWord:true }`
     → companion SRT döndürür (`transcript.srt`'yi de yazar).
  3. Dönen SRT `Project.importFiles` ile projeye alınır.
  Aşamalar çıktı alanında canlı gösterilir; işlem sürerken butonlar kilitlenir ("İşleniyor…").
- **Caption izi (elle):** import sonrası kullanıcıya net talimat: *"Project panelindeki
  'transcript.srt' öğesini timeline'da bir caption (Subtitle) izine sürükleyin."*
  (UXP programatik bağlamayı desteklemiyor — Faz 4'te doğrulandı.)
- **Önkoşul:** Transkribe etmeden ÖNCE companion çalışıyor olmalı — artık panelin
  "▶ Başlat" butonuyla görünmez başlatılabiliyor (Faz 8); elle Terminal'e gerek yok.

## Native Transcript Paritesi + Diarization (tamamlandı)

Panel artık native "Text > Transcript" sekmesine yakın:
- **Companion `/transcribe`** artık `transcript` (Adobe-format, kelime düzeyli) + `srt` döndürüyor.
  whisper `-ojf` → token→kelime gruplama → Adobe JSON. `temp/transcript_adobe.json` diske yazılır
  (native menüden "Import Static Transcript" ile içe alınabilir — bu YOL ÇALIŞIYOR; UXP'nin
  `createImportTextSegmentsAction` API'si stabil 26.0'da çalışmadığı için native köprü budur).
- **Panel Transcript görünümü:** segment başına bir satır (konuşmacı + zaman + metin) — native gibi.
- **Düzenleme (hepsi otomatik `transcript_adobe.json`+`srt`'ye yazılır):** satır içi metin düzenleme,
  konuşmacı adı değiştirme (tüm satırlara), satır sil, sonrakiyle birleştir, pause `[...]` göstergesi,
  düşük-güven kelime vurgusu (+ özel hover tooltip), arama.
- **Diarization (pyannote, GERÇEK konuşmacı ayrımı) — KURULU & ÇALIŞIYOR:**
  - İzole venv: `~/PremiereWhisper/diarization/` (Python 3.12, pyannote.audio 4.0.4 + torch).
    Kurulum: `bash diarization/setup.sh <HF_TOKEN>`. Model: `pyannote/speaker-diarization-community-1`.
  - `companion/server.py` stdlib kalır; `diarize.py`'yi subprocess çağırır → konuşmacı aralıkları
    `[{start,end,speaker}]` → her whisper kelimesine konuşmacı atanır (zaman ortası örtüşmesi),
    segmentler konuşmacıya göre bölünür → çoklu `speakers[]` ("Konuşmacı 1/2/…").
  - `/health` → `diarization:{available,reason}`. `/transcribe` body `diarize:true/false`.
    Yanıt: `diarized`, `speakerCount`, `diarizeWarning`. Kurulu değilse/başarısızsa → tek konuşmacıya düşer.
  - Panelde "Konuşmacıları ayır" anahtarı (yalnızca available ise etkin). Gerçek veriyle doğrulandı:
    test.wav 2 konuşmacıya doğru bölündü.
  - **Konuşmacı menüsü (satıra tıkla):** "↦ Konuşmacı X'e taşı" (SADECE o satırı yeniden atar),
    "＋ Yeni konuşmacıya taşı", "✎ Yeniden adlandır…" (global). Yeniden-atama ile adlandırma ayrıldı.
  - **Yumuşatma (server.py):** `A-B-A` tek-kelimelik izole konuşmacı geçişlerini `A-A-A`'ya çevirir
    → pyannote'un erken/kısa hatalı geçişlerini azaltır.

## Word-by-Word (karaoke) altyazı — Faz 1 TAMAMLANDI (bkz. docs/PLAN_WORD_BY_WORD.md)
- **Hassas zamanlama:** companion `/transcribe` `dtw:true` → whisper `-dtw <preset>` (preset model
  adından: `ggml-large-v3-turbo.bin`→`large.v3.turbo`; bilinmiyorsa atlanır). Transcript sekmesinde
  "Hassas kelime zamanlama (--dtw)" sp-checkbox (vars. açık). Cross-attention DTW → ~100–300ms.
- **Caption modu:** Captions'ta **"Mod" sp-picker** (Standart / Kelime kelime). Kelime kelime'de
  standart sliderlar gizlenir; `wordByWordCues()` her kelimeyi (1/2/3 grup) ayrı cue yapar.
  - **Boşluk modu:** Doldur (sonraki kelimeye dek görünür; duraklama eşiği üstünde BOŞ ekran) /
    Tam (gerçek aralık). + Duraklama eşiği + Min. görünüm süresi (0=gerçek) sliderları.
  - SRT'de cue'lar arası boşluk = boş ekran (susunca altyazı yok). Kare bazlı zaman kodu hazır.
- **DTW GERÇEKTE ÇALIŞMIYORDU (düzeltildi):** whisper.cpp `-dtw`'yi flash attention ile
  desteklemiyor → `t_dtw` hep -1 kalıyordu, biz kaba `offsets`'i okuyup KAYMA yaşıyorduk. Çözüm:
  companion `-nfa -dtw <preset>` gönderiyor (flash kapalı). `_group_tokens_to_words` artık
  `t_dtw`'yi (SANTİSANİYE, token-sonu; önceki token=başlangıç → bitişik) kullanıyor; yoksa
  offsets'e düşüyor. Segment start/end de kelimelerden türetiliyor.
- **FAZ 2 wav2vec2 forced alignment TAMAMLANDI (Türkçe kanıtlı, <100ms):**
  `torchaudio.pipelines.MMS_FA` (Meta MMS, 1100+ dil) diarization venv'inde ZATEN var (torchaudio
  2.11). `diarization/align_mms.py`: ses + kelime listesi → her kelimeye gerçek start/end
  (Türkçe→romanize: ç,ğ,ı,ö,ş,ü→c,g,i,o,s,u; sözlük a-z'+-). Companion `run_alignment`/
  `apply_alignment` (diarize desenini taklit, aynı venv), `/transcribe` `align:"wav2vec2"` →
  whisper kelime zamanlarını DEĞİŞTİRİR; `/health` `alignment:{available,reason}`. DTW'nin aksine
  GERÇEK boşluklar (duraklamalar) korunur. Model ~1.18GB ilk çalıştırmada indi (cache'de).
- **Panel zamanlama seçici:** Transcript'te `timingPicker` sp-picker: Standart / Hassas (DTW) /
  En hassas (wav2vec2). `_timingMode()` → POST `dtw`/`align`. Yanıtta `aligned`/`alignWarning`.
- **Akıllı varsayılan + uyarı:** `updateTimingDefault` (/health `alignment.available`) varsayılanı
  bir kez wav2vec2'ye (kurulu değilse DTW) çeker. `state.transcriptTiming` saklanır; Captions'ta
  "Kelime kelime" + transkript "standard" zamanlamayla yapılmışsa kaymaya karşı nazik uyarı.
- **Flash attention / CoreML kararı:** `-nfa` SADECE DTW modunda (flash kapalı zorunlu). Standart
  ve wav2vec2'de flash AÇIK (hızlı). wav2vec2 = hızlı whisper + ayrı MMS → DTW'yi her açıdan yener.
  CoreML GEREKMİYOR: Homebrew build `COREML=0`, Metal aktif; turbo decoder-ağırlıklı, kurulum
  karmaşası kazançtan fazla. Metal yeterli.
- **fps DÜZELTİLDİ:** bu build'de `SequenceSettings.getVideoFrameRate` runtime'da YOK ("metodu yok").
  Yedek: `Sequence.getTimebase():Promise<string>` (tick/kare) → fps =
  `TickTime.TIME_ONE_SECOND.ticksNumber / timebase`. ppro.d.ts ile teyit. Artık 30fps doğru okunur.
- **KÖK NEDEN — Track'te kelimeler "birleşik" görünüyordu:** Premiere kuralı "captions cannot
  overlap". DTW bazı kelimelere `from==to` (SIFIR süre) verince SRT'de sıfır süreli cue oluşuyordu
  (ör. `00:00:09,920 --> 00:00:09,920 Bizim`). Premiere sıfır süreli caption'a varsayılan süre
  atayıp sonrakilerin üstüne bindiriyor → kelimeler üst üste yığılıyor. **Düzeltme:** hem
  `wordByWordCues` hem `finalizeCueTiming` artık her cue'ya pozitif taban süre (HARD_MIN 0.08s)
  verip asla sonraki cue'nun başını geçmiyor (çakışma yok). Sıfır süreli cue üretilmiyor.
- **fps teşhisi:** `getSequenceFps` 30fps sekansta 25 (fallback) döndü. API doğru
  (`getSettings():Promise<SequenceSettings>` → `getVideoFrameRate():FrameRate` → `.value`=fps,
  ppro.d.ts ile teyit). Hangi adımın düştüğünü görmek için `_fpsDiag` + ticksPerFrame yedeği
  eklendi; caption mesajında gösteriliyor. Cosmetic (SRT ms-bazlı, birleşme nedeni DEĞİL).

## Şu Anki Durum

**Native Transcript paritesi TAMAMLANDI** (düzenleme + diarization + ⋯ menüsü + playhead + split).
- **⋯ menüsü:** Dışa aktar (SRT/WebVTT/CSV/TXT/Adobe-JSON; kaydet diyaloğu varsa onu, yoksa `temp/`),
  Görünüm (duraklama/düşük-güven göster-gizle), Arama (tam kelime/büyük-küçük), Oynatmayı takip et.
- **Playhead senkronu:** zamana tıkla → `sequence.setPlayerPosition(TickTime.createWithSeconds(s))`.
  "Oynatmayı takip et" açıkken `getPlayerPosition` 400ms'de bir okunur, aktif satır vurgulanır + scroll.
- **Satır böl (split):** satırda "✂ Böl" → kelimeye tıkla → o kelimeden ikiye böler (zamanlar kelimeden).
- Tüm düzenlemeler `transcript_adobe.json` + `transcript.srt`'ye otomatik yazılır.

## Captions sekmesi + gated finalize (TAMAMLANDI — bkz. docs/PLAN_CAPTIONS.md)
**Kök sorun:** "Transkribe Et" anında `importFiles` ile SRT'yi projeye almak → Premiere SRT'nin
KOPYASINI içe alıyor; sonradan diskteki dosyayı güncellesek de proje kopyası BAYAT kalıyor.
**Çözüm — iki fazlı (gated) iş akışı + Captions sekmesi:**
- **Sekmeler:** Transcript | Captions (panel üstünde).
- **Transcript:** transkribe → düzenle/gözden geçir. **OTOMATİK import YOK** (kaldırıldı).
- **Captions sekmesi:** ayar çubuğu (Maks. uzunluk 7–72, Min. süre 1.2–6sn, Boşluk 0–10 kare,
  Tek/Çift satır) → "Transkriptten Caption Oluştur" → `segmentCaptions()` kelime düzeyli veriden
  cue üretir (uzunluk/satır + eos paketleme, sonra min-süre/gap düzeltme; fps `getVideoFrameRate().value`).
  Cue listesi DÜZENLENEBİLİR (satır içi metin; Shift+Enter alt satır).
- **"Projeye Aktar (.srt)":** cue'lardan SRT → TAZE benzersiz ad `PremiereWhisper_<sekans>_<tarih_saat>.srt`
  → `importFiles` ile projeye. Benzersiz ad → asla bayat kopya. Kullanıcı bunu Track'e sürükler.
- **Playhead düzeltmesi:** `seekToSeconds` sertleştirildi (aktif sekans + tam TickTime +
  `setPlayerPosition` dönüş kontrolü + teşhis). New World: implicit coercion yok.
  **UYARI:** UXP'de setPlayerPosition/getPlayerPosition bilinen şekilde KIRILGAN (forum: bayat
  konum, odak bağımlı). Teşhis her tıklamada dönüş değerini gösterir; kullanıcı build'inde
  güvenilir çalışmayabilir — kritik özellik değil.
- **Captions:** **"Transkript satırlarını koru"** (her segment=bir caption; ayarlar gizlenir) ve
  **"Konuşmacı adını ekle"** ("Konuşmacı N: …"; segmentasyon konuşmacı değişiminde de böler).
  `captionsFromSegments()` keep-transcript modu.
- **SPECTRUM UI MİGRASYONU (kullanıcı onaylı):** form kontrolleri native Spectrum UXP
  bileşenlerine geçti (kendi CSS savaşına son): **sp-slider + sp-textfield** (senkron; native
  `<input type=range>`'in "3 konuma snap" bug'ı çözüldü), **sp-picker** (Satır: Tek/Çift),
  **sp-checkbox** (diarize/keep/speaker — okunaklı etiket), **sp-button** (native pill aksiyonlar:
  cta/primary/secondary). Sekmeler `<div>` kaldı (sp-tabs YOK) — font 14px, aralık 26px.
  Değer okuma: `sp-slider.value`/`sp-textfield.value`/`sp-checkbox.checked`/`sp-picker.value`.

## UI/UX cilası — sadeleştirme turu (TAMAMLANDI, kullanıcı onaylı)
Kullanıcı "proje nihai sonucuna yaklaştı" deyip görsel/akış iyileştirmeleri istedi. Araştırma + plan +
AskUserQuestion ile 3 fork karara bağlandı, sonra uygulandı. **Panel-only (companion değişmedi) → UDT Reload yeter.**
- **Panel boyutu:** `manifest.json` → `preferredFloatingSize 425×520`, `preferredDockedSize 340×520`,
  `minimumSize 300×340` (artık küçücük/bozuk açılmıyor). Doğrulandı: bu alanlar başlangıç boyutunu belirler.
- **Üst başlık çubuğu KALDIRILDI** (panel sekmesi zaten "Premiere Whisper" yazıyor; dikey alan kazanıldı).
  ⋯ taşma menüsü kaybolmasın diye **arama satırına** taşındı (native gibi: `[🔍 ara] [⋯]`).
- **"Dil" seçici KALDIRILDI** — `getSelectedLanguage()` artık sabit `"auto"` döner (modeller dili iyi seçiyor).
- **Arama kutusu siyahlığı:** düz `<input>` kendi koyu UA arka planını basıyordu → `.search-input`
  `background-color: var(--surface)` ile panele uyduruldu (hem Transcript hem Captions).
- **Boşluklar (UXP flex gap'i sp-* arasında atlıyor → açık margin):** Model↔Yenile (`field-row` gap 10 +
  margin), Transkribe Et (`margin-top:6`), bağlantı satırı (`margin-top:8`), slider↔sayı kutusu (gap 14 + margin).
- **Bağlantı durumu (fork#2):** "Companion bağlı (2 model · whisper:/opt…)" → **renkli nokta + düz metin**
  (`● Hazır`/`● Bağlantı yok`); teknik ayrıntı yalnız tooltip'te (`setCompanionStatus(msg, kind, detail)`).
  "Companion" jargonu tüm durum etiketlerinden ayıklandı. Başlat/Durdur butonu hep görünür.
- **Captions Mod (fork#1): 3'lü native segmented `sp-radio-group`** (UXP v4.1+): Standart / Transkripti koru /
  Kelime kelime. **"Transkript satırlarını koru" checkbox'ı KALDIRILDI → artık bir mod** (`keep`).
  `readRadioGroup(id, fallback)` (`.selected` → yedek: checked çocuk). `keep` modunda standart ayarlar gizlenir.
- **"Satır" dropdown → `sp-radio-group`** (Tek/Çift satır; native image-49 görünümü).
- **Slider yanı sayı kutuları sp-textfield → düz `<input class="num-input num-box">`** — `text-align:center`
  sp-textfield shadow-DOM'da tutmuyordu; düz input'ta sayı %100 ortalanır. `wireSliderPair` aynen çalışıyor.
- **Durum mesajları sadeleştirildi** (yol/`/health`/"başlatıcı henüz dönmedi" gibi teknik kırıntılar atıldı).
- **Debug araçları (fork#3): varsayılan GİZLİ**, gizli kapı: "Durum" etiketine 2 sn'de 5 tık → `#debugSection` açılır.

Olası sonraki işler (opsiyonel): word-by-word "stil" katmanı (vurgulu aktif kelime / MOGRT karaoke),
tercih hatırlama, transkripsiyon iptal, gerçek projede saha testi.
