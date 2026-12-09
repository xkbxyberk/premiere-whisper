# Premiere Whisper — Companion Kurucusu (macOS, Faz 1 MVP)

Bu klasör, **companion motorunu** (Python + whisper-cli) sıradan bir kullanıcının
hiçbir şey kurmadan yükleyebileceği bir `.pkg` haline getirir. Kurulum **Uygulamalar
klasörüne** yapılır (yönetici parolası ister); her şey şuraya iner:

```
/Applications/PremiereWhisper/
  python/        taşınabilir CPython 3.12 (paketle gelir)
  bin/whisper-cli  arm64 + Metal, kendine yeten
  companion/server.py
  diarization/   (diarize.py, align_mms.py, config.example.json)
  presets/WhisperWAV.epr
  models/        (boş — ilk açılışta indirilir / kopyalanır)
  StartCompanion.app
/Library/LaunchAgents/com.premierewhisper.companion.plist   ← oturum açılışında başlatır
```

`postinstall` klasörün sahipliğini kurulumu yapan kullanıcıya verir (companion `models/`,
`temp/`, `diarization/` altına yazar). Eski sürümün kurulumu
(`~/Library/Application Support/PremiereWhisper`) bulunursa modeller, `diarization/venv`
ve `diarization/config.json` taşınır (venv'deki mutlak yollar düzeltilir), eski klasör ve
eski kullanıcı LaunchAgent'ı kaldırılır.

## İnşa (geliştirici)

```bash
bash installer/fetch_deps.sh      # binary'leri .build/ içine indirir (~30MB)
bash installer/build_pkg.sh 0.2.0 # .pkg üretir → installer/.build/out/
```

Çıktı: `installer/.build/out/PremiereWhisper-Companion.pkg`

> `.build/` git'e girmez (binary'ler + ara çıktılar). Yalnız kaynak scriptler izlenir.

## Kurulum (son kullanıcı)

1. `PremiereWhisper-Companion.pkg`'a çift tıkla → sihirbazı izle ("Yalnız benim için").
2. (İmzasız MVP) Gatekeeper uyarısı çıkarsa: **sağ tık → Aç** veya
   Sistem Ayarları > Gizlilik ve Güvenlik > "Yine de Aç".
3. Premiere Pro'da **Premiere Whisper** panelini aç — motor zaten çalışıyordur.

## Bileşenler

| Parça | Kaynak | Lisans |
|---|---|---|
| Taşınabilir Python 3.12 | astral-sh/python-build-standalone | PSF |
| whisper-cli (arm64+Metal) | bizenlabs/whisper-cpp-macos-bin v1.8.2 | MIT |
| server.py / diarization | bu repo | MIT |

## Kaldırma (uninstall)

```bash
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.premierewhisper.companion.plist 2>/dev/null
rm -f ~/Library/LaunchAgents/com.premierewhisper.companion.plist
rm -rf ~/Library/Application\ Support/PremiereWhisper
```

## Notlar / yapılacaklar

- **Modeller** pakete dahil DEĞİL (1.5–3 GB). İlk açılışta panel "Model indir"
  arayüzünü gösterir ve seçilen modeli indirir (A.2 — `/download-model`). Manuel
  kopyalama gerekmez.
- **Gelişmiş** (torch/pyannote) henüz pakette yok; panelden on-demand kurulacak (D adımı).
- **İmzalama** yok (MVP kararı); ilgi görünce notarization eklenecek.
