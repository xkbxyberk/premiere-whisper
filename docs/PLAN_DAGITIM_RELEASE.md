# Premiere Whisper — Dağıtım / Yayın (Release) Raporu

> Hazırlanma: 2026-06-22 · Durum: ARAŞTIRMA + STRATEJİ (henüz uygulama YOK)
> Kaynak: Adobe UXP resmi dokümanları + projenin mevcut kod incelemesi.

Bu rapor şu soruları yanıtlar: (1) Projeyi nasıl "derler/paketleriz"? (2) Windows'ta
çalışır mı? (3) Python/torch/pyannote/whisper modelleri/ffmpeg gibi bağımlılıkları
sıradan bir kullanıcı nasıl kurar? (4) Aklına gelmeyen başka neler var?

---

## 0) ÖNCE: 3 KRİTİK UYARI (yayından önce mutlaka)

### 🔴 0.1 — HuggingFace token'ın repoda AÇIKTA (güvenlik açığı)
`diarization/config.json` içinde gerçek bir HF token düz metin duruyor
(`hf_••••` — kısmi, artık iptal edildi). Bu dosyayı topluluğa açarsan **herkes senin token'ını ele
geçirir** (senin adına model indirir, kotanı kullanır, hesabını riske atar).
- **Yapılacak:** Token'ı HEMEN iptal et → https://hf.co/settings/tokens → "Revoke".
- `config.json`'u repodan çıkar, `.gitignore`'a ekle. Token'ı kullanıcı kendi
  kurulumunda girsin (zaten `setup.sh` bunu yapıyor). Repoda yalnızca
  `config.example.json` (token alanı boş) dursun.

### 🔴 0.2 — Her şey SENİN makinene gömülü (taşınabilirlik sıfır)
Proje "çalışıyor" çünkü yollar senin makinene sabitlenmiş. Başka bir Mac'te
bile çalışmaz:
| Yer | Sabit kodlanmış | Sorun |
|---|---|---|
| `StartCompanion.app/.../start` | `/Users/akbay/PremiereWhisper/companion/server.py` | Başka kullanıcıda yok |
| `StartCompanion.app/.../start` | `/Library/Frameworks/Python.framework/Versions/3.14/...` | Python sürümü/yolu farklı |
| `server.py` `find_whisper_binary()` | `/opt/homebrew/bin`, `/usr/local/bin` | Yalnız macOS Homebrew; Windows yok |
| `server.py` `BASE_DIR` | `~/PremiereWhisper` | Kullanıcı klasörü farklı yere kurabilir |
| `diarization/venv/bin/python` | `venv/bin/...` | Windows'ta `venv\Scripts\python.exe` |

### 🔴 0.3 — Panelin companion'ı otomatik başlatması Marketplace'e AYKIRI
Adobe inceleme kuralı (resmi): *"The plugin must not launch external applications
(only browser links are allowed)."* Senin panelin `shell.openPath` ile
`StartCompanion.app`'i açıyor — bu **Marketplace'te ret sebebi**. (Self-hosted
`.ccx` dağıtımında kural senin; ama Marketplace hedefliyorsan mimariyi
değiştirmen gerekir — bkz. Bölüm 5.) İYİ HABER: Adobe **"companion uygulama"**
kalıbını açıkça kabul ediyor; sadece *panel onu doğrudan başlatamaz*.

---

## 1) "Derleme" — UXP eklentisi nasıl paketlenir?

**UXP eklentileri derlenmez; paketlenir.** Çıktı bir `.ccx` dosyasıdır (aslında
içinde `manifest.json` + `index.html/css/js` + `icons/` olan bir ZIP). CEP'teki
`.zxp` dijital imzası ARTIK GEREKMİYOR — büyük kolaylık.

**Nasıl:** UXP Developer Tool (UDT) → eklentiyi listede seç → **•••** → **Package**
→ `PremiereWhisper.ccx` üretir. (`uxp` CLI ile de yapılabilir.)

**Kullanıcı nasıl kurar:** `.ccx`'e çift tıklar → Creative Cloud Desktop açılır →
"Install". (Marketplace dışı ise "bu Marketplace'ten değil" uyarısı çıkar, yine de
Install denir.) Kurumsal için `UPIA` komut satırı aracı var.

> ⚠️ ÇOK ÖNEMLİ: `.ccx`'in İÇİNE modelleri (4 GB), venv'i, `temp/`'i KOYMA. `.ccx`
> sadece arayüzdür (~birkaç yüz KB). Ağır şeyler companion kurulumuyla, panelin
> DIŞINDA gelir. Marketplace `.ccx` adında 45 karakter sınırı var ve dosya adında
> sürüm numarası olmamalı.

---

## 2) Mevcut mimari — iki parça

