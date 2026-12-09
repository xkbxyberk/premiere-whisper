#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Premiere Whisper — yerel "companion" HTTP servisi.

NEDEN VAR: UXP eklentisi harici bir programı (whisper-cli) doğrudan çalıştıramaz.
Bu yüzden eklenti, SADECE bu makinede (localhost) çalışan bu küçük servise HTTP ile
istek atar; servis de whisper-cli'yi çalıştırıp altyazıyı (SRT) geri döndürür.

GÜVENLİK: Servis yalnızca 127.0.0.1 (yerel makine) üzerinde, port 8765'te dinler.
Dışarıdan (ağdan) erişilemez.

YALNIZCA Python 3 standart kütüphanesi kullanılır — hiçbir pip paketi gerekmez.

Başlatma:  python3 ~/PremiereWhisper/companion/server.py
Durdurma:  çalıştığı terminalde Ctrl+C

Uç noktalar (endpoints):
  GET  /health      -> { "status": "ok", "models": [...], "whisper": "<yol>" }
  POST /transcribe  -> body: { "audioPath", "model", "language", "maxLen", "splitOnWord" }
                       -> { "ok": true, "srtPath": "...", "srt": "<tam SRT>" }  (hata: ok=false)
"""

import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ----------------------------------------------------------------------------
# Sabitler ve yol ayarları
# ----------------------------------------------------------------------------

HOST = "127.0.0.1"          # sadece yerel makine
PORT = 8765

HOME = os.path.expanduser("~")
# BASE_DIR'i SABİT KODLAMA YOK: server.py her zaman <BASE>/companion/server.py'de
# durduğu için, scriptin konumundan türetilir. Böylece kullanıcı PremiereWhisper
# klasörünü nereye koyarsa koysun (Masaüstü, Belgeler, Uygulamalar…) yollar doğru
# çözülür. PREMIERE_WHISPER_HOME ortam değişkeniyle elle override edilebilir.
_SELF_DIR = os.path.dirname(os.path.abspath(__file__))          # .../PremiereWhisper/companion
BASE_DIR = os.environ.get("PREMIERE_WHISPER_HOME") or os.path.dirname(_SELF_DIR)
MODELS_DIR = os.path.join(BASE_DIR, "models")
TEMP_DIR = os.path.join(BASE_DIR, "temp")

# Konuşmacı ayrımı (diarization) — opsiyonel, izole venv. (Bkz. diarization/README.md)
DIARIZATION_DIR = os.path.join(BASE_DIR, "diarization")
DIARIZE_SCRIPT = os.path.join(DIARIZATION_DIR, "diarize.py")
# venv python yolu OS'e göre değişir (Windows: Scripts\python.exe, macOS/Linux: bin/python).
_VENV_DIR = os.path.join(DIARIZATION_DIR, "venv")
DIARIZE_VENV_PYTHON = (
    os.path.join(_VENV_DIR, "Scripts", "python.exe") if os.name == "nt"
    else os.path.join(_VENV_DIR, "bin", "python")
)
DIARIZE_CONFIG = os.path.join(DIARIZATION_DIR, "config.json")
DIARIZE_TIMEOUT_SECONDS = 1800  # 30 dk (CPU'da uzun ses sürebilir)

# Hassas kelime hizalama (wav2vec2 / MMS forced alignment) — diarization venv'ini paylaşır.
ALIGN_SCRIPT = os.path.join(DIARIZATION_DIR, "align_mms.py")
ALIGN_VENV_PYTHON = DIARIZE_VENV_PYTHON  # aynı torch venv (torchaudio MMS_FA)
ALIGN_TIMEOUT_SECONDS = 1800

# torchcodec (pyannote 4 / torchaudio ses okuma) FFmpeg'in paylaşımlı kütüphanelerini
# @rpath ile arar ve yalnız /opt/homebrew/opt/ffmpeg/lib'e bakar. Homebrew'ün keg-only
# 'ffmpeg-full' (ve ffmpeg@N) kurulumları orada değildir → "Could not load libtorchcodec".
# Bulunan FFmpeg lib klasörlerini torch süreçlerine DYLD_FALLBACK_LIBRARY_PATH ile veririz.
# (LaunchAgent'ta /bin/sh SIP nedeniyle DYLD_* değişkenlerini sildiği için burada ayarlanır.)
_FFMPEG_LIB_CANDIDATES = [
    "/opt/homebrew/opt/ffmpeg/lib", "/opt/homebrew/opt/ffmpeg-full/lib",
    *[f"/opt/homebrew/opt/ffmpeg@{v}/lib" for v in range(9, 3, -1)],
    "/usr/local/opt/ffmpeg/lib", "/usr/local/opt/ffmpeg-full/lib",
]


FFMPEG_MISSING_WARNING = (
    "FFmpeg bulunamadı: konuşmacı ayrımı ve wav2vec2 hizalama ses okumak için FFmpeg "
    "kütüphanelerine ihtiyaç duyar (aksi halde 'Could not load libtorchcodec'). "
    "Kurmak için Terminal'de: brew install ffmpeg"
)


def ffmpeg_lib_dirs():
    """macOS: içinde libavutil*.dylib bulunan bilinen FFmpeg lib klasörleri (öncelik sırasıyla)."""
    found = []
    for d in _FFMPEG_LIB_CANDIDATES:
        try:
            if any(n.startswith("libavutil") and n.endswith(".dylib") for n in os.listdir(d)):
                found.append(d)
        except OSError:
            continue
    return found


def ffmpeg_status():
    """(available, lib_dirs). macOS dışında sistem kütüphane yolu kullanılır; ffmpeg PATH'teyse var say."""
    if sys.platform == "darwin":
        libs = ffmpeg_lib_dirs()
        return bool(libs), libs
    return bool(shutil.which("ffmpeg")), []


def torch_subprocess_env():
    """diarize.py / align_mms.py için ortam: mevcut ortam + bulunan FFmpeg lib klasörleri."""
    env = dict(os.environ)
    if sys.platform == "darwin":
        libs = ffmpeg_lib_dirs()
        if libs:
            prev = env.get("DYLD_FALLBACK_LIBRARY_PATH")
            env["DYLD_FALLBACK_LIBRARY_PATH"] = ":".join(libs + ([prev] if prev else []))
    return env


def with_ffmpeg_hint(err):
    """torchcodec/FFmpeg yükleme hatasına, FFmpeg gerçekten yoksa kurulum önerisini ekler."""
    if err and "torchcodec" in str(err).lower() and not ffmpeg_status()[0]:
        return f"{err}\n{FFMPEG_MISSING_WARNING}"
    return err

# whisper bittikten sonra çıktıların yazılacağı temel yol (UZANTISIZ).
# "-of <yol>" + "-osrt" -> <yol>.srt ; "-ojf" -> <yol>.json (kelime düzeyli full JSON).
OUTPUT_BASE = os.path.join(TEMP_DIR, "transcript")
OUTPUT_SRT = OUTPUT_BASE + ".srt"
OUTPUT_WHISPER_JSON = OUTPUT_BASE + ".json"          # whisper'ın ham full JSON'u
OUTPUT_TRANSCRIPT_JSON = os.path.join(TEMP_DIR, "transcript_adobe.json")  # Adobe-spec çıktımız

