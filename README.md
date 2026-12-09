# Premiere Whisper

**Adobe Premiere Pro için yerel/çevrimdışı transkripsiyon ve altyazı — Türkçe öncelikli, [whisper.cpp](https://github.com/ggml-org/whisper.cpp) ile.**
*Local/offline transcription & subtitles for Adobe Premiere Pro — Turkish‑first, powered by whisper.cpp.*

Sesin **bilgisayarından hiç çıkmaz** — bulut yok, yükleme yok. Sekans sesini tamamen kendi makinende yazıya döker; düzenlenebilir bir transcript ve Premiere‑native caption üretir. İsteğe bağlı olarak **akustik‑hassas kelime zamanlaması (wav2vec2)** ve **konuşmacı ayrımı (pyannote)** eklenebilir.

---

## English (summary)

Premiere Whisper is a UXP panel for Premiere Pro that transcribes your sequence audio **entirely on your own machine** (no cloud, no upload). It produces an editable transcript and Premiere‑native captions, with optional precise word timing (wav2vec2) and speaker diarization (pyannote).

- **100% local** after a one‑time model download — your audio never leaves your computer.
- **Editable transcript** (split / merge / delete / edit rows) with **automatic wav2vec2 re‑alignment** when you edit a line.
- **Captions**: standard, keep‑transcript, and word‑by‑word (karaoke) modes.
- **Optional advanced features** installed on demand from inside the panel (precise timing + speaker separation).
- **macOS (Apple Silicon)**, **Premiere Pro 25.6+**.

**Install:** download **one file** — the Companion installer (`.pkg`) — from [Releases](../../releases). It installs **both** the engine and the Premiere panel automatically (no Creative Cloud step, no admin password). Follow the Turkish step‑by‑step guide below (the in‑panel guidance is in Turkish).

---

## Özellikler

- 🔒 **%100 yerel / çevrimdışı** — ilk model indirmesinden sonra internet gerekmez; sesin asla yüklenmez.
- 🇹🇷 **Türkçe öncelikli** — `large‑v3` / `large‑v3‑turbo` modelleriyle yüksek doğruluk.
- ✍️ **Düzenlenebilir transcript** — satırları **Böl / Birleştir / Sil**, metni düzenle. Metni değiştirince o satır **otomatik wav2vec2 ile yeniden hizalanır** (zamanlar hassas kalır).
- 🎬 **Caption modları** — Standart, Transkripti koru, **Kelime kelime (karaoke)**.
- 🎯 **Kelime zamanlama** — Standart / Hassas (DTW, ~100–300 ms) / **En hassas (wav2vec2, <100 ms)**.
- 🗣️ **Konuşmacı ayrımı** — kim ne zaman konuştu (pyannote, opsiyonel).
- 🧩 **Panelden tek‑tık kurulum** — model indirme ve gelişmiş özellikler panel içinden, terminal gerekmez.

## Gereksinimler

| | |
|---|---|
| İşletim sistemi | **macOS — Apple Silicon (M1/M2/M3/M4)** |
| Premiere Pro | **25.6.0+** (UXP destekli) |
| Disk (çekirdek) | ~2 GB (companion ~25 MB + 1 model ~1.5 GB) |
| Disk (gelişmiş) | +~3–5 GB (torch + pyannote) — yalnız istersen |
| İnternet | Yalnız ilk model/paket indirmesinde |

> Windows desteği yol haritasında (sonraki sürüm). Şimdilik Apple Silicon.

## Kurulum

**Tek paket her şeyi kurar** — hem motoru (companion) hem paneli (eklenti). Creative Cloud'da ayrıca bir şey yüklemene, `.ccx` açmana gerek yok.

### 1) Tek kurulum — `.pkg`
1. [Releases](../../releases)'ten `PremiereWhisper-Companion.pkg`'ı indir.
2. Çift tıkla → kur (Uygulamalar klasörüne kurulduğu için **yönetici parolası** istenir).
3. *(İmzasız sürüm; uyarı çıkarsa: Sistem Ayarları → Gizlilik ve Güvenlik → "Yine de Aç".)*
4. Kurulum biter bitmez **motor + panel birlikte** kurulur. Premiere Pro açıksa **kapatıp yeniden başlat** → **Window → Premiere Whisper**.

Motor **Uygulamalar** klasörüne, `/Applications/PremiereWhisper/` altına kurulur (kurulum yönetici parolası ister; önceki sürümün `~/Library/Application Support/PremiereWhisper` kurulumu varsa modeller ve gelişmiş paket yeniden indirilmeden taşınır), oturum açılışında arka planda otomatik başlar (yalnız `127.0.0.1:8765`'i dinler). Panel, Adobe'nin kendi yükleyicisiyle (UPIA) senin kullanıcı profiline kurulur — **Creative Cloud / `.ccx` adımı gerekmez** (ve onun `-2` / `-4` hataları yaşanmaz).

> **Manuel / gelişmiş yol (gerekmez):** İstersen `.ccx`'i ayrıca indirip çift tıklayabilir (Creative Cloud) ya da [UXP Developer Tool](https://developer.adobe.com/premiere-pro/uxp/) ile `plugin/manifest.json`'u Load edebilirsin.

### 2) İlk açılış — model indir
Panel açılınca **"Başlamak için bir model indirin"** der. **Large v3 Turbo** (önerilen, ~1.5 GB) → **İndir**. Bittikten sonra her şey çevrimdışı.

### 3) (Opsiyonel) Gelişmiş özellikler — hassas zamanlama + konuşmacı ayrımı
Panelde **"⚙ Gelişmiş özellikleri kur"** → **Gelişmiş paketi kur** (torch + pyannote, ~birkaç dakika). Bitince **wav2vec2** açılır (token gerekmez).

**Konuşmacı ayrımı** için ücretsiz bir HuggingFace token'ı gerekir — panel seni 4 adımda yönlendirir:
1. Ücretsiz HF hesabı: <https://huggingface.co/join>
2. Token oluştur (Type: **Read**): <https://huggingface.co/settings/tokens>
3. Model lisansını kabul et (**"Agree and access repository"**): <https://huggingface.co/pyannote/speaker-diarization-community-1>
4. Token'ı panele yapıştır → **Kaydet**.

## Kullanım

1. Bir sekans seç → **Transkribe Et**. (wav2vec2 seçiliyse transcript **zaten hassas** zaman damgalıdır.)
2. **Transcript** sekmesinde satırları düzenle (Böl/Birleştir/Sil/metin). Metin düzenlersen zamanlar otomatik yeniden hizalanır.
3. **Captions** sekmesinde mod seç (Standart / Transkripti koru / Kelime kelime) → **Caption Oluştur** → **Projeye Aktar (.srt)**.

## Nasıl çalışır?

```
┌──────────────────────────┐   HTTP (localhost:8765)   ┌───────────────────────────┐
│  UXP PANEL (.ccx)        │ ───────────────────────►  │  COMPANION (.pkg)         │
│  Premiere içi arayüz     │   /health /transcribe …   │  Python + whisper.cpp     │
└──────────────────────────┘ ◄───────────────────────  │  [ops] torch + pyannote   │
                                                        └───────────────────────────┘
```

UXP eklentileri harici bir programı doğrudan çalıştıramaz; bu yüzden ağır iş (whisper.cpp, isteğe bağlı torch/pyannote) yalnız yerel makinede dinleyen küçük bir **companion** servisinde döner. Companion paketle gelen taşınabilir Python + whisper‑cli içerir (kullanıcı hiçbir şey kurmaz).

## Gizlilik

Sesin ve metnin **bilgisayarından çıkmaz**. Companion yalnız `127.0.0.1` (yerel makine) dinler. İnternet **yalnız** ilk model/paket indirmesinde kullanılır; sonrası tamamen çevrimdışıdır.

## Lisans

[MIT](LICENSE) · Üçüncü taraf bileşenler ve lisansları: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
(whisper.cpp MIT · Whisper modelleri MIT · PyTorch BSD · pyannote.audio MIT · `speaker-diarization-community-1` gated/kendi lisansı · wav2vec2 MMS CC‑BY‑NC.)

## Sorun giderme

- **Panel Premiere'de görünmüyor:** Premiere Pro'yu **tamamen kapatıp yeniden aç** (eklenti açılışta yüklenir), sonra **Window** menüsüne bak. `.pkg` paneli zaten kurar; ayrıca `.ccx` kurman gerekmez.
- **`.ccx`'i elle kurarken "Hata kodu -2" veya "-4":** Bu, `.ccx` dosyasıyla **değil**, Creative Cloud'un macOS izinleriyle ilgili bir sorundur. **En kolay çözüm:** `.ccx`'i hiç kullanma — `.pkg` paneli kendisi kurar. Yine de elle kurmak istersen: Sistem Ayarları → Gizlilik ve Güvenlik → **Tam Disk Erişimi**'ne **Creative Cloud** ve **Adobe Desktop Service**'i ekle; ya da terminalden Adobe'nin kendi yükleyicisini kullan:
  ```sh
  "/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent" \
    --install /Applications/PremiereWhisper/PremiereWhisper.ccx
  ```
- **Panel "Bağlantı yok" diyor:** companion çalışmıyor olabilir. Mac'i yeniden başlat ya da `/Applications/PremiereWhisper/StartCompanion.app`'i aç. Log: `/tmp/premierewhisper-companion.log`.
- **wav2vec2 kilitli:** önce **Gelişmiş paketi kur** (torch gerekir; token gerekmez).
- **Konuşmacı ayrımı çalışmıyor:** HF token + model lisansı (4 adım) tamam mı?
- **Kaldırma:** `launchctl bootout gui/$(id -u)/com.premierewhisper.companion; sudo rm -rf /Applications/PremiereWhisper /Library/LaunchAgents/com.premierewhisper.companion.plist`

---

<sub>🤖 Geliştirme sürecinde [Claude Code](https://claude.com/claude-code) kullanıldı.</sub>
