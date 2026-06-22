# Üçüncü Taraf Bileşenler ve Lisansları

Premiere Whisper, çalışmak için aşağıdaki bağımsız bileşenleri kullanır. Bunlar
projeyle birlikte dağıtılabilir veya kullanıcı tarafından kurulur. Her bileşenin
kendi lisansı geçerlidir; bu eklentinin MIT lisansı bu bileşenleri KAPSAMAZ.

| Bileşen | Rol | Lisans | Dağıtım |
|---|---|---|---|
| [whisper.cpp](https://github.com/ggerganov/whisper.cpp) | Transkripsiyon motoru (`whisper-cli`) | MIT | İkili paketlenebilir |
| [Whisper ggml modelleri](https://huggingface.co/ggerganov/whisper.cpp) | Akustik/dil modeli (`ggml-*.bin`) | MIT (OpenAI Whisper) | İndirilebilir / paketlenebilir |
| [PyTorch](https://pytorch.org) (`torch`, `torchaudio`) | Hizalama + diarization runtime | BSD-3-Clause | venv'e kurulur |
| [pyannote.audio](https://github.com/pyannote/pyannote-audio) | Konuşmacı ayrımı kütüphanesi | MIT | venv'e kurulur |
| [speaker-diarization-community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) | Diarization modeli | **Gated — kendi şartları** | ⚠️ Redistribute EDİLEMEZ; kullanıcı HF'de kabul edip indirir |
| [wav2vec2 / MMS_FA](https://pytorch.org/audio/stable/pipelines.html) | Hassas hizalama modeli | CC-BY-NC 4.0 (MMS) | torchaudio indirir |
| [Adobe UXP](https://developer.adobe.com/premiere-pro/uxp/) | Eklenti çalışma ortamı | Adobe SDK şartları | Host uygulamada |
| [Spectrum Web Components](https://opensource.adobe.com/spectrum-web-components/) | UI bileşenleri | Apache-2.0 | UXP içinde |

## Önemli notlar

- **`speaker-diarization-community-1` gated bir modeldir.** Bu eklentiyle birlikte
  paketlenip dağıtılamaz. Kullanıcı kendi HuggingFace hesabıyla model şartlarını
  kabul edip token'ıyla indirmelidir (kurulum scripti bunu yönetir).
- **wav2vec2 MMS modeli CC-BY-NC** (ticari olmayan) lisanslıdır. Ticari kullanım
  hedefliyorsan hizalama için alternatif (örn. whisper DTW) yeterli olabilir.
- whisper.cpp ve ggml whisper modelleri MIT olduğundan **paketle birlikte
  dağıtılabilir** (kurucuya gömülebilir veya ilk açılışta indirilebilir).
