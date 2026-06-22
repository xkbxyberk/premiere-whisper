# UI/UX Native Overhaul — Plan

> Hedef: Captions/Transcript sekmelerini native Premiere "Text" paneline gerçekten benzetmek.
> Kullanıcı geri bildirimi: slider 3 konuma snap; checkbox etiketleri okunaksız/sıkışık;
> "Çift satır" dropdown olmalı; keep-transcript seçilince ayarlar gizlenmeli; sekme fontu
> büyük+aralıklı; playhead çalışmıyor.

## Kök neden (araştırma)
Form kontrollerini elle CSS ile yapıp UXP'nin native render'ıyla savaşıyoruz:
- `<input type=range>` → UXP'de 3 konuma snap (bilinen bug). Manuel yazınca thumb doğru kayıyor.
- `<button>` → UXP gri yuvarlak çiziyor (tab/aksiyon).
- `<input checkbox>` + `<span>` → sıkışık, soluk, okunaksız etiket; label+span boşlukları yapışık.

## Çözüm: Spectrum UXP bileşenleri (sp-*)
Bunlar Premiere tasarım sistemiyle OTOMATİK native render olur (koyu tema, boşluk, sürükleme).
Doğrulanan mevcut: **sp-slider, sp-checkbox, sp-dropdown, sp-textfield, sp-radio-group, sp-divider,
sp-progressbar** (+ zaten kullandığımız sp-picker). **sp-tabs YOK** → tab'ler özel div kalır.
Kaynak: ui-kitchen-sink. Örnek: `<sp-slider min="7" max="72" value="42" step="1" variant="filled">`,
`<sp-checkbox checked>Etiket</sp-checkbox>`, `<sp-dropdown>…sp-menu slot=options…</sp-dropdown>`.

## Yapılacak değişiklikler

### 1) Slider'lar → sp-slider + sp-textfield (senkron) — ANA SORUN
- maxLen `sp-slider(7–72, step1)` + `sp-textfield`, minDur `sp-slider(1.2–6, step0.1)` + textfield,
  gap `sp-slider(0–10, step1)` + textfield. İkisi senkron (sürükle VE yaz). Snap bug'ı biter.
- Değer etiketi sp-slider'ın kendi label'ında (yapışık metin sorunu biter).

### 2) Lines → sp-dropdown (Tek / Çift)
Native "Lines" gibi açılır menü.

### 3) Checkbox'lar → sp-checkbox
"Transkript satırlarını koru", "Konuşmacı adını ekle", "Konuşmacıları ayır" → native sp-checkbox
(okunaklı etiket, doğru boşluk). Sıkışık/soluk sorunu biter.

### 4) Keep-transcript → ayar grubunu GİZLE
İşaretliyse maxLen/minDur/gap/lines bloğu `display:none` (soluklaştırma değil — tamamen gizlenir).

### 5) Sekmeler (sp-tabs yok → özel div, iyileştir)
Font 14px, aralık ~24px, aktif: beyaz + 2px accent alt çizgi, pasif: gri, hover. Üstte ince ayraç.

### 6) Tipografi geçişi (native ölçüler)
Sekme 14 · gövde 13 · etiket 12 · ikincil 11. Kontroller arası ~12–14 boşluk. Bölüm ayraçları.
Cue listesi: numara(gri) + giriş/çıkış zaman kodu + metin(beyaz 13), bol satır dolgusu — native gibi.

### 7) Aksiyon butonları (KARAR GEREKLİ)
Native "Create captions" diyaloğu mavi PILL buton kullanıyor. Seçenek:
- (a) `sp-button` (native pill, Adobe stili) — tutarlı native, ama yuvarlak.
- (b) mevcut özel düz `.btn` (4px) — daha köşeli ama UXP gri çizebiliyor.
Öneri: aksiyonlar için sp-button (native pill); ikon/tab'ler özel div.

### 8) Playhead (dürüst durum)
Araştırma: UXP `setPlayerPosition`/`getPlayerPosition` dokümante şekilde KIRILGAN (bayat konum,
odak bağımlı; forum). API var ama bu build'de güvenilir olmayabilir. Plan:
- Teşhisi koru; dönüş değerini gör. `true` ama kıpırdamıyorsa → Premiere odak/yenileme sınırı
  (bizim elimizde değil). Kritik özellik değil; gerekirse "deneysel" etiketiyle bırakırız.
- Tek bir alternatif denenebilir: her tıklamada aktif sekansı yeniden çöz + (varsa) program
  monitörünü hedefle. Sonuç teşhise göre.

## Migrasyon sırası (güvenli, aşamalı)
1. **Captions ayar çubuğu** → sp-slider + sp-dropdown + sp-checkbox + keep-transcript gizleme (ana şikâyet).
2. **Sekme + genel tipografi** geçişi (native ölçüler).
3. (Opsiyonel) diğer kontroller (diarize checkbox, aksiyon butonları) → Spectrum, tam tutarlılık.

## Risk
sp-slider/sp-textfield Premiere UXP'de render olmalı (sp-picker çalışıyor → büyük olasılıkla sorunsuz).
Kullanıcının build'inde doğrulanır; bir bileşen hatalıysa o kontrol için yedek (custom) kullanılır.