```
┌─────────────────────────────┐        HTTP (localhost:8765)        ┌──────────────────────────────┐
│  UXP PANEL  (.ccx)          │  ───────────────────────────────►  │  COMPANION  (panel DIŞI)      │
│  HTML/CSS/JS — Premiere içi │   /health  /transcribe  /shutdown  │  Python server.py (stdlib)    │
│  ÇAPRAZ PLATFORM ✓          │  ◄───────────────────────────────  │  → whisper-cli (whisper.cpp)  │
└─────────────────────────────┘                                    │  → [ops] diarization venv     │
                                                                   │     (torch + pyannote + MMS)  │
                                                                   └──────────────────────────────┘
```

- **Panel (UXP):** HTML/CSS/JS. Premiere Windows'ta da aynen çalışır. Sorun panelde
  değil, **companion + bağımlılıklarda**.
- **Companion (`server.py`):** Sadece Python **stdlib** kullanıyor — pip bağımlılığı
  YOK. Bu çok değerli; companion'ı paketlemeyi kolaylaştırır.
- **whisper-cli:** whisper.cpp'nin derlenmiş ikilisi (zorunlu, çekirdek).
- **diarization/ venv (OPSİYONEL):** torch + torchaudio + pyannote.audio (birkaç GB).
  Hem konuşmacı ayrımı hem de wav2vec2 (MMS) hassas hizalama buradan gelir.

**ffmpeg notu:** `server.py`'yi taradım — **ffmpeg'i çağırmıyor**. whisper-cli, sesi
Premiere'in `WhisperWAV.epr` preset'iyle dışa aktardığın WAV'dan doğrudan okuyor.
Yani ffmpeg şu an **zorunlu bir runtime bağımlılığı değil** (senin makinede kurulu
ama companion onu kullanmıyor). Bir endişe daha eksildi.

---

## 3) Windows'ta çalışır mı?

**Panel: evet. Companion + bağımlılıklar: HAYIR, ciddi iş gerektirir.** Premiere
Windows ile macOS aynı UXP motorunu çalıştırır; HTML/CSS/JS aynen çalışır. Kırılan
her şey companion tarafında:

| Konu | macOS (mevcut) | Windows'ta gereken |
|---|---|---|
| Başlatıcı | `StartCompanion.app` (.app bundle) | `.bat`/`.exe` veya bir servis |
| Python yolu | `Python.framework/.../python3` | `py.exe` / gömülü Python |
| whisper-cli | Homebrew `whisper-cli` | whisper.cpp Windows ikilisi (`whisper-cli.exe`) — Homebrew YOK, GitHub release'inden |
| venv python | `venv/bin/python` | `venv\Scripts\python.exe` |
| Kurulum scripti | `setup.sh` (bash) | `.ps1`/`.bat` veya çapraz-platform Python kurucu |
| whisper hızlandırma | Metal (Apple GPU) | Vulkan/CUDA (NVIDIA) ya da CPU |

> Pratik yol: macOS'i **önce** olgunlaştır, Windows'u **2. fazda** ekle. Companion'ı
> tek bir çapraz-platform mantıkla yeniden yazmak (OS algılayan tek kurucu) iki ayrı
> script tutmaktan iyidir.

---

## 4) Bağımlılık zinciri — kullanıcı bunlara nasıl sahip olacak?

Bağımlılıkları **katmanlara** ayırmak şart. Herkes ağır torch/pyannote'u kurmak
zorunda kalmamalı.

### Katman A — ÇEKİRDEK (transkripsiyon için zorunlu)
| Bağımlılık | Boyut | Kullanıcı dağıtımı |
|---|---|---|
| Python 3 | ~30 MB | Kurucuya **gömülü Python** koy (kullanıcı kurmasın) |
| `server.py` (stdlib) | ~32 KB | `.ccx` dışında, companion paketinde |
| whisper.cpp `whisper-cli` | ~birkaç MB | İkiliyi (macOS arm64/x64, win x64) **paketin içinde gönder** |
| 1 model (`turbo`, 1.5 GB) | 1.5 GB | `.ccx`'e SIĞMAZ → **ilk açılışta indir** (ilerleme çubuğuyla) |

### Katman B — GELİŞMİŞ / OPSİYONEL (hassas hizalama + konuşmacı ayrımı)
| Bağımlılık | Boyut | Dağıtım |
|---|---|---|
| torch + torchaudio | ~2–3 GB | Panelden "Gelişmiş özellikleri kur" deyince izole venv'e indir |
| pyannote.audio | ~yüz MB | Aynı venv |
| `speaker-diarization-community-1` | ~yüz MB | **Gated**: kullanıcı HF token + lisans kabulü yapmalı (redistribute EDİLEMEZ) |
| wav2vec2 MMS_FA | ~1 GB | İlk kullanımda torchaudio indirir |

