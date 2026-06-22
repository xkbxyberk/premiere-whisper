# Premiere Whisper — "Text Paneli Paritesi" Geliştirme Planı

> Amaç: Eklentiyi, Premiere Pro 26'nın yerleşik **Text** panelinin (Transcript / Captions /
> Graphics) işlevsel zenginliğine olabildiğince yaklaştırmak — ama **yerel/offline** (whisper.cpp)
> kalarak. Bu belge ayrı bir yol haritasıdır; ana bağlam `plugin/CLAUDE.md`.

Bu plandaki HER özellik, resmi `@adobe/premierepro` v26.3.0 TypeScript tip tanımlarına karşı
**fizibilite açısından doğrulanmıştır** (aşağıdaki matris). Hayal/varsayım yok.

---

## ⚠️ GÜNCELLEME — Faz 9 spike sonucu (kararı değiştirir)

**Native panele programatik YAZMA, kullanıcının stabil Premiere 26.0.0 build'inde ÇALIŞMIYOR.**
`createImportTextSegmentsAction` çağrısı hata vermiyor ama transkript bağlanmıyor
(`executeTransaction=true`, `hasTranscript=false`, `exportToJSON`→"Illegal Parameter type"),
hedef gerçek sesli MEDIA klibi olsa bile. ("Import Your Own Transcript" Adobe'de hâlâ beta.)

**AMA JSON formatımız DOĞRU:** aynı dosya Premiere'in native menüsünden
(Text > ⋯ > Import > **Import Static Transcript**) içe aktarılınca SORUNSUZ göründü (Türkçe dahil).

**Karar (kullanıcı onaylı):** Katman A (programatik native enjeksiyon) stabil sürümde
güvenilmez → **BİRİNCİL yol artık Katman B: kendi panelimizi native Transcript sekmesi gibi
zenginleştirmek.** Katman A, opsiyonel "Adobe-JSON dışa aktar → native menüden elle import"
köprüsüne indirgenir (çalışıyor) ve UXP doğrudan-yazma yolu Premiere beta'da yeniden denenir.
Aşağıdaki fazlar bu önceliğe göre okunmalı (Katman B önce).

---

## 0) En kritik bulgu — STRATEJİK DÖNÜŞ

Şimdiye kadar SRT'yi sadece Project paneline import edip kullanıcıya "elle caption izine
sürükle" diyorduk (çünkü UXP caption izine programatik yazamıyor). **Ama daha güçlü bir yol var:**

UXP'de **Transcript API** mevcut ve transkripti **doğrudan klibin/sekansın native transcript
verisine yazabiliyor:**

```js
const ts = ppro.Transcript.importFromJSON(adobeTranscriptJson); // -> TextSegments
project.lockedAccess(() => {
  project.executeTransaction((compound) => {
    compound.addAction(ppro.Transcript.createImportTextSegmentsAction(ts, clipProjectItem));
  }, "Transkript yaz");
});
```

Sonuç: whisper çıktımız Premiere'in **yerleşik Transcript panelinde görünür**, ve oradan
kullanıcı Premiere'in TÜM native özelliklerini (Create captions, text-based editing, speaker
düzenleme, pause silme…) **bedavaya** kullanır. Yani eklentimiz, Premiere'in pahalı/bulut
transkripsiyonunun yerine geçen **yerel AI motoru** olur.

Bunun için whisper'ın **kelime düzeyli** çıktısını (`whisper-cli -ojf`) Adobe'nin Transcript
JSON formatına çeviririz. Format spec'i: `docs/adobe_transcript_format_spec.json`.
**Türkçe (`tr-tr`) desteklenen diller listesinde var.**

---

## 1) Adobe Transcript JSON formatı (doğrulandı)

`Transcript.importFromJSON` şu şemayı bekler (tam spec: `docs/adobe_transcript_format_spec.json`):

```jsonc
{
  "language": "tr-tr",                  // veya "en-us", "??-??" (bilinmeyen)
  "speakers": [                          // en az 1
    { "id": "<uuid-v4>", "name": "Konuşmacı 1" }
  ],
  "segments": [                          // en az 1
    {
      "start": 1.74,                     // saniye
      "duration": 3.79,                  // saniye
      "language": "tr-tr",
      "speaker": "<uuid-v4>",            // speakers[].id referansı
      "words": [                         // en az 1
        {
          "text": "Merhaba",
          "type": "word",                // "word" | "punctuation"
          "start": 1.74, "duration": 0.63,
          "confidence": 1.0,             // 0..1
          "eos": false,                  // cümle sonu mu
          "tags": []                     // ["profanity"] | ["filler"] (opsiyonel)
        }
      ]
    }
  ]
}
```