# whisper'ın kısa dil kodu (ISO-639-1) -> Adobe Transcript spec dil kodu.
# Spec'te olmayanlar "??-??" (bilinmeyen) olur. Kaynak: docs/adobe_transcript_format_spec.json
WHISPER_LANG_TO_ADOBE = {
    "en": "en-us", "tr": "tr-tr", "es": "es-es", "de": "de-de", "fr": "fr-fr",
    "ja": "ja-jp", "pt": "pt-pt", "ko": "ko-kr", "it": "it-it", "ru": "ru-ru",
    "hi": "hi-in", "nl": "nl-nl", "pl": "pl-pl", "sv": "sv-se", "da": "da-dk",
    "no": "nb-no", "nb": "nb-no", "id": "id-id", "th": "th-th", "vi": "vi-vn",
    "ms": "ms-my", "zh": "cmn-hans",
}

# Cümle sonu sayılan noktalama (eos tespiti için).
SENTENCE_END_CHARS = ".!?…"

# whisper-cli --dtw için geçerli model preset'leri (aDTW hizalama başlıkları).
DTW_PRESETS = {
    "tiny.en", "base.en", "small.en", "medium.en",
    "large.v1", "large.v2", "large.v3", "large.v3.turbo",
}


def dtw_preset_for_model(model_name):
    """Model dosya adından --dtw preset'i türetir; bilinmiyorsa None."""
    base = os.path.basename(model_name or "")
    if base.startswith("ggml-"):
        base = base[len("ggml-"):]
    if base.endswith(".bin"):
        base = base[:-len(".bin")]
    preset = base.replace("-", ".")  # large-v3-turbo -> large.v3.turbo
    return preset if preset in DTW_PRESETS else None

# /transcribe için makul üst sınır (saniye). Uzun seslerde takılı kalmamak için.
TRANSCRIBE_TIMEOUT_SECONDS = 3600  # 1 saat


def find_whisper_binary():
    """
    whisper-cli'nin MUTLAK yolunu bulur. Servis olarak çalışırken PATH farklı
    olabileceği için önce PATH'te arar, sonra bilinen Homebrew yollarına bakar.
    whisper-cli yoksa whisper-cpp denenir. Bulunamazsa None döner.

    Öncelik: (1) paketle gelen <BASE>/bin/ (kurucu buraya koyar — taşınabilir),
    (2) PATH, (3) bilinen Homebrew yolları (macOS).
    """
    bundled = os.path.join(BASE_DIR, "bin")
    candidates = [
        os.path.join(bundled, "whisper-cli"),      # paket-içi (macOS/Linux)
        os.path.join(bundled, "whisper-cli.exe"),  # paket-içi (Windows)
        os.path.join(bundled, "whisper-cpp"),
        shutil.which("whisper-cli"),
        shutil.which("whisper-cpp"),
        "/opt/homebrew/bin/whisper-cli",   # Apple Silicon Homebrew
        "/opt/homebrew/bin/whisper-cpp",
        "/usr/local/bin/whisper-cli",      # Intel Homebrew
        "/usr/local/bin/whisper-cpp",
    ]
    for path in candidates:
        if path and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


WHISPER_BIN = find_whisper_binary()


def list_models():
    """models/ klasöründeki tüm .bin dosyalarının adlarını (alfabetik) döndürür."""
    try:
        names = [
            name
            for name in os.listdir(MODELS_DIR)
            if name.lower().endswith(".bin") and os.path.isfile(os.path.join(MODELS_DIR, name))
        ]
        return sorted(names)
    except OSError:
        # models klasörü yoksa boş liste döndür (servis yine de ayakta kalsın).
        return []


# ----------------------------------------------------------------------------
# Model indirme (panel "Model indir" → arka planda HuggingFace'ten çeker)
# ----------------------------------------------------------------------------
# İndirilebilir ggml whisper modelleri (MIT — redistribute serbest). İlk kurulumda
# panel bunlardan birini seçtirip indirir; sonrası tamamen çevrimdışı çalışır.
MODEL_CATALOG = [
    {
        "name": "ggml-large-v3-turbo.bin",
        "label": "Large v3 Turbo — önerilen (hızlı, ~1.5 GB)",
        "url": "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin",
    },
    {
        "name": "ggml-large-v3.bin",
        "label": "Large v3 — en yüksek doğruluk (~2.9 GB)",
        "url": "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin",
    },
]

_dl_lock = threading.Lock()
_dl_state = {"active": False, "name": None, "received": 0, "total": 0, "done": False, "error": None}


