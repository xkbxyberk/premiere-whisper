# Faz 1 — macOS MVP (self-hosted) Planı

> Hazırlanma: 2026-06-22 · Durum: PLAN + TARTIŞMA (kod YOK)
> Hedef: Sıradan bir macOS kullanıcısının, terminal/Python/brew bilmeden eklentiyi
> kurup kullanabilmesi. Dağıtım: GitHub Releases (Faz 0 kararı).

---

## 1) İki teslimat (deliverable)

| # | Dosya | Ne | Nasıl kurulur |
|---|---|---|---|
| 1 | `PremiereWhisper.ccx` | UXP **paneli** (arayüz, ~yüz KB) | Çift tık → Creative Cloud Desktop → Install |
| 2 | `PremiereWhisper-Companion.pkg` | **Motor** (Python + whisper-cli + server) | Çift tık → kurulum sihirbazı |

+ Bir **README** (ekran görüntüsü, adım adım kurulum, gereksinimler).

---

## 2) Companion paketi içinde ne var?

```
PremiereWhisper-Companion.pkg  →  kurulum hedefi (Bölüm 4 kararı)
├── python/                 # python-build-standalone (relocatable CPython, ~40MB)
│                           #   → hem server.py'yi çalıştırır
│                           #   → hem gelişmiş torch venv'inin TABANI olur
├── bin/
│   └── whisper-cli         # prebuilt arm64+Metal (gerekirse +x86_64) — brew GEREKMEZ
├── companion/server.py     # stdlib HTTP servisi (değişmedi)
├── diarization/            # diarize.py, align_mms.py, setup mantığı, config.example.json
├── launcher                # companion'ı başlatan (LaunchAgent veya .app — Bölüm 6)
└── (models/ BOŞ)           # modeller ilk açılışta indirilir (Bölüm 3)
```

**Neden bundled Python (PyInstaller değil):** Kapsam "tam paket" → gelişmiş özellikler
(torch/pyannote) bir venv ister; venv kurmak için **gerçek bir Python yorumlayıcısı**
gerekir. python-build-standalone tek başına hem server'ı çalıştırır hem venv tabanı olur.
PyInstaller dondurması server'ı çalıştırır ama venv kuramaz → tam paket için yetersiz.
(Kaynak: astral-sh/python-build-standalone.)

---

## 3) Modeller — ilk açılışta indir (bundle ETME)

- Çekirdek model `ggml-large-v3-turbo.bin` (~1.5 GB) `.ccx`'e de `.pkg`'a da gömülmez
  (şişer). Panel modeli bulamazsa → companion'a indirt: "Model indiriliyor… %42"
  (HuggingFace `ggerganov/whisper.cpp`'ten; MIT, redistribute serbest).
- Böylece "kurulumdan SONRA %100 offline" iddiası doğru kalır.
- Yeni endpoint: `POST /download-model { name }` → stream/progress (server.py'ye eklenir).

---

## 4) KRİTİK: Kurulum konumu + panel↔companion yol uyumu

**Sorun:** Panel şu an `BASE_DIR = ~/PremiereWhisper` SABİT (index.js:41). Kurucu farklı
yere kurarsa panel companion'ı/temp'i bulamaz. Ayrıca panel, sesi companion'a vermeden
ÖNCE bir `temp/` klasörüne WAV yazıyor → ortak bir konumda anlaşmaları gerek.

**Çözüm (önerilen):** Yolu panelden SÖKÜP companion'a sordur.
- `/health` yanıtına `baseDir` ve `tempDir` ekle (companion zaten kendi konumunu biliyor).
- Panel açılışta `/health`'ten bu yolları okuyup kullansın (artık sabit `~/PremiereWhisper` yok).
- Böylece kurucu konumu Bölüm-4 kararına göre serbestçe seçebilir; panel otomatik uyar.

**Konum seçenekleri** (→ tartışma):
- (a) `~/PremiereWhisper/` — bugünkü kod buna uygun, en az değişiklik; ama ev klasörünü kirletir, macOS'te alışılmadık.
- (b) `~/Library/Application Support/PremiereWhisper/` — doğru macOS yeri; panel /health ile uyumlanırsa sorunsuz. Daha profesyonel.

---

## 5) Bileşen kaynakları (araştırmayla doğrulandı)

| Bileşen | Kaynak | Not |
|---|---|---|
| Taşınabilir Python | astral-sh/python-build-standalone | relocatable; `install_name_tool` ile @executable_path düzeltmesi |
| whisper-cli (arm64+Metal) | bizenlabs/whisper-cpp-macos-bin / Homebrew bottle | prebuilt; brew gerekmez |
| Çekirdek model | HF `ggerganov/whisper.cpp` (`ggml-*-turbo.bin`) | MIT; ilk açılışta indir |
| torch/pyannote (gelişmiş) | pip (bundled Python venv'i) | panelden on-demand |
| diarization modeli | HF gated — kullanıcı token+lisans | redistribute edilemez |

---

## 6) Build pipeline (taslak — Faz 1 işi)

1. **Panel → .ccx:** UDT → ••• → Package. (Önce /health yol-uyumu kodu girilir.)
2. **whisper-cli:** prebuilt arm64+Metal indir → `bin/`'e koy (+ istenirse x86_64 → universal `lipo`).
3. **Python:** python-build-standalone macOS arm64 (install_only) indir → `python/`; relocatable doğrula.
4. **Paketleme:** `pkgbuild`/`productbuild` ile `.pkg`; postinstall script:
   - dosyaları hedefe koy, izinleri/quarantine'i ayarla,
   - launcher'ı kur (LaunchAgent: oturum açılışında başlat — veya panel-başlatır openPath'i koru).
5. **(İmza/notarization — Bölüm 7).**
6. **GitHub Release:** `.ccx` + `.pkg` + README + SHA256.

---

## 7) İmzalama / notarization durumu

- **İmzasız (.pkg + ikililer):** Gatekeeper "açılamıyor" der; kullanıcı sağ tık → Aç
  veya `xattr -dr com.apple.quarantine` ile aşar. Ücretsiz ama pürüzlü ilk izlenim.
- **İmzalı + notarized:** Apple Developer ($99/yıl); `codesign` + `notarytool` + `stapler`.
  Sorunsuz çift-tık deneyimi. → Faz 1'de yapılır mı, sonraya mı? (tartışma)

---

## 8) Kararlar (2026-06-22) ✅
1. **Kurulum konumu:** ✅ `~/Library/Application Support/PremiereWhisper/` (profesyonel; panel /health ile uyumlanır).
2. **Mimari:** ✅ **arm64-only** (Apple Silicon önce); Intel sonraki noktasal sürüm.
3. **Kurucu formatı:** ✅ `.pkg` (productbuild + postinstall script).
4. **İmzalama:** ✅ MVP **imzasız** + README'de "sağ tık → Aç" yönergesi; ilgi görünce imzaya geçilir.

## 9) Sıra (kararlar netleşince)
A) Panel /health yol-uyumu + `/download-model` endpoint → B) bundle script (python+whisper)
→ C) `.pkg` + postinstall → D) panelden "Gelişmiş özellikleri kur" akışı → E) README + Release.

