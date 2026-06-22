# İş Akışı Düzeltmesi — Gated Export + Playhead

## Sorun 1: SRT bayatlığı (kök neden)
"Transkribe Et" anında `Project.importFiles([transcript.srt])` ile SRT projeye alınıyor.
Premiere o anda SRT'nin bir KOPYASINI proje içine kopyalıyor. Sonradan diskteki dosyayı
güncellesek de projedeki kopya değişmiyor → kullanıcı Track'e BAYAT SRT sürüklüyor.

## Çözüm: iki fazlı iş akışı (gated finalize)
- **Faz 1 (Transkribe & Düzenle):** "Transkribe Et" → panelde göster. **OTOMATİK import YOK.**
  Düzenlemeler diskteki çalışma dosyalarına yazılır (`transcript_adobe.json` + `transcript.srt`).
- **Faz 2 (Sonlandır):** Yeni buton **"Projeye Aktar (.srt)"**:
  1. O anki düzenlenmiş transkriptten **TAZE, benzersiz adlı** SRT yaz:
     `temp/PremiereWhisper_<sekans>_<YYYY-MM-DD_HHMM>.srt`
  2. `project.importFiles([taze_srt], true, null, false)` ile projeye al.
  3. Kullanıcıya: "… .srt projeye eklendi; timeline'da bir caption izine sürükleyin."
  - Benzersiz ad → asla bayat kopya; her sonlandırma temiz ve güncel öğe.

### Uygulama
- `runTranscribe`'tan **import adımını KALDIR** (3/3 artık "import" değil).
- Yeni `finalizeToProject()` + buton (ana akış altında, transcript varken etkin).
- Çalışma dosyası auto-save (her düzenlemede) AYNEN kalır.

## Sorun 2: Playhead çalışmıyor
`Sequence.setPlayerPosition(TickTime)` timeline playhead'i için doğru (örnek + d.ts teyit).
Bilinen tuzaklar (forum): aktif sekans null olmamalı; New World'de tip dönüşümü gevşek değil.
- `seekToSeconds`'ı SERTLEŞTİR: aktif sekansı doğrula, `createWithSeconds` ile tam TickTime,
  `setPlayerPosition` dönüşünü (boolean) KONTROL et ve teşhis göster (sekans adı + sonuç).
- Test sonucuna göre kök nedeni (false dönüyor mu / odak mı) kesinleştir.

## (Opsiyonel sonraki) Captions önizleme sekmesi
UXP caption izine programatik yazamıyor → gerçek çıktı = Track'e sürüklenen SRT. İleride
panelde "Captions önizleme" (cue listesi) eklenebilir; şart değil.