**Strateji (basitten profesyonele):**
1. **Bugünkü hâli** — README + `setup.sh`. Sadece teknik macOS kullanıcısı için. ❌ topluluk için yetersiz.
2. **OS'e göre tek-tık kurucu** — macOS `.pkg` / Windows `.exe` (Inno Setup/NSIS).
   Gömülü Python + whisper ikilisi + ilk açılışta model indirir. ✓ önerilen MVP.
3. **PyInstaller ile tek dosya** — companion'ı + whisper'ı tek bağımsız çalıştırılabilir
   yap (kullanıcıda Python hiç gerekmez). En temiz; biraz daha emek. ✓ ideal.

> Model indirme: Katman A modeli ilk açılışta panel içinden indirilebilir
> ("Model indiriliyor… %42"). Böylece `.ccx` küçük kalır, "kurulumdan SONRA
> %100 offline" sloganın doğru olur.

---

## 5) Dağıtım kanalı — Marketplace mi, kendi dağıtımın mı?

### Seçenek 1 — Adobe Creative Cloud Marketplace (resmi vitrin)
- **Artı:** Keşfedilebilirlik, tek-tık güvenli kurulum, otomatik güncelleme, güven.
- **Eksi/şartlar:**
  - İnceleme ~10 iş günü; işlevsellik + UI + performans denetlenir.
  - **Panel harici uygulama BAŞLATAMAZ** (yalnız tarayıcı linki). → `shell.openPath`
    çağrını kaldırıp companion'ı kullanıcı/oturum-açılışı başlatmalı; panel sadece
    bağlanmalı. Companion bulunamazsa panel "Companion'ı indir" **tarayıcı linki**
    göstermeli (bu izinli).
  - Companion **tüm desteklenen OS'lerde** sorunsuz kurulmalı ve panelle haberleşmeli;
    anormal CPU/RAM yapmamalı.
  - Benzersiz ikonlar (48/96/192 px), İngilizce açıklama, üçüncü-parti gereksinimlerin
    (Python vb.) açıkça yazılması zorunlu.

### Seçenek 2 — Kendi dağıtımın (GitHub Releases + self-hosted `.ccx`)
- **Artı:** Kural senin; auto-launch dahil her şey serbest. Hızlı yayın, gözden geçirme
  yok. MVP için ideal.
- **Eksi:** Kullanıcı "Marketplace'ten değil" uyarısı görür; keşfedilebilirlik düşük;
  güncellemeleri sen yönetirsin; güven için imzalama/iyi dokümantasyon gerekir.