def _download_model_worker(name, url):
    """Modeli .part dosyasına stream eder, bitince yerine taşır; ilerlemeyi _dl_state'e yazar."""
    dest = os.path.join(MODELS_DIR, name)
    part = dest + ".part"
    try:
        os.makedirs(MODELS_DIR, exist_ok=True)
        req = urllib.request.Request(url, headers={"User-Agent": "PremiereWhisper"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            total = int(resp.headers.get("Content-Length", 0) or 0)
            with _dl_lock:
                _dl_state["total"] = total
            received = 0
            with open(part, "wb") as fh:
                while True:
                    chunk = resp.read(262144)  # 256 KB
                    if not chunk:
                        break
                    fh.write(chunk)
                    received += len(chunk)
                    with _dl_lock:
                        _dl_state["received"] = received
        os.replace(part, dest)  # atomik: yarım dosya asla "model" sayılmaz
        with _dl_lock:
            _dl_state.update({"active": False, "done": True, "received": received})
    except Exception as exc:
        try:
            if os.path.exists(part):
                os.remove(part)
        except OSError:
            pass
        with _dl_lock:
            _dl_state.update({"active": False, "error": str(exc)})


def start_model_download(name):
    """İndirmeyi başlatır. Zaten varsa already=True; bir indirme sürüyorsa 409 döner."""
    entry = next((m for m in MODEL_CATALOG if m.get("name") == name), None)
    if not entry:
        return 400, {"ok": False, "error": f"Bilinmeyen model: {name}"}
    if os.path.isfile(os.path.join(MODELS_DIR, name)):
        return 200, {"ok": True, "already": True, "name": name}
    with _dl_lock:
        if _dl_state["active"]:
            return 409, {"ok": False, "error": "Zaten bir indirme sürüyor.", "name": _dl_state["name"]}
        _dl_state.update({"active": True, "name": name, "received": 0, "total": 0, "done": False, "error": None})
    threading.Thread(target=_download_model_worker, args=(name, entry["url"]), daemon=True).start()
    return 202, {"ok": True, "name": name}


def download_status():
    with _dl_lock:
        s = dict(_dl_state)
    s["pct"] = int(s["received"] * 100 / s["total"]) if s.get("total") else 0
    return s


# ----------------------------------------------------------------------------
# Gelişmiş kurulum (torch + torchaudio + pyannote venv) — panelden on-demand
# ----------------------------------------------------------------------------
# Tek "Gelişmiş paket": izole bir venv'e torch+torchaudio (→ wav2vec2 hizalama) ve
# pyannote.audio (→ konuşmacı ayrımı) kurar. venv tabanı = server'ı çalıştıran Python
# (kurulumda paketle gelen 3.12). Uzun sürer (GB'larca) → arka plan + faz raporu.

_install_lock = threading.Lock()
_install_state = {
    "active": False, "phase": None, "log": "", "done": False, "error": None, "warning": None, "started": 0,
}


def _install_advanced_worker():
    venv = _VENV_DIR
    venv_py = DIARIZE_VENV_PYTHON

    def set_phase(phase):
        with _install_lock:
            _install_state["phase"] = phase

    def run(cmd, phase):
        set_phase(phase)
        proc = subprocess.run(cmd, capture_output=True, text=True)
        with _install_lock:
            _install_state["log"] = ((proc.stdout or "") + (proc.stderr or ""))[-1500:]
        if proc.returncode != 0:
            raise RuntimeError(f"{phase} başarısız:\n{(proc.stderr or proc.stdout or '')[-800:]}")

    try:
        os.makedirs(DIARIZATION_DIR, exist_ok=True)
        if not os.path.isfile(venv_py):
            run([sys.executable, "-m", "venv", venv], "Sanal ortam oluşturuluyor")
        run([venv_py, "-m", "pip", "install", "--upgrade", "pip"], "pip güncelleniyor")
        # torch önce: bitince wav2vec2 (hassas zamanlama) çalışır (pyannote başarısız olsa bile).
        run([venv_py, "-m", "pip", "install", "torch", "torchaudio"], "torch + torchaudio indiriliyor (büyük, sabırlı olun)")
        run([venv_py, "-m", "pip", "install", "pyannote.audio"], "pyannote.audio kuruluyor")
        run([venv_py, "-c", "import torch, torchaudio, pyannote.audio"], "doğrulanıyor")
        # Paketler kuruldu ama FFmpeg yoksa diarization/hizalama ilk kullanımda düşer → şimdi söyle.
        warning = None if ffmpeg_status()[0] else FFMPEG_MISSING_WARNING
        with _install_lock:
            _install_state.update({"active": False, "done": True, "phase": "tamam", "warning": warning})
    except Exception as exc:
        with _install_lock:
            _install_state.update({"active": False, "error": str(exc)})


def start_advanced_install():
    with _install_lock:
        if _install_state["active"]:
            return 409, {"ok": False, "error": "Kurulum zaten sürüyor."}
    try:
        free = shutil.disk_usage(BASE_DIR).free
        if free < 6 * 1024 ** 3:
            return 400, {"ok": False, "error": f"Disk alanı yetersiz: ~6 GB gerekir, {free // 1024 ** 3} GB boş."}
    except OSError:
        pass
    with _install_lock:
        _install_state.update(
            {"active": True, "phase": "başlıyor", "log": "", "done": False, "error": None, "warning": None,
             "started": time.time()}
        )
    threading.Thread(target=_install_advanced_worker, daemon=True).start()
    return 202, {"ok": True}


def install_status():
    with _install_lock:
        s = dict(_install_state)
    s["elapsed"] = int(time.time() - s["started"]) if s.get("started") else 0
    return s


def set_hf_token(token):
    """Diarization için HF token'ı config.json'a yazar (kullanıcı lisansı ayrıca HF'de kabul eder)."""
    token = (token or "").strip()
    if not token:
        return 400, {"ok": False, "error": "Token boş."}
    cfg = {
        "hfToken": token,
        "model": "pyannote/speaker-diarization-community-1",
        "enabled": True,
        "device": "auto",  # MPS/CUDA varsa onu, yoksa CPU (diarize.py)
    }
    try:
        os.makedirs(DIARIZATION_DIR, exist_ok=True)
        with open(DIARIZE_CONFIG, "w", encoding="utf-8") as fh:
            json.dump(cfg, fh, ensure_ascii=False, indent=2)
    except OSError as exc:
        return 500, {"ok": False, "error": f"config.json yazılamadı: {exc}"}
    return 200, {"ok": True}


def align_words(params):
    """Verilen kelimeleri (opsiyonel [start,end] ses penceresinde) wav2vec2 ile hizalar —
    bir transcript satırı DÜZENLENDİKTEN sonra zamanlarını hassaslaştırmak için.
    Dönüş: {ok, aligned: [{start,end}|{null,null}, ...]} (girdiyle aynı sırada)."""
    audio = params.get("audioPath")
    if not audio:
        return 400, {"ok": False, "error": "audioPath gerekli"}
    audio = os.path.expanduser(audio)
    if not os.path.isfile(audio):
        return 400, {"ok": False, "error": f"ses dosyası yok: {audio}"}
    words = params.get("words") or []
    if not words:
        return 400, {"ok": False, "error": "words boş"}
    ok_a, reason = alignment_status()
    if not ok_a:
        return 400, {"ok": False, "error": f"hizalama kullanılamıyor: {reason}"}
    aligned, err = run_alignment(audio, [str(w) for w in words], params.get("start"), params.get("end"))
    if err:
        return 500, {"ok": False, "error": with_ffmpeg_hint(err)}
    return 200, {"ok": True, "aligned": aligned}


# ----------------------------------------------------------------------------
# whisper full JSON (-ojf) -> Adobe Transcript spec JSON dönüştürücü
# ----------------------------------------------------------------------------
#
# whisper -ojf yapısı (gerçek çıktıdan doğrulandı):
#   { "result": {"language": "tr"},
#     "transcription": [ { "offsets": {"from": ms, "to": ms}, "text": "...",
#                          "tokens": [ {"text":" B","offsets":{"from":ms,"to":ms},"p":0.95}, ...] } ] }
# Tokenlar alt-kelime parçalarıdır; YENİ kelime, metni BOŞLUKLA başlayan token ile başlar.
# Özel tokenlar (örn. "[_BEG_]") köşeli parantezlidir; atlanır.

def _is_special_token(text):
    """whisper özel tokenı mı? (ör. '[_BEG_]', '[_TT_..]')"""
    t = (text or "").strip()
    return t.startswith("[") and t.endswith("]")


def _ms_to_sec(ms):
    try:
        return round(float(ms) / 1000.0, 3)
    except (TypeError, ValueError):
        return 0.0


def _group_tokens_to_words(tokens):
    """
    Token listesini kelimelere gruplar.
    Dönüş: [ {text, start, duration, confidence, eos, type, tags} ]
    """
    words = []
    current = None  # {pieces:[], start, end, ps:[]}

    def flush():
        nonlocal current
        if not current:
            return
        text = "".join(current["pieces"]).strip()
        if not text:
            current = None
            return
        start = current["start"]
        end = current["end"]
        ps = current["ps"]
        conf = round(sum(ps) / len(ps), 4) if ps else 0.0
        eos = text[-1] in SENTENCE_END_CHARS
        words.append({
            "confidence": conf,
            "duration": round(max(0.0, end - start), 3),
            "eos": eos,
            "start": round(start, 3),
            "tags": [],
            "text": text,
            "type": "word",
        })
        current = None

    # DTW token zaman damgaları (t_dtw) SANTİSANİYE (10ms) birimindedir ve token SONUNU işaret
    # eder. Varsa bunları kullanırız (offsets'ten çok daha doğru). Bir kelimenin BAŞLANGICI =
    # önceki token'in t_dtw'si (bitişik, kaymasız); BİTİŞİ = son token'in t_dtw'si.
    last_tdtw_cs = -1  # akıştaki bir önceki token'in t_dtw'si (cs); -1 = yok

    for tok in tokens:
        text = tok.get("text", "")
        tdtw = tok.get("t_dtw", -1)
        has_dtw = isinstance(tdtw, (int, float)) and tdtw >= 0
        if _is_special_token(text):
            # Özel token da sınır için t_dtw taşıyabilir.
            if has_dtw:
                last_tdtw_cs = tdtw
            continue
        offs = tok.get("offsets", {})
        if has_dtw:
            end = tdtw / 100.0
            start = (last_tdtw_cs / 100.0) if last_tdtw_cs >= 0 else _ms_to_sec(offs.get("from", 0))
        else:
            start = _ms_to_sec(offs.get("from", 0))
            end = _ms_to_sec(offs.get("to", 0))
        p = tok.get("p", 0.0)
        # Boşlukla başlayan token YENİ kelime başlatır.
        if text.startswith(" ") or current is None:
            flush()
            current = {"pieces": [text], "start": start, "end": end, "ps": [p]}
        else:
            current["pieces"].append(text)
            current["end"] = end
            current["ps"].append(p)
        if has_dtw:
            last_tdtw_cs = tdtw
    flush()
    return words


def _speaker_for_time(turns, t):
    """
    Bir zaman noktasının (t saniye) hangi konuşmacıya ait olduğunu bulur.
    Kapsayan aralık(lar) varsa en uzununu seçer (örtüşmede ana konuşmacı); yoksa en yakını.
    """
    best_label = None
    best_dur = -1.0
    for tr in turns:
        if tr["start"] <= t <= tr["end"]:
            dur = tr["end"] - tr["start"]
            if dur > best_dur:
                best_dur = dur
                best_label = tr["speaker"]
    if best_label is not None:
        return best_label
    # Kapsayan yok → en yakın aralık.
    nearest = None
    ndist = None
    for tr in turns:
        d = min(abs(t - tr["start"]), abs(t - tr["end"]))
        if ndist is None or d < ndist:
            ndist = d
            nearest = tr["speaker"]
    return nearest


def whisper_json_to_adobe_transcript(whisper_data, turns=None):
    """
    whisper full JSON'unu Adobe Transcript spec'ine çevirir (whisper segmenti başına bir segment,
    tek konuşmacı). turns verilirse sonuç assign_speakers() ile konuşmacılara bölünür.

    NOT: Diarization + wav2vec2 birlikteyken run_transcription bu fonksiyonu turns OLMADAN çağırır,
    önce hizalar, SONRA assign_speakers'ı uygular — konuşmacı ataması kaba whisper zamanlarıyla
    değil hizalanmış kelime zamanlarıyla yapılsın diye.
    """
    lang_short = (whisper_data.get("result", {}) or {}).get("language", "") or ""
    adobe_lang = WHISPER_LANG_TO_ADOBE.get(lang_short.lower(), "??-??")
    sid = str(uuid.uuid4())
    segments = []

    for seg in whisper_data.get("transcription", []) or []:
        words = _group_tokens_to_words(seg.get("tokens", []) or [])
        if not words:
            continue
        # Segment zamanını kelimelerden türet (DTW ile tutarlı).
        seg_start = words[0]["start"]
        seg_end = words[-1]["start"] + words[-1]["duration"]
        segments.append({
            "duration": round(max(0.0, seg_end - seg_start), 3),
            "language": adobe_lang,
            "speaker": sid,
            "start": round(seg_start, 3),
            "words": words,
        })

    transcript = {
        "language": adobe_lang,
        "segments": segments,
        "speakers": [{"id": sid, "name": "Konuşmacı 1"}],
    }
    if turns:
        assign_speakers(transcript, turns)
    return transcript


# Noktalama gelmeyen uzun akışlarda "cümle" birden çok konuşmacıyı yutmasın: bundan uzun bir
# cümle, whisper segment sınırlarından parçalanıp her parça ayrı atanır.
MAX_SENTENCE_SECONDS = 20.0


def _sentence_units(flat):
    """flat = [(seg_index, word)] → cümle birimleri: [[flat indeksleri], ...].
    Cümle, eos (., !, ?, …) ile biten kelimede kapanır; çok uzun cümle segment sınırında bölünür."""
    sentences = []
    cur = []
    for i, (_, w) in enumerate(flat):
        cur.append(i)
        if w.get("eos"):
            sentences.append(cur)
            cur = []
    if cur:
        sentences.append(cur)

    units = []
    for sent in sentences:
        first = flat[sent[0]][1]
        last = flat[sent[-1]][1]
        if (last["start"] + last["duration"]) - first["start"] <= MAX_SENTENCE_SECONDS:
            units.append(sent)
            continue
        part = []
        for i in sent:
            if part and flat[i][0] != flat[part[-1]][0]:
                units.append(part)
                part = []
            part.append(i)
        if part:
            units.append(part)
    return units


def _unit_speaker(words, turns):
    """Bir cümlenin konuşmacısı: kelime süreleriyle en çok örtüşen turn'ün konuşmacısı.
    Hiç örtüşme yoksa (ör. sıfır süreli kelimeler) cümle ortasına en yakın turn."""
    u_start = min(w["start"] for w in words)
    u_end = max(w["start"] + w["duration"] for w in words)
    near = [t for t in turns if t["end"] > u_start and t["start"] < u_end]
    overlap = {}
    for w in words:
        ws = w["start"]
        we = ws + w["duration"]
        for t in near:
            ov = min(we, t["end"]) - max(ws, t["start"])
            if ov > 0:
                overlap[t["speaker"]] = overlap.get(t["speaker"], 0.0) + ov
    if overlap:
        return max(overlap.items(), key=lambda kv: kv[1])[0]
    return _speaker_for_time(turns, (u_start + u_end) / 2.0)


def assign_speakers(transcript, turns):
    """
    pyannote turn'lerini transkripte CÜMLE BAZINDA atar (yerinde).
    Her cümle, kelime süreleriyle en çok örtüştüğü konuşmacıya gider; segmentler yalnız
    konuşmacının değiştiği cümle sınırlarında bölünür → cümleler ortadan kırılmaz.
    speakers[] ilk görülme sırasına göre "Konuşmacı 1..N" olarak yeniden kurulur.
    """
    turns = [t for t in (turns or []) if t.get("end", 0) > t.get("start", 0)]
    segments = transcript.get("segments") or []
    if not turns or not segments:
        return transcript

    flat = [(si, w) for si, seg in enumerate(segments) for w in (seg.get("words") or [])]
    labels = [None] * len(flat)
    for unit in _sentence_units(flat):
        label = _unit_speaker([flat[i][1] for i in unit], turns) or "SPEAKER_00"
        for i in unit:
            labels[i] = label

    label_to_id = {}
    label_order = []
    new_segments = []
    k = 0
    for seg in segments:
        ws = seg.get("words") or []
        runs = []  # [(label, [words])]
        for w in ws:
            label = labels[k]
            k += 1
            if runs and runs[-1][0] == label:
                runs[-1][1].append(w)
            else:
                runs.append((label, [w]))
        for label, rws in runs:
            if label not in label_to_id:
                label_to_id[label] = str(uuid.uuid4())
                label_order.append(label)
            seg_start = rws[0]["start"]
            seg_end = max(w["start"] + w["duration"] for w in rws)
            new_segments.append({
                "duration": round(max(0.0, seg_end - seg_start), 3),
                "language": seg.get("language"),
                "speaker": label_to_id[label],
                "start": round(seg_start, 3),
                "words": rws,
            })

    transcript["segments"] = new_segments
    transcript["speakers"] = [
        {"id": label_to_id[lbl], "name": f"Konuşmacı {i + 1}"} for i, lbl in enumerate(label_order)
    ]
    return transcript


# ----------------------------------------------------------------------------
# Diarization (pyannote, izole venv) — opsiyonel
# ----------------------------------------------------------------------------

def diarization_status():
    """(available: bool, reason: str) — diarization kurulu ve etkin mi?"""
    if not (os.path.isfile(DIARIZE_VENV_PYTHON) and os.path.isfile(DIARIZE_SCRIPT)):
        return False, "kurulu değil (venv/diarize.py yok)"
    try:
        with open(DIARIZE_CONFIG, "r", encoding="utf-8") as fh:
            cfg = json.load(fh)
    except (OSError, ValueError):
        return False, "config.json yok/okunamadı"
    if not (cfg.get("hfToken") or "").strip():
        return False, "HF token yok"
    if not cfg.get("enabled", True):
        return False, "config'de devre dışı"
    return True, "hazır"


def run_diarization(wav_path):
    """
    diarize.py'yi (izole venv) subprocess olarak çalıştırır.
    Dönüş: (turns_list, error_or_None). Hata olsa bile çağıran tek-konuşmacı'ya düşebilir.
    """
    try:
        proc = subprocess.run(
            [DIARIZE_VENV_PYTHON, DIARIZE_SCRIPT, wav_path],
            capture_output=True,
            text=True,
            env=torch_subprocess_env(),
            timeout=DIARIZE_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired:
        return None, f"diarization {DIARIZE_TIMEOUT_SECONDS} sn içinde bitmedi"
    except OSError as exc:
        return None, f"diarize çalıştırılamadı: {exc}"

    # diarize.py JSON'u stdout'a yazar; uyarılar stderr'e. Son JSON satırını çöz.
    out = (proc.stdout or "").strip()
    json_line = None
    for line in reversed(out.splitlines()):
        s = line.strip()
        if s.startswith("{"):
            json_line = s
            break
    if not json_line:
        tail = (proc.stderr or out or "bilinmeyen")[-500:]
        return None, f"diarize çıktısı yok.\n{tail}"
    try:
        data = json.loads(json_line)
    except ValueError as exc:
        return None, f"diarize çıktısı çözümlenemedi: {exc}"
    if not data.get("ok"):
        return None, data.get("error", "bilinmeyen diarize hatası")
    return data.get("turns", []), None


# ----------------------------------------------------------------------------
# Hassas kelime hizalama (wav2vec2 / MMS forced alignment) — opsiyonel
# ----------------------------------------------------------------------------

def alignment_status():
    """(available, reason). torch venv + align_mms.py varsa kullanılabilir."""
    if not (os.path.isfile(ALIGN_VENV_PYTHON) and os.path.isfile(ALIGN_SCRIPT)):
        return False, "kurulu değil (venv/align_mms.py yok)"
    return True, "hazır"


def _run_align_script(payload):
    """align_mms.py'yi (izole venv) verilen girdiyle çalıştırır. Dönüş: (data_dict, error_or_None)."""
    req_path = OUTPUT_BASE + "_align_in.json"
    try:
        with open(req_path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False)
    except OSError as exc:
        return None, f"hizalama girdisi yazılamadı: {exc}"
    try:
        proc = subprocess.run(
            [ALIGN_VENV_PYTHON, ALIGN_SCRIPT, req_path],
            capture_output=True,
            text=True,
            env=torch_subprocess_env(),
            timeout=ALIGN_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired:
        return None, f"hizalama {ALIGN_TIMEOUT_SECONDS} sn içinde bitmedi"
    except OSError as exc:
        return None, f"align çalıştırılamadı: {exc}"

    out = (proc.stdout or "").strip()
    json_line = None
    for line in reversed(out.splitlines()):
        s = line.strip()
        if s.startswith("{"):
            json_line = s
            break
    if not json_line:
        tail = (proc.stderr or out or "bilinmeyen")[-500:]
        return None, f"align çıktısı yok.\n{tail}"
    try:
        data = json.loads(json_line)
    except ValueError as exc:
        return None, f"align çıktısı çözümlenemedi: {exc}"
    if not data.get("ok"):
        return None, data.get("error", "bilinmeyen align hatası")
    return data, None


def run_alignment(wav_path, words, win_start=None, win_end=None):
    """
    align_mms.py'yi (izole venv) çağırır; her kelime için {start,end} döndürür.
    win_start/win_end verilirse YALNIZ o ses penceresini hizalar (yerel, hızlı; düzenleme sonrası).
    Dönüş: (aligned_list_or_None, error_or_None). aligned_list girdiyle AYNI uzunlukta;
    hizalanamayan kelimeler için {"start": None, "end": None}.
    """
    payload = {"wav": wav_path, "words": words}
    if isinstance(win_start, (int, float)) and isinstance(win_end, (int, float)):
        payload["start"] = win_start
        payload["end"] = win_end
    data, err = _run_align_script(payload)
    if err:
        return None, err
    return data.get("words", []), None


def run_alignment_windows(wav_path, windows):
    """
    Birden çok pencereyi TEK align_mms.py çağrısında hizalar (model/ses bir kez yüklenir).
    windows: [{"start", "end", "words": [str, ...]}, ...]
    Dönüş: (results_or_None, error_or_None); results[i] = {"ok", "words", ["error"]}.
    """
    data, err = _run_align_script({"wav": wav_path, "windows": windows})
    if err:
        return None, err
    results = data.get("windows")
    if not isinstance(results, list) or len(results) != len(windows):
        return None, "hizalama sonucu pencere sayısı uyuşmuyor"
    return results, None


# Segment bazlı hizalamada whisper segment sınırlarının iki yanına eklenen pay (sn).
# whisper'ın segment zamanları genelde birkaç yüz ms içinde doğru; pay, kelimenin pencere
# dışına taşmasını önler ama komşu segmentin sesini fazla içeri almaz.
ALIGN_WINDOW_PAD = 0.5


def _fill_nulls(aligned):
    """Hizalanamayan (null) kelimeleri aynı liste içindeki komşulardan doldurur (yerinde)."""
    n = len(aligned)
    for i, a in enumerate(aligned):
        if a.get("start") is not None and a.get("end") is not None:
            continue
        prev_end = next((aligned[j]["end"] for j in range(i - 1, -1, -1)
                         if aligned[j].get("end") is not None), None)
        next_start = next((aligned[j]["start"] for j in range(i + 1, n)
                           if aligned[j].get("start") is not None), None)
        s = prev_end if prev_end is not None else next_start
        if s is None:
            return False  # listede hiç hizalı kelime yok
        e = next_start if next_start is not None else s
        aligned[i] = {"start": round(s, 3), "end": round(max(e, s), 3)}
    return True


def apply_alignment(transcript, wav_path):
    """
    Transkriptteki kelime zaman damgalarını wav2vec2 forced alignment ile DEĞİŞTİRİR.

    SEGMENT BAZLI: her whisper segmenti kendi ses penceresinde ([ilk kelime − 0,5 sn,
    son kelime + 0,5 sn]) hizalanır. Tüm kaydı tek parça hizalamak, uzun seslerde tek bir
    eşleşmeyen bölümün (tekrar, gürültü, transkript hatası) sonraki her şeyi sürüklemesine
    yol açıyordu (12 dk Türkçe kayıtta 54–79 sn kayma). Pencereler tek alt süreçte işlenir.

    Hizalanamayan kelimeler segment içi komşulardan doldurulur; hiç hizalanamayan segment
    whisper zamanlarını korur. Segment start/duration kelimelerden yeniden hesaplanır.
    Dönüş: (ok, error_or_note) — transcript yerinde güncellenir. ok=True iken ikinci değer,
    hizalanamayan segment varsa kısa bir nottur (yoksa None).
    """
    segments = [seg for seg in (transcript.get("segments") or []) if seg.get("words")]
    if not segments:
        return False, "hizalanacak kelime yok"

    windows = []
    for seg in segments:
        ws = seg["words"]
        seg_start = float(ws[0]["start"])
        seg_end = max(float(w["start"]) + float(w["duration"]) for w in ws)
        windows.append({
            "start": round(max(0.0, seg_start - ALIGN_WINDOW_PAD), 3),
            "end": round(seg_end + ALIGN_WINDOW_PAD, 3),
            "words": [w.get("text", "") for w in ws],
        })

    results, err = run_alignment_windows(wav_path, windows)
    if err:
        return False, err

    failed = 0
    first_err = None
    for seg, res in zip(segments, results):
        ws = seg["words"]
        aligned = res.get("words") or []
        if not res.get("ok") or len(aligned) != len(ws) or not _fill_nulls(aligned):
            failed += 1
            first_err = first_err or res.get("error") or "kelime sayısı uyuşmuyor"
            continue  # bu segment whisper zamanlarını korur
        for w, a in zip(ws, aligned):
            s = float(a["start"])
            e = float(a["end"])
            w["start"] = round(s, 3)
            w["duration"] = round(max(0.0, e - s), 3)

    if failed == len(segments):
        return False, first_err

    # Pencereler ±pay nedeniyle örtüşebilir: komşu segmentlerin kelimeleri çakışmasın.
    prev = None
    for seg in segments:
        for w in seg["words"]:
            if prev is not None:
                prev_end = prev["start"] + prev["duration"]
                if w["start"] < prev_end:
                    # Öncekini kısalt; yine de geride kalıyorsa bu kelimeyi ileri it.
                    prev["duration"] = round(max(0.0, w["start"] - prev["start"]), 3)
                    if w["start"] < prev["start"]:
                        end = w["start"] + w["duration"]
                        w["start"] = prev["start"]
                        w["duration"] = round(max(0.0, end - w["start"]), 3)
            prev = w

    _recompute_segment_times(segments)
    note = None
    if failed:
        note = f"{failed}/{len(segments)} segment hizalanamadı, whisper zamanı korundu ({first_err})"
    return True, note


def _recompute_segment_times(segments):
    """Segment start/duration'ı kelimelerden yeniden hesaplar (yerinde)."""
    for seg in segments:
        ws = seg.get("words") or []
        if not ws:
            continue
        seg_start = ws[0]["start"]
        seg_end = max(w["start"] + w["duration"] for w in ws)
        seg["start"] = round(seg_start, 3)
        seg["duration"] = round(max(0.0, seg_end - seg_start), 3)


# ----------------------------------------------------------------------------
# İş mantığı: whisper-cli'yi çalıştırıp SRT üret
# ----------------------------------------------------------------------------

def run_transcription(params):
    """
    Verilen parametrelerle whisper-cli'yi çalıştırır.
    Dönüş: (http_status, response_dict)
    """
    # 1) Parametreleri oku ve varsayılanları uygula.
    audio_path = params.get("audioPath")
    model_name = params.get("model", "ggml-large-v3-turbo.bin")
    language = params.get("language", "auto")
    max_len = params.get("maxLen", 42)
    split_on_word = params.get("splitOnWord", True)
    diarize = bool(params.get("diarize", False))
    dtw = bool(params.get("dtw", False))
    align = str(params.get("align", "") or "")  # "" | "wav2vec2"

    # 2) whisper-cli var mı?
    if not WHISPER_BIN:
        return 500, {
            "ok": False,
            "error": "whisper-cli (veya whisper-cpp) bulunamadı. Homebrew ile kurulu mu? "
                     "PATH veya /opt/homebrew/bin altını kontrol edin.",
        }

    # 3) Girdi sesini doğrula.
    if not audio_path or not isinstance(audio_path, str):
        return 400, {"ok": False, "error": "Eksik veya geçersiz 'audioPath' alanı."}
    audio_path = os.path.expanduser(audio_path)
    if not os.path.isfile(audio_path):
        return 400, {"ok": False, "error": f"Ses dosyası bulunamadı: {audio_path}"}

    # 4) Model yolunu çöz ve doğrula.
    #    model_name mutlak bir yol değilse models/ klasörüyle birleştirilir.
    model_path = model_name if os.path.isabs(model_name) else os.path.join(MODELS_DIR, model_name)
    if not os.path.isfile(model_path):
        return 400, {
            "ok": False,
            "error": f"Model bulunamadı: {model_path}. Mevcut modeller: {list_models()}",
        }

    # 5) Çıktı klasörünü hazırla ve eski çıktıları temizle (eski sonuç dönmesin diye).
    try:
        os.makedirs(TEMP_DIR, exist_ok=True)
        for old in (OUTPUT_SRT, OUTPUT_WHISPER_JSON, OUTPUT_TRANSCRIPT_JSON):
            if os.path.exists(old):
                os.remove(old)
    except OSError as exc:
        return 500, {"ok": False, "error": f"Çıktı klasörü hazırlanamadı: {exc}"}

    # 6) whisper-cli komutunu kur (bayraklar `whisper-cli --help` ile doğrulandı):
    #      -m  model yolu
    #      -f  girdi ses dosyası
    #      -l  dil ('auto' = otomatik algıla)
    #      -osrt           SRT dosyası üret
    #      -of  <yol>      çıktı dosyası (UZANTISIZ) -> <yol>.srt
    #      -ml  N          maksimum segment uzunluğu (karakter) — kısa, caption-dostu satırlar
    #      -sow            kelimeden böl (token yerine) — satırlar kelime ortasından kırılmaz
    #      -ojf            kelime/segment düzeyli FULL JSON üret (-> <yol>.json)
    #      -mc 0           önceki metni bağlam (prompt) olarak VERME. Aksi halde large-v3 uzun
    #                      kayıtlarda bir cümleye kilitlenip onu sona kadar tekrarlayabiliyor
    #                      (12 dk Türkçe toplantı: 06:40'tan sonra hep aynı cümle; -mc 0 ile temiz).
    cmd = [
        WHISPER_BIN,
        "-m", model_path,
        "-f", audio_path,
        "-l", str(language),
        "-mc", "0",
        "-osrt",
        "-ojf",
        "-of", OUTPUT_BASE,
    ]
    try:
        max_len_int = int(max_len)
    except (TypeError, ValueError):
        max_len_int = 0
    if max_len_int > 0:
        cmd += ["-ml", str(max_len_int)]
    if split_on_word:
        cmd += ["-sow"]
    # Hassas kelime zamanlama: DTW (cross-attention) hizalama. Preset model adından.
    # ÖNEMLİ: whisper.cpp DTW'yi flash attention ile DESTEKLEMİYOR ("dtw_token_timestamps is
    # not supported with flash_attn - disabling") → flash'ı KAPAT (-nfa), yoksa t_dtw boş (-1) kalır.
    if dtw:
        preset = dtw_preset_for_model(model_name)
        if preset:
            cmd += ["-nfa", "-dtw", preset]

    # 7) Çalıştır (senkron — whisper bitene kadar bekler).
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=TRANSCRIBE_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired:
        return 504, {
            "ok": False,
            "error": f"whisper-cli {TRANSCRIBE_TIMEOUT_SECONDS} sn içinde bitmedi (zaman aşımı).",
        }
    except OSError as exc:
        return 500, {"ok": False, "error": f"whisper-cli çalıştırılamadı: {exc}"}

    # 8) Hata kodu kontrolü. stderr'in son kısmını hata mesajına ekle (okunaklı olsun).
    if proc.returncode != 0:
        stderr_tail = (proc.stderr or "").strip()[-2000:]
        return 500, {
            "ok": False,
            "error": f"whisper-cli hata koduyla bitti ({proc.returncode}).\n--- stderr ---\n{stderr_tail}",
        }

    # 9) Üretilen SRT'yi oku.
    if not os.path.isfile(OUTPUT_SRT):
        stderr_tail = (proc.stderr or "").strip()[-2000:]
        return 500, {
            "ok": False,
            "error": f"whisper bitti ama SRT bulunamadı: {OUTPUT_SRT}\n--- stderr ---\n{stderr_tail}",
        }
    try:
        with open(OUTPUT_SRT, "r", encoding="utf-8") as fh:
            srt_text = fh.read()
    except OSError as exc:
        return 500, {"ok": False, "error": f"SRT okunamadı: {exc}"}

    # 10) (Opsiyonel) Konuşmacı ayrımı: istenmiş ve kuruluysa pyannote'u çalıştır.
    turns = None
    diarized = False
    diarize_warning = None
    if diarize:
        ok_diar, reason = diarization_status()
        if not ok_diar:
            diarize_warning = f"Diarization atlandı: {reason}"
        else:
            turns, derr = run_diarization(audio_path)
            if derr:
                turns = None
                diarize_warning = f"Diarization başarısız (tek konuşmacıya düşüldü): {with_ffmpeg_hint(derr)}"
            else:
                diarized = True

    # 11) whisper full JSON'u oku ve Adobe Transcript spec'ine çevir.
    #     (Panelin Transcript görünümü + native import köprüsü için.)
    transcript = None
    transcript_path = None
    speaker_count = 0
    try:
        if os.path.isfile(OUTPUT_WHISPER_JSON):
            with open(OUTPUT_WHISPER_JSON, "r", encoding="utf-8") as fh:
                whisper_data = json.load(fh)
            # Konuşmacılar burada DEĞİL, hizalamadan sonra atanır (bkz. 11.6).
            transcript = whisper_json_to_adobe_transcript(whisper_data)
            transcript_path = OUTPUT_TRANSCRIPT_JSON
    except (OSError, ValueError) as exc:
        # Transcript dönüşümü başarısız olsa bile SRT'yi döndürmeye devam et.
        transcript = None
        transcript_path = None
        sys.stderr.write(f"[companion] transcript dönüşüm hatası: {exc}\n")

    # 11.5) (Opsiyonel) Hassas kelime hizalama: wav2vec2 (MMS) forced alignment.
    #       whisper'ın kelime zamanlarını akustik hizalamayla DEĞİŞTİRİR (<100ms).
    aligned_applied = False
    align_warning = None
    if align == "wav2vec2" and transcript:
        ok_a, reason_a = alignment_status()
        if not ok_a:
            align_warning = f"Hizalama atlandı: {reason_a}"
        else:
            ok2, aerr = apply_alignment(transcript, audio_path)
            if ok2:
                aligned_applied = True
                if aerr:  # kısmi: bazı segmentler whisper zamanını korudu
                    align_warning = f"Hizalama kısmi: {aerr}"
            else:
                align_warning = f"Hizalama başarısız (whisper zamanlaması korundu): {with_ffmpeg_hint(aerr)}"

    # 11.6) Konuşmacı ataması — hizalamadan SONRA (varsa kesin kelime zamanlarıyla), cümle bazında.
    if transcript is not None:
        if turns:
            assign_speakers(transcript, turns)
        speaker_count = len(transcript.get("speakers", []))

    # Transcript'i (hizalanmış olabilir) diske yaz.
    if transcript is not None:
        try:
            with open(OUTPUT_TRANSCRIPT_JSON, "w", encoding="utf-8") as fh:
                json.dump(transcript, fh, ensure_ascii=False, indent=2)
            transcript_path = OUTPUT_TRANSCRIPT_JSON
        except OSError as exc:
            sys.stderr.write(f"[companion] transcript yazma hatası: {exc}\n")

    # 12) Başarı.
    return 200, {
        "ok": True,
        "srtPath": OUTPUT_SRT,
        "srt": srt_text,
        "transcriptPath": transcript_path,
        "transcript": transcript,
        "diarized": diarized,
        "speakerCount": speaker_count,
        "diarizeWarning": diarize_warning,
        "aligned": aligned_applied,
        "alignWarning": align_warning,
    }


# ----------------------------------------------------------------------------
# HTTP sunucu
# ----------------------------------------------------------------------------

class CompanionHandler(BaseHTTPRequestHandler):
    # Sunucu kimliğini sade tut.
    server_version = "PremiereWhisperCompanion/1.0"

    def _write_cors_headers(self):
        """
        TÜM yanıtlara eklenen CORS başlıkları. UXP (Chromium tabanlı), bu başlıklar
        gelmezse cevabı reddeder; bu yüzden hem /health hem /transcribe hem de
        preflight (OPTIONS) yanıtlarında bunlar bulunmalı.
        """
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status, payload):
        """JSON gövdesini CORS başlıklarıyla birlikte gönderir (UTF-8)."""
        body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._write_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        # POST /transcribe'dan ÖNCE tarayıcı/UXP bir "preflight" (ön-uçuş) OPTIONS
        # isteği gönderir. Buna 200 + CORS başlıkları + BOŞ gövde ile yanıt vermek
        # preflight'ın geçmesi için yeterlidir.
        self.send_response(200)
        self._write_cors_headers()
        self.send_header("Access-Control-Max-Age", "86400")  # preflight'ı 1 gün önbellekle
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        route = self.path.split("?")[0]
        if route == "/download-status":
            self._send_json(200, download_status())
            return
        if route == "/install-status":
            self._send_json(200, install_status())
            return
        if route == "/health":
            diar_ok, diar_reason = diarization_status()
            align_ok, align_reason = alignment_status()
            ff_ok, ff_libs = ffmpeg_status()
            self._send_json(200, {
                "status": "ok",
                "models": list_models(),
                "catalog": MODEL_CATALOG,          # panelde "Model indir" için seçenekler
                "whisper": WHISPER_BIN or "(bulunamadı)",
                "diarization": {"available": diar_ok, "reason": diar_reason},
                "alignment": {"available": align_ok, "reason": align_reason},
                # Diarization/hizalama (torchcodec) FFmpeg kütüphanelerine muhtaç. Gelişmiş paket
                # kuruluyken FFmpeg yoksa panel bu uyarıyı gösterir.
                "ffmpeg": {
                    "available": ff_ok,
                    "libDirs": ff_libs,
                    "warning": None if (ff_ok or not align_ok) else FFMPEG_MISSING_WARNING,
                },
                # Panelin SABİT yola ('~/PremiereWhisper') bağımlı kalmaması için companion
                # kendi kurulum konumunu bildirir; panel bu yolları /health'ten okur. Böylece
                # kurucu nereye kurarsa kursun (örn. /Applications/PremiereWhisper) panel uyumlanır.
                "paths": {
                    "baseDir": BASE_DIR,
                    "tempDir": TEMP_DIR,
                    "modelsDir": MODELS_DIR,
                    "presetDir": os.path.join(BASE_DIR, "presets"),
                },
            })
        else:
            self._send_json(404, {"ok": False, "error": f"Bilinmeyen yol: {self.path}"})

    def do_POST(self):
        path = self.path.split("?")[0]

        # Panelden gelen kapatma isteği: önce 200 (CORS'lu) gönder, SONRA servisi
        # düzgünce durdur. shutdown() ayrı thread'de çağrılır ki yanıt önce gitsin
        # ve serve_forever döngüsü temiz biçimde sona ersin.
        if path == "/shutdown":
            self._send_json(200, {"ok": True, "message": "Companion kapanıyor."})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return

        # Model indirme: arka planda başlatır, hemen döner. İlerleme /download-status'tan.
        if path == "/download-model":
            try:
                length = int(self.headers.get("Content-Length", 0))
            except (TypeError, ValueError):
                length = 0
            raw = self.rfile.read(length) if length > 0 else b""
            try:
                params = json.loads(raw.decode("utf-8")) if raw else {}
            except (json.JSONDecodeError, UnicodeDecodeError) as exc:
                self._send_json(400, {"ok": False, "error": f"Geçersiz JSON: {exc}"})
                return
            status, payload = start_model_download(params.get("name"))
            self._send_json(status, payload)
            return

        # Düzenleme sonrası bir segmenti wav2vec2 ile yeniden hizala (yerel pencere).
        if path == "/align":
            try:
                length = int(self.headers.get("Content-Length", 0))
            except (TypeError, ValueError):
                length = 0
            raw = self.rfile.read(length) if length > 0 else b""
            try:
                params = json.loads(raw.decode("utf-8")) if raw else {}
            except (json.JSONDecodeError, UnicodeDecodeError) as exc:
                self._send_json(400, {"ok": False, "error": f"Geçersiz JSON: {exc}"})
                return
            status, payload = align_words(params)
            self._send_json(status, payload)
            return

        # Gelişmiş kurulum başlat (arka plan; ilerleme /install-status'tan).
        if path == "/install-advanced":
            status, payload = start_advanced_install()
            self._send_json(status, payload)
            return

        # HF token kaydet (diarization için; lisans HF'de ayrıca kabul edilir).
        if path == "/set-hf-token":
            try:
                length = int(self.headers.get("Content-Length", 0))
            except (TypeError, ValueError):
                length = 0
            raw = self.rfile.read(length) if length > 0 else b""
            try:
                params = json.loads(raw.decode("utf-8")) if raw else {}
            except (json.JSONDecodeError, UnicodeDecodeError) as exc:
                self._send_json(400, {"ok": False, "error": f"Geçersiz JSON: {exc}"})
                return
            status, payload = set_hf_token(params.get("token"))
            self._send_json(status, payload)
            return

        if path != "/transcribe":
            self._send_json(404, {"ok": False, "error": f"Bilinmeyen yol: {self.path}"})
            return

        # 1) Gövdeyi oku.
        try:
            length = int(self.headers.get("Content-Length", 0))
        except (TypeError, ValueError):
            length = 0
        raw = self.rfile.read(length) if length > 0 else b""

        # 2) JSON çöz.
        try:
            params = json.loads(raw.decode("utf-8")) if raw else {}
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            self._send_json(400, {"ok": False, "error": f"Geçersiz JSON gövdesi: {exc}"})
            return

        # 3) İşi yap (her şey try/except'li; içeride kendi hata kodlarını döndürür).
        try:
            status, payload = run_transcription(params)
        except Exception as exc:  # beklenmeyen her şeye karşı son emniyet
            status, payload = 500, {"ok": False, "error": f"Beklenmeyen hata: {exc}"}
        self._send_json(status, payload)

    def log_message(self, fmt, *args):
        # İstekleri sade tek satır olarak servis çıktısına yaz.
        sys.stderr.write("[companion] %s - %s\n" % (self.address_string(), fmt % args))


def main():
    # temp/ klasörünü baştan oluştur: panel, sesi (WAV) companion'a vermeden ÖNCE
    # buraya yazar; yeni kurulum konumunda (/Applications/PremiereWhisper) henüz var olmayabilir.
    os.makedirs(TEMP_DIR, exist_ok=True)
    httpd = ThreadingHTTPServer((HOST, PORT), CompanionHandler)
    print("=" * 60)
    print(" Premiere Whisper companion servisi çalışıyor")
    print(f"   Adres   : http://{HOST}:{PORT}  (yalnızca yerel makine)")
    print(f"   whisper : {WHISPER_BIN or '(BULUNAMADI!)'}")
    print(f"   modeller: {list_models()}")
    print("   Durdurmak için: Ctrl+C")
    print("=" * 60)
    sys.stdout.flush()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nKapatılıyor…")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