### İlerleme
- [x] **A.1 — Panel /health yol-uyumu (2026-06-22):** companion /health'te `paths`
      (baseDir/tempDir/modelsDir/presetDir) bildiriyor; panel `applyCompanionPaths()` ile
      okuyup sabit `~/PremiereWhisper`'ı bıraktı (dev'de varsayılan korunur); companion
      başlangıçta `temp/` oluşturuyor. JS+Python söz dizimi doğrulandı.
- [x] **B+C — Companion `.pkg` kurucusu (2026-06-22):** `installer/` altında
      `fetch_deps.sh` (python-build-standalone 3.12 + bizenlabs whisper-cli arm64+Metal,
      kendine yeten) + `build_pkg.sh` + per-user `distribution.xml` (currentUserHome,
      arm64) + LaunchAgent plist + postinstall (quarantine/izin/launchctl). Üretim:
      `PremiereWhisper-Companion.pkg` (25MB). Motor zinciri (bundled python→server.py→
      whisper-cli) staged payload'dan doğrulandı. Launcher bundled Python'u tercih ediyor.
- [x] **A.2 — Panelden otomatik model indirme (2026-06-22):** server'a `MODEL_CATALOG` +
      `POST /download-model` + `GET /download-status` (stdlib urllib, arka plan thread,
      `.part`→atomik taşıma); /health'e `catalog`. Panelde model yokken `#results`'ta
      indirme arayüzü (model seçenekleri + ilerleme çubuğu, `showModelDownloadPrompt` +
      poll). Endpoint'ler ve worker (streaming/ilerleme/atomik) canlı doğrulandı. Artık
      ilk-kullanıcı modeli panelden tek tıkla indiriyor; manuel kopyalama gerekmez.
- [ ] D — panelden "Gelişmiş özellikleri kur" (torch/pyannote on-demand).
- [ ] E — README + GitHub Release (.ccx + .pkg).
- [ ] **Test handoff:** kullanıcı UDT ile `.ccx` paketler, `.pkg`'ı kurar, model kopyalar, Premiere'de dener.

### Launcher kararı (uygulama notu)
Kurulum `.pkg` + Application Support olduğundan: companion **LaunchAgent** ile oturum
açılışında otomatik başlar (`~/Library/LaunchAgents/com.premierewhisper.companion.plist`,
RunAtLoad). Panelin "▶ Başlat / ■ Durdur" butonu manuel kontrol için bilinen-yoldaki
launcher'a karşı çalışmaya devam eder. Avantaj: openPath kırılganlığı ortadan kalkar +
ileride Marketplace kuralına ("panel harici app başlatmaz") uyumlu.