> **Önerilen:** Önce **Seçenek 2** ile topluluğa çık (GitHub'da `.ccx` + OS kurucuları),
> olgunlaşınca **Seçenek 1**'e (Marketplace) auto-launch'ı kaldırarak başvur.
> Companion-app kalıbı Adobe tarafından zaten kabul ediliyor — mimarin uyumlu hale
> getirilebilir.

---

## 6) Aklına gelmeyen olabilecekler (geliştirici gözüyle)

1. **Kod imzalama & notarization (kritik):**
   - macOS: imzasız `.app`/kurucu → Gatekeeper engeller ("kimliği doğrulanamadı").
     Apple Developer hesabı ($99/yıl) + **notarization** gerekir.
   - Windows: imzasız `.exe` → SmartScreen uyarısı. Code-signing sertifikası gerekir.
   - Marketplace'e gidersen `.uxpaddon`/hybrid kullanmıyorsan panel için imza
     gerekmez ama **companion kurucusu** için her iki OS'te de gerekir.
2. **Lisanslar (yayın için zorunlu):**
   - whisper.cpp (MIT), ggml whisper modelleri (MIT — **redistribute edilebilir**),
     torch (BSD), pyannote.audio (MIT) — AMA `speaker-diarization-community-1`
     **gated + kendi lisansı**; sen paketleyip dağıtamazsın, kullanıcı kabul etmeli.
   - Kendi projene bir lisans seç (örn. MIT/GPL) ve `THIRD_PARTY_LICENSES` ekle.
3. **Güncelleme & sürüm uyumu:** Panel ve companion ayrı sürümlenir. `/health`'e
   `version` ekle; panel uyumsuz companion'ı uyarsın ("Companion'ı güncelle").
4. **Port çakışması:** 8765 doluysa companion başka porta düşmeli ve panele bildirmeli
   (veya panel birkaç portu denesin). Şu an sabit.
5. **Güvenlik duvarı / AV:** Yerel sunucu + PyInstaller ikilisi ilk açılışta
   firewall/antivirüs uyarısı tetikleyebilir. Dokümana not + imza bunu yumuşatır.
6. **Temiz kaldırma (uninstall):** Companion, venv (GB'larca), modeller, login-item /
   servis kaydı temizlenmeli. Bir "Kaldır" akışı gerekir.
7. **Disk & donanım beklentisi:** Çekirdek ~2 GB, gelişmiş ~+5–8 GB. CPU transkripsiyon
   yavaş; GPU/Metal hızlandırma; kullanıcıya net beklenti ver.
8. **İlk-çalıştırma onboarding'i:** Panel companion'ı bulamazsa adım adım
   yönlendirmeli ("1) Kurucuyu indir 2) Kur 3) Yenile"). Sessiz hata = destek yükü.
9. **Gizlilik iddiası:** "%100 yerel/offline" güçlü bir satış noktası — ama İLK kurulum
   modeli internetten indirir. "Kurulumdan sonra tamamen offline" diye netleştir.
10. **Yerelleştirme:** Arayüz Türkçe. Topluluk için en azından İngilizce ekle
    (Marketplace İngilizce açıklama zaten şart).
11. **Destek altyapısı:** Topluluğa açmak = issue/soru akışı. GitHub repo, README,
    issue şablonu, SSS, kısa kurulum videosu çok işe yarar.
12. **`temp/` ve gizlilik:** Companion `~/PremiereWhisper/temp/`'e ses/SRT yazıyor;
    kullanıcı verisi orada birikir. Otomatik temizlik + konum dokümantasyonu iyi olur.

---

## 7) Önerilen yol haritası (faz faz)

**Faz 0 — Hijyen (yayından önce, pazarlıksız) — küçük iş — ✅ BÜYÜK ÖLÇÜDE TAMAM (2026-06-22)**
- [~] HF token: repodan çıkarıldı (`config.json` artık `.gitignore`'da, `config.example.json` eklendi).
      ⚠️ **KULLANICI HÂLÂ TOKEN'I hf.co/settings/tokens'tan REVOKE ETMELİ** (sadece sen yapabilirsin).
- [x] `git init` + `.gitignore` (models, venv, temp, config.json, .DS_Store, .ccx, .claude/local hariç).
- [x] Sabit yollar kaldırıldı: `BASE_DIR` artık `__file__`'dan türetiliyor (+`PREMIERE_WHISPER_HOME`
      override); whisper ikilisi önce paket-içi `bin/`'de aranıyor (+`.exe`); venv yolu OS-duyarlı;
      `StartCompanion.app/start` yolları bundle konumundan türetiliyor (relocatable).
- [x] LICENSE (MIT) + THIRD_PARTY_LICENSES.md eklendi.
- [ ] (Kalan) İlk commit — token revoke sonrası kullanıcı atacak.

**Faz 1 — macOS MVP (self-hosted) — ana iş**
- [ ] Paneli `.ccx`'e paketle (UDT → Package).
- [ ] **Companion kurucusu (macOS .pkg):** gömülü Python + whisper-cli arm64/x64 +
      `server.py`; login-item olarak arka planda başlatır; ilk açılışta modeli indirir.
- [ ] Panelden "Gelişmiş (hassas hizalama + konuşmacı ayrımı) kur" → torch/pyannote
      venv'ini isteğe bağlı indirir.
- [ ] GitHub Releases: `PremiereWhisper.ccx` + `PremiereWhisper-Companion.pkg` + README.
- [ ] (İmza/notarization — güven için, mümkünse bu fazda.)

**Faz 2 — Windows desteği**
- [ ] whisper.cpp Windows ikilisi + Windows kurucu (Inno Setup/NSIS) + gömülü Python.
- [ ] venv yolları, başlatıcı, hızlandırma (Vulkan/CUDA/CPU) Windows'a uyarla.

**Faz 3 — Marketplace (opsiyonel, olgunlukta)**
- [ ] `shell.openPath` auto-launch'ı kaldır → companion oturum-açılışında başlasın,
      panel sadece bağlansın; yoksa "indir" tarayıcı linki.
- [ ] Benzersiz ikonlar (48/96/192), İngilizce listeleme, test kimliği, başvuru.

---

## 8) Alınan stratejik kararlar (2026-06-22)
1. **Hedef kanal:** ✅ Önce **self-hosted GitHub** (Releases'te `.ccx` + kurucu). Olgunlukta Marketplace.
2. **Platform önceliği:** ✅ **macOS önce**, Windows 2. fazda.
3. **Kapsam:** ✅ **Tam paket** (torch + pyannote + hassas hizalama + konuşmacı ayrımı dahil).
4. **Yatırım düzeyi (açık):** İmzalama/notarization (Apple $99/yıl + Windows sertifika) —
   Faz 1'de değerlendirilecek; imzasız da dağıtılabilir (kullanıcı Gatekeeper'ı elle aşar).