Desteklenen diller (spec'ten): en-us, en-gb, zh-hk, cmn-hans, cmn-hant, es-es, de-de, fr-fr,
ja-jp, pt-pt, pt-br, ko-kr, it-it, ru-ru, hi-in, nb-no, sv-se, nl-nl, da-dk, id-id, th-th,
vi-vn, ms-my, **tr-tr**, pl-pl, fil-ph, te-in, ml-in, pa-in, **??-??**.

**Whisper → Adobe eşlemesi (companion'da yapılacak):** `whisper-cli -ojf` JSON'u, segment ve
token (kelime) düzeyinde `from/to` ofsetleri (ms) ve `p` (olasılık ≈ confidence) verir. Bunları:
- ms → saniye,
- her token → bir `word` (noktalama işaretleri `type:"punctuation"`),
- `confidence = token.p`,
- `eos` = cümle sonu noktalaması varsa true,
- `filler` tag'i = basit dolgu sözcük listesi (eh, ee, ım, şey…) ile,
ile Adobe formatına çeviririz.

---

## 2) FİZİBİLİTE MATRİSİ (native Text paneli özelliği → UXP'de durum)

Durum kodları: ✅ Native API ile yapılabilir · 🟡 Sadece kendi panelimizde taklit ·
🔴 UXP'de mümkün değil (kullanıcı native panele yönlendirilir).

| # | Native Text paneli özelliği | Durum | Dayanak (UXP API) |
|---|---|---|---|
| 1 | **Sekans sesini yazıya dök** (Transcribe sequence) | ✅ | `EncoderManager.exportSequence` (mevcut) → whisper → `Transcript.createImportTextSegmentsAction` sekansın ClipProjectItem'ına |
| 2 | **Kaynak klipleri yazıya dök** (Transcribe source clips) | ✅ | `ProjectUtils.getSelection` → `ClipProjectItem.getMediaFilePath()` → whisper doğrudan medya dosyasına → transcript yaz |
| 3 | **Transkripti native panele yaz** | ✅ | `Transcript.importFromJSON` + `createImportTextSegmentsAction` |
| 4 | **Transkript zaten var mı / dışa aktar** | ✅ | `Transcript.hasTranscript`, `Transcript.exportToJSON` |
| 5 | **Desteklenen dilleri sor** | ✅ | `Transcript.querySupportedLanguages()` |
| 6 | **Transcript görünümü** (konuşmacı + zaman + paragraf) | 🟡✅ | Native panel zaten gösterir (✅, #3 sonrası). Kendi panelimizde de listeleriz (🟡) |
| 7 | **Arama** (whole word, match case) | 🟡 | Kendi panelimizde JS filtre (mevcut, geliştirilecek) |
| 8 | **Transcript view options** (filler, censored, markers, low-confidence, untranscribed, speakers, pauses + min pause) | 🟡 | Kendi panelimizde görünüm filtreleri; veriyi whisper confidence/timing'den türetiriz |
| 9 | **Konuşmacı adlarını düzenle / ayır** (speaker labeling) | 🟡✅ | Adobe JSON `speakers[]` ile yazarız (✅ tek konuşmacı). Whisper diarization YOK; çok-konuşmacı ayrımı sınırlı (🟡, ileride pyannote opsiyonu) |
| 10 | **Pause (duraklama) tespiti + göster `[...]`** | 🟡 | Kelime zamanlamalarından boşlukları hesaplarız (min pause eşiği). Kendi panelimizde gösteririz |
| 11 | **Pause / kelime sil → timeline'da ripple delete** (text-based editing) | 🟡 | `SequenceEditor.createRemoveItemsAction` (ripple) + word→source-time eşlemesi ile **segment düzeyinde** yapılabilir; Premiere'in kelime-tam fidelity'si zor (sınırlı) |
| 12 | **Transcript düzenle** (Edit active text, metin düzelt) | 🟡✅ | Kendi panelimizde inline düzenleme; değişikliği `createImportTextSegmentsAction` ile geri yazabiliriz (native transkripti güncelleriz) |
| 13 | **Captions sekmesi: caption listesi** | 🟡 | Native panel gösterir; biz kendi panelimizde SRT'den listeleriz (mevcut) |
| 14 | **Caption oluştur / caption izine yaz** (Create captions) | 🔴 | `CaptionTrack` salt-okunur; UXP'de caption izi oluşturma/yazma YOK. **Çözüm:** transkripti yaz (#3) → kullanıcı native "Create captions from transcript"e basar; veya SRT import + elle |
| 15 | **Caption'ları birleştir/böl, +ekle, çevir** | 🔴 | Caption düzenleme API'si yok (CaptionTrack salt-okunur) |
| 16 | **SRT/caption dosyası import** | ✅ | `Project.importFiles` (mevcut) |
| 17 | **Transcript/caption dışa aktar** (Export: SRT/CSV/text) | ✅🟡 | Whisper SRT'yi zaten yazıyoruz; CSV/TXT/JSON'u companion üretebilir |
| 18 | **Caption preset / preferences** (max len, min süre, satır, gap) | 🟡 | whisper `-ml` + companion sonrası işleme ile SRT segmentlemesini kontrol ederiz (kendi diyalogumuz) |
| 19 | **Filler words / censored words listesi** | 🟡 | Companion'da kelime listeleriyle tag'leriz; panelde göster/gizle/sansürle |
| 20 | **Low-confidence words vurgulama** | 🟡 | whisper `confidence` ile düşük olanları panelde renklendiririz |
| 21 | **Markers** | 🟡✅ | `Marker.createAddMarkerAction` ile sekansa/klibe marker ekleyebiliriz (pause/bölüm markerları) |
| 22 | **Follow active monitor / auto-scroll / playhead senk.** | 🟡 | `sequence.getPlayerPosition` okunarak satır vurgulama; tıkla→`setPlayerPosition` (varsa) |
| 23 | **Multichannel audio / "Audio on track: Mix"** | 🟡 | Export preset'i ile mix/kanal seçimi; companion'a kanal parametresi |
| 24 | **Graphics sekmesi** | 🔴 | Kapsam dışı (bu eklentinin amacı değil) |

**Özet:** Transkripsiyon ve transkripti native panele yazma **tamamen mümkün (✅)**. Caption
izine programatik yazma **mümkün değil (🔴)** — ama transkripti yazınca kullanıcı native
"Create captions from transcript" ile bunu tek tıkla kendi yapar. Text-based editing **sınırlı**
(segment düzeyi 🟡). Görsel zenginlik (arama, filtreler, konuşmacı, pause, düşük güven, inline
düzenleme) **kendi panelimizde mümkün (🟡)**.

---

## 3) Mimari

İki tamamlayıcı katman:

### Katman A — Native entegrasyon (asıl değer)
whisper → Adobe Transcript JSON → `Transcript.createImportTextSegmentsAction`. Transkript
Premiere'e "gerçek" olarak girer; native Text paneli ve tüm bağlı özellikler çalışır.
- Companion'a `format=adobe-json` çıktısı eklenir (whisper `-ojf` → Adobe şeması).
- Plugin: hedef ClipProjectItem'ı seçer (kaynak klip ya da sekans), transkripti yazar.

### Katman B — Kendi panelimizde zengin deneyim
Native panele girmeyen ya da bizim panelde de istenen her şey: zengin transcript listesi
(konuşmacı, zaman, pause `[...]`, düşük güven, filler), gelişmiş arama, inline düzenleme,
view options, export. Bu katman, native panele yazmadan da çalışan bir "önizleme + düzenleme"
deneyimi verir; düzenlemeyi sonra native'e yazabilir (#12).

### Companion değişiklikleri
- `-ojf` ile word-level JSON üret; Adobe formatına dönüştür (`/transcribe` yanıtına
  `transcriptJson` alanı ekle; `srt` da kalsın).
- Dolgu/sansür kelime listeleri (TR + EN) ile `tags` üret.
- Opsiyonel ileride: diarization (pyannote) → çok-konuşmacı; ŞİMDİLİK tek konuşmacı.

---

## 4) Fazlı yol haritası

Mevcut durum: Faz 8 bitti (panel içi başlat/durdur, görünmez app). Aşağısı bu planın fazları.

- **Faz 9 — Adobe JSON köprüsü (Katman A çekirdeği).**
  - Companion: whisper `-ojf` → Adobe Transcript JSON dönüştürücü (TR/EN dil kodu eşleme,
    word/punctuation ayrımı, confidence, eos, segment'leme). `/transcribe` → `transcriptJson`.
  - Plugin: aktif sekansı ya da seçili kaynak klibi hedef al; `Transcript.importFromJSON` +
    `createImportTextSegmentsAction` ile native transkripte yaz. Doğrulama:
    `Transcript.hasTranscript` true döner ve native Text panelinde görünür.
  - Kabul: "Transkribe Et" sonrası Premiere'in YERLEŞİK Text > Transcript sekmesinde
    whisper metni Türkçe karakterlerle görünüyor.

- **Faz 10 — Kaynak klip transkripsiyonu (Transcribe source clips).**
  - `getSelection` ile Project panelinde seçili kliplerin `getMediaFilePath()`'i → whisper
    doğrudan medya dosyasına (sekans export'una gerek yok). Her birinin transkriptini yaz.
  - Panelde "Kaynak klipleri yazıya dök" modu (native'deki iki-ikon geçişi gibi).

- **Faz 11 — Zengin transcript görünümü (Katman B).**
  - Konuşmacı + zaman aralığı + paragraf metni; pause `[...]` (min pause eşiği ayarı);
    düşük-güven vurgusu; filler göster/gizle. View options diyalogu.
  - Playhead senkronu: satıra tıkla → oynatma konumuna git; oynatılırken aktif satır vurgusu.

- **Faz 12 — Inline düzenleme + native'e geri yazma.**
  - Panelde metni düzelt, konuşmacı adını değiştir; "Kaydet" → güncellenmiş Adobe JSON'u
    `createImportTextSegmentsAction` ile native transkripte yaz (üzerine).

- **Faz 13 — Caption köprüsü (gerçekçi).**
  - Transkript yazıldıktan sonra: net yönlendirme + (SRT yolu da) "Create captions from
    transcript"i kullanıcı tek tıkla yapsın. SRT import + caption preset diyalogu (max len,
    min süre, satır sayısı) → companion SRT segmentlemesini bu tercihlere göre üretir.

- **Faz 14 — Pause/segment bazlı timeline temizliği (sınırlı text-based editing).**
  - Pause'ları işaretle; seçilenleri `SequenceEditor.createRemoveItemsAction` ile ripple sil
    (segment/track-item düzeyinde). Sınırları net belgele.

- **Faz 15 — Export & cila.**
  - SRT/VTT/CSV/TXT/Adobe-JSON dışa aktarma; marker üretimi; çoklu dil; tercih hatırlama.

- **(Opsiyonel) Faz 16 — Diarization.**
  - Companion'a pyannote tabanlı konuşmacı ayırma (ağır bağımlılık) → gerçek çok-konuşmacı
    `speakers[]`. Ayrı, opsiyonel kurulum.

---

## 5) Önce doğrulanacak riskler (spike'lar)

1. **Transcript yazma gerçekten native panelde görünüyor mu?** (Faz 9 ilk spike) — en kritik.
   `createImportTextSegmentsAction` bir sekansın mı yoksa kaynak klibin ClipProjectItem'ına mı
   bağlanmalı; native Transcript sekmesi hangisini gösteriyor.
2. **`-ojf` token zamanlamaları** caption-dostu segment sınırlarına bölünürken doğru hizalanıyor mu.
3. **getSelection / ClipProjectItem.cast** akışı (kaynak klip hedefleme) — sample'da var, teyit.
4. **Playhead get/set** API adı (`getPlayerPosition` var; set var mı) — Faz 11 öncesi.

---

## 6) Öneri — nereden başlamalı

**Faz 9'un ilk spike'ı** ile başla: tek bir cümlelik elle hazırlanmış Adobe JSON'u aktif
sekansa `createImportTextSegmentsAction` ile yaz ve **native Text panelinde göründüğünü**
kanıtla. Bu tek deney, planın en büyük belirsizliğini (caption yerine transcript'e yazmak)
çözer ve tüm Katman A'yı açar. Çalışırsa, companion'ın Adobe-JSON dönüştürücüsünü ekleyip
uçtan uca bağlarız.

> Not: Caption izine programatik yazma UXP'de yok (🔴) — bu planın hiçbir yerinde "caption'ı
> biz basıyoruz" denmiyor. Bunun yerine transkripti native'e yazıp Premiere'in kendi caption
> üretimini kullanıcıya tek tıkla yaptırıyoruz. Bu, dürüst ve çalışan yol.
