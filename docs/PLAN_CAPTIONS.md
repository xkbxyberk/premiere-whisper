# Captions Sekmesi + "Create captions from transcript" — Plan

> Vizyon (kullanıcı): native Premiere'deki gibi, Transcript'i gözden geçir → **Captions
> sekmesinde** "Create captions from transcript" ayarlarıyla (max uzunluk, min süre, boşluk,
> satır sayısı) altyazıyı OLUŞTUR → nihai `.srt`'yi al → Track'e sürükle. Bu ayarlar bizim
> eklentimizde GERÇEKTEN çalışmalı. Elimizde kelime düzeyli zamanlama olduğu için yapılabilir.

## 1) Araştırma — Adobe ayar semantiği (doğrulandı)
- **Maximum length in characters:** SATIR başına maks. karakter. Varsayılan 42, aralık 7–72.
- **Minimum duration in seconds:** her caption en az bu kadar görünür. Varsayılan 3.0, aralık 1.2–6.0.
- **Gap between captions (frames):** ardışık caption'lar arası min boşluk (KARE). Varsayılan 0, max 10.
- **Lines:** Single (1) / Double (2) → caption başına maks. satır sayısı.
- **Kare hızı:** `(await sequence.getSettings()).getVideoFrameRate().value` (fps) — gap kare→sn için.

## 2) UI: Transcript | Captions sekmeleri
- Panel üstüne iki sekme (native gibi): **Transcript** (mevcut) ve **Captions** (yeni).
  (Graphics gerekmez.)
- Transcript sekmesi: bugünkü görünüm (transkribe/düzenle/gözden geçir). **Otomatik import YOK.**
- Captions sekmesi: aşağıdaki durumlar.

## 3) Captions sekmesi durumları
- **Boş (henüz caption yok):** ortada "Transkriptten Caption Oluştur" butonu (+ ayarlar).
  (Native'deki "Create new caption track" UXP'de mümkün değil → koymuyoruz; "Import from file"
  ileride opsiyonel.)
- **Oluşturulduktan sonra:** numaralı caption cue listesi (sıra no + giriş/çıkış zaman kodu +
  metin) — native Captions sekmesi gibi. (v1 salt-okunur/temel; düzenleme sonra.)
- Üstte: **"Ayarlar"** (Create captions dialog) ve **"Projeye Aktar (.srt)"**.

## 4) "Create captions" ayar paneli (GERÇEK çalışır)
Native diyaloğundaki işlevsel 4 ayar (stil/preset/format şimdilik dışı — SRT çıktısı için
gerekmiyor):
- **Maks. uzunluk (karakter/satır):** sayı/kaydırıcı, 7–72, vars. 42.
- **Min. süre (sn):** 1.2–6.0, vars. 3.0.
- **Boşluk (kare):** 0–10, vars. 0.
- **Satır:** Tek / Çift.
- "Oluştur" → segmentasyon çalışır → cue listesi dolar.

## 5) Caption segmentasyon algoritması (çekirdek)
Girdi: DÜZENLENMİŞ transkriptin kelime akışı `[{text, start, end, eos}]` + ayarlar + fps.

**Pass 1 — paketleme (uzunluk/satır + cümle duyarlı):**
- Kelimeleri sırayla gez; mevcut caption'a ekle:
  - Son satıra eklenince satır uzunluğu ≤ maxLen ise ekle.
  - Aşıyorsa ve caption'da satır sayısı < maxLines ise YENİ SATIR aç.
  - Aşıyorsa ve satırlar dolmuşsa caption'ı KAPAT, kelimeyle yeni caption başlat.
- Kelime `eos` (cümle sonu) ise caption'ı kapat (okunabilirlik; native cümle-duyarlı).
- Her caption: doğal `start = ilk kelime.start`, `end = son kelime.end`, `lines[]`.

**Pass 2 — zamanlama düzeltme (min süre + gap):**
- `gapSec = gapFrames / fps`.
- Her cue için: `end = max(end, start + minDur)`, ama `end ≤ (sonraki.start − gapSec)` olacak
  şekilde kıs (taşma olmasın). Son cue'da üst sınır sekans sonu/serbest.
- `end ≥ start` garanti.

**Çıktı:** `cues = [{ index, start, end, lines:[...], text: lines.join("\n") }]`.

## 6) Nihai SRT (gated finalize, taze ad)
- Captions sekmesinde **"Projeye Aktar (.srt)"**:
  1. Cue'lardan SRT üret (her cue = bir blok; çift satır → metin içinde `\n`).
  2. **Taze, benzersiz adlı** dosya: `temp/PremiereWhisper_<sekans>_<YYYY-MM-DD_HHMM>.srt`.
  3. `project.importFiles([taze_srt], true, null, false)` → projeye al.
  4. Kullanıcıya: "… .srt projeye eklendi; timeline'da bir caption izine sürükleyin."
- Benzersiz ad → asla bayat kopya. (Kullanıcı onayı.)
- (Caption-dostu SRT/VTT artık BURADAN üretilir; ⋯ menüsündeki ham transcript export'ları
  TXT/JSON için kalır.)

## 7) İş akışı (uçtan uca)
1. **Transcript:** Transkribe Et → düzenle/gözden geçir (otomatik import yok).
2. **Captions:** "Transkriptten Caption Oluştur" → ayarlar (max/min/gap/lines) → cue listesi.
3. **Projeye Aktar (.srt)** → taze SRT + import → Track'e sürükle.
Native ile birebir: Transcript → Create captions → Captions → kullan.

## 8) Playhead düzeltmesi (ayrı bug)
- `seekToSeconds`'ı sertleştir: aktif sekansı doğrula, `createWithSeconds` ile tam TickTime,
  `setPlayerPosition` dönüşünü (boolean) kontrol et + teşhis (sekans adı + sonuç) göster.
- Forum: aktif sekans null olmamalı; New World tip dönüşümü → tam TickTime tipi şart.

## 9) Uygulama sırası
1. Playhead düzeltmesi (küçük, bağımsız).
2. Transcript'ten otomatik import'u KALDIR (gated'e geç).
3. Sekme altyapısı (Transcript | Captions).
4. Captions: boş durum + Create captions ayarları + segmentasyon + cue listesi.
5. "Projeye Aktar (.srt)" (taze ad + import) Captions sekmesine.
6. Test: gerçek sekansta uçtan uca.
