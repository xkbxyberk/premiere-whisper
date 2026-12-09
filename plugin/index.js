/*
 * Premiere Whisper — UXP panel mantığı.
 *
 * Faz 7 (bu adım): GÖRSEL/yapısal yeniden tasarım (Premiere "Text" paneli hissi).
 * İŞLEV DEĞİŞMEDİ: companion bağlantısı (/health, /transcribe), model/dil dropdown'ları,
 * "Transkribe Et" zinciri (export → transcribe → import) ve debug butonları aynen çalışır.
 * Yeni: caption sonuç listesi, boş/ilerleme/hata durumları ve arama filtresi.
 *
 * Premiere API'sine `require("premierepro")`; companion'a global `fetch` ile erişilir.
 * Metot çağrıları Promise tabanlı → await + try/catch. Düz özellikler senkron.
 */

const ppro = require("premierepro");
const uxp = require("uxp");

// UXP yerel dosya sistemi (manifest'te localFileSystem: "fullAccess" gerekir).
const lfs = uxp.storage.localFileSystem;
const fsTypes = uxp.storage.types;
const shell = uxp.shell; // harici app açmak için (manifest'te launchProcess izni gerekir)

/* ------------------------------------------------------------------ *
 * Sabitler
 * ------------------------------------------------------------------ */

/** Kullanıcının ev dizinini döndürür (os modülü yoksa bilinen yedeğe düşer). */
function getHomeDir() {
  try {
    const os = require("os");
    if (os && typeof os.homedir === "function") {
      const home = os.homedir();
      if (home) {
        return home;
      }
    }
  } catch (e) {
    // os modülü kullanılamıyorsa yedeği kullan.
  }
  return "/Users/akbay";
}

// Yol değişkenleri: VARSAYILAN olarak ~/PremiereWhisper (geliştirme kurulumu).
// Companion bağlanınca GERÇEK kurulum yollarını /health'ten bildirir ve
// applyCompanionPaths() bunları günceller — böylece kurucu konumu (örn.
// ~/Library/Application Support/PremiereWhisper) panele SABİT kodlanmaz. Bu yüzden
// `const` değil `let`.
let BASE_DIR = `${getHomeDir()}/PremiereWhisper`;
let TEMP_DIR = `${BASE_DIR}/temp`;
let AUDIO_OUT_PATH = `${TEMP_DIR}/sequence_audio.wav`;
let TRANSCRIPT_SRT_PATH = `${TEMP_DIR}/transcript.srt`;
let ADOBE_JSON_PATH = `${TEMP_DIR}/transcript_adobe.json`; // düzenleme sonrası buraya yazılır
let PRESET_DIR = `${BASE_DIR}/presets`;
const SRT_PATH = `${BASE_DIR}/altyazi_turbo.srt`; // debug Buton B'nin test SRT'si

// Companion servisi (yalnızca yerel makine, port 8765).
// NOT: UXP, IP adreslerine (127.0.0.1) izin vermiyor; bu yüzden "localhost"
// (domain adı) kullanıyoruz. Companion 127.0.0.1'de dinler; macOS'ta localhost
// bunu çözer.
const COMPANION_BASE = "http://localhost:8765";
const HEALTH_URL = `${COMPANION_BASE}/health`;
const TRANSCRIBE_URL = `${COMPANION_BASE}/transcribe`;
const SHUTDOWN_URL = `${COMPANION_BASE}/shutdown`;
const DOWNLOAD_MODEL_URL = `${COMPANION_BASE}/download-model`;
const DOWNLOAD_STATUS_URL = `${COMPANION_BASE}/download-status`;
const INSTALL_ADVANCED_URL = `${COMPANION_BASE}/install-advanced`;
const INSTALL_STATUS_URL = `${COMPANION_BASE}/install-status`;
const SET_HF_TOKEN_URL = `${COMPANION_BASE}/set-hf-token`;
const ALIGN_URL = `${COMPANION_BASE}/align`;

// Gelişmiş kurulum rehberindeki resmi bağlantılar (tarayıcıda açılır).
const HF_JOIN_URL = "https://huggingface.co/join";
const HF_TOKENS_URL = "https://huggingface.co/settings/tokens";
const HF_MODEL_URL = "https://huggingface.co/pyannote/speaker-diarization-community-1";

// Görünmez başlatıcı app (shell.openPath ile açılır; argüman geçilemediği için
// python3 ve server.py yolları app içine gömülü).
const START_APP_PATH = `${BASE_DIR}/StartCompanion.app`;

// Companion kapalıyken gösterilecek net yönerge.
const COMPANION_DOWN_MSG =
  "Companion servisi çalışmıyor.\n" +
  "Yeni bir Terminal açıp şunu çalıştırın:\n" +
  "  python3 ~/PremiereWhisper/companion/server.py\n" +
  "sonra 'Yenile'ye basın.";

// .epr preset bulunamadığında gösterilecek yardım metni.
const PRESET_HELP_TEXT = [
  "Dışa aktarma için bir ses (WAV) export preset'i (.epr) gerekiyor —",
  "UXP'de yerleşik bir preset yolu API'si yok, bu yüzden bir preset gerekli.",
  "Seçim iptal edildi.",
  "",
  "Kalıcı çözüm: bir .epr oluşturup şuraya koyun (panel onu otomatik bulur):",
  `  ${PRESET_DIR}/`,
  "",
  "Preset nasıl oluşturulur (tek seferlik):",
  "  Premiere > Dosya > Dışa Aktar > Medya…",
  "  Biçim (Format): Waveform Audio  →  Preset Kaydet (Save Preset)",
  "  Kaydedilen .epr'yi yukarıdaki presets klasörüne kopyalayın.",
].join("\n");

// Meşgulken devre dışı bırakılacak butonlar.
const BUTTON_IDS = [
  "transcribeButton",
  "refreshButton",
  "companionToggle",
  "testButton",
  "exportAudioButton",
  "importCaptionButton",
];

// Boş durum / ilerleme ikonu — çalışan büyüteç gibi tamamen STROKE tabanlı
// (dolgu YOK; UXP bu panelde dolgulu şekilleri çizmiyor). Dış çerçeve + caption çizgileri.
const ICON_CAPTIONS =
  '<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">' +
  '<rect x="7" y="12" width="34" height="24" rx="3" fill="none" stroke="currentColor" stroke-width="2"/>' +
  '<line x1="13" y1="22" x2="23" y2="22" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
  '<line x1="27" y1="22" x2="35" y2="22" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
  '<line x1="13" y1="29" x2="21" y2="29" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
  '<line x1="25" y1="29" x2="35" y2="29" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
  "</svg>";

// Basit uygulama durumu.
const state = {
  models: [],
  modelCatalog: [], // /health'ten gelen indirilebilir modeller (boşsa indirme arayüzü yok)
  // İndirme durumu TEK KAYNAK olarak burada (DOM'da değil) → arayüz yeniden çizilse bile kaybolmaz.
  download: { active: false, name: null, pct: 0, received: 0, total: 0, error: null },
  _downloadPolling: false,
  // Gelişmiş kurulum (torch+pyannote venv) durumu — tek kaynak state'te.
  install: { active: false, phase: null, elapsed: 0, error: null },
  _installPolling: false,
  _tokenError: null,
  selectedModel: null,
  selectedLanguage: "auto",
  busy: false,
  companionConnected: false,
  diarizationAvailable: false, // companion'da pyannote kurulu/etkin mi
  diarizeEnabled: false, // kullanıcı "Konuşmacıları ayır" anahtarı
  captions: [], // [{ index, start, end, text }]  (SRT'den; Captions-stili)
  transcript: null, // companion'dan gelen Adobe-format transkript
  paragraphs: [], // [{ speaker, start, end, text }]  (Transcript-stili, kelimelerden)
  searchQuery: "",
  selectedCaptionIndex: null,
  // Görünüm + arama seçenekleri (⋯ menüsünden değiştirilir).
  showPauses: true,
  showLowConf: true,
  searchWholeWord: false,
  searchMatchCase: false,
  followPlayhead: false, // oynatmayı takip et (aktif satırı vurgula)
  splittingSegIndex: null, // o an "böl" modundaki segment indeksi
  activeTab: "transcript", // "transcript" | "captions"
  captionCues: null, // [{ index, start, end, text }] — Create captions çıktısı (düzenlenebilir)
  captionFps: 25, // caption oluşturulurken alınan sekans kare hızı (zaman kodu için)
  alignmentAvailable: false, // wav2vec2 (MMS) hizalama kurulu mu (/health)
  ffmpegWarning: null, // gelişmiş paket kurulu ama FFmpeg yoksa /health'in uyarısı
  transcriptTiming: null, // son transkripsiyonda kullanılan zamanlama: standard|dtw|wav2vec2
  _timingDefaultApplied: false, // akıllı varsayılan yalnız bir kez uygulanır
};

// (Paragraf görünümü: native Text paneli SEGMENT başına bir satır gösteriyor;
//  biz de aynısını yapıyoruz — segment sınırlarını koruruz, yeniden akıtmayız.)
const LOW_CONF_THRESHOLD = 0.5; // bu güvenin altındaki kelimeler vurgulanır
const PAUSE_DISPLAY_SEC = 0.5;  // ardışık segmentler arası bu boşluk → pause göstergesi

/* ------------------------------------------------------------------ *
 * Küçük yardımcılar
 * ------------------------------------------------------------------ */

function fileUrl(nativePath) {
  return `file:${nativePath}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Kısa element oluşturma yardımcısı (textContent UTF-8 güvenli). */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text != null) {
    node.textContent = text;
  }
  return node;
}

/* --- Özel tooltip (UXP yerleşik `title` tooltip'ini span'lerde göstermiyor) --- */
let _tooltipEl = null;

function ensureTooltip() {
  if (!_tooltipEl) {
    _tooltipEl = el("div", "pw-tooltip");
    document.body.appendChild(_tooltipEl);
  }
  return _tooltipEl;
}

/** Bir öğenin üstünde küçük tooltip gösterir. */
function showTooltip(text, anchorEl) {
  const tip = ensureTooltip();
  tip.textContent = text;
  tip.style.display = "block";
  try {
    const r = anchorEl.getBoundingClientRect();
    // Öğenin üstüne yerleştir; ekran dışına taşmasın diye hafif sınırla.
    const top = Math.max(2, r.top - 22);
    const left = Math.max(2, r.left);
    tip.style.top = `${top}px`;
    tip.style.left = `${left}px`;
  } catch (e) {
    /* konum hesaplanamazsa görünür kalır */
  }
}

function hideTooltip() {
  if (_tooltipEl) {
    _tooltipEl.style.display = "none";
  }
}

/** Verilen native yolda bir dosya/klasör var mı? */
async function entryExists(nativePath) {
  try {
    await lfs.getEntryWithUrl(fileUrl(nativePath));
    return true;
  } catch (e) {
    return false;
  }
}

/** Klasör yoksa oluşturur (üst klasörün var olduğu varsayılır). */
async function ensureFolder(nativePath) {
  try {
    return await lfs.getEntryWithUrl(fileUrl(nativePath));
  } catch (e) {
    return await lfs.createEntryWithUrl(fileUrl(nativePath), { type: fsTypes.folder });
  }
}

/** Bir dosyanın bayt cinsinden boyutunu döndürür. */
async function getFileSize(nativePath) {
  const entry = await lfs.getEntryWithUrl(fileUrl(nativePath));
  const meta = await entry.getMetadata();
  return meta && typeof meta.size === "number" ? meta.size : -1;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${i === 0 ? value : value.toFixed(1)} ${units[i]}`;
}

function formatDuration(totalSeconds) {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? totalSeconds : 0;
  const whole = Math.floor(safe);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** Bir hatayı okunaklı metne çevirir (tip + mesaj). Gerçek nedeni gizlemez. */
function describeError(err) {
  if (!err) {
    return "bilinmeyen hata";
  }
  if (typeof err === "string") {
    return err;
  }
  const name = err.name ? `${err.name}: ` : "";
  return `${name}${err.message || String(err)}`;
}

/**
 * Çıktı (durum şeridi) alanını günceller.
 * @param {string} message
 * @param {"info"|"success"|"warn"|"error"} kind
 */
function setOutput(message, kind = "info") {
  const output = document.getElementById("output");
  if (!output) {
    return;
  }
  output.textContent = message;
  output.classList.remove("is-success", "is-warn", "is-error");
  const dot = document.getElementById("statusDot");
  if (dot) {
    dot.classList.remove("is-success", "is-warn", "is-error");
  }
  if (kind === "success") {
    output.classList.add("is-success");
    if (dot) dot.classList.add("is-success");
  } else if (kind === "warn") {
    output.classList.add("is-warn");
    if (dot) dot.classList.add("is-warn");
  } else if (kind === "error") {
    output.classList.add("is-error");
    if (dot) dot.classList.add("is-error");
  }
  // Hata/uyarı okunması önemli → durum çubuğunu otomatik aç.
  if (kind === "error" || kind === "warn") {
    setStatusCollapsed(false);
  }
}

/** Durum çubuğunu aç/kapat (kapalı = ince tek satır). */
function setStatusCollapsed(collapsed) {
  const bar = document.getElementById("statusbar");
  if (!bar) {
    return;
  }
  bar.classList.toggle("is-collapsed", collapsed);
  const caret = document.getElementById("statusCaret");
  if (caret) {
    caret.textContent = collapsed ? "▸" : "▾";
  }
}

/** Companion durum satırını günceller. Renkli nokta (●) metnin rengini alır. */
function setCompanionStatus(message, kind = "info", detail = "") {
  const elx = document.getElementById("companionStatus");
  if (!elx) {
    return;
  }
  // Renkli durum noktası: metinle aynı renkte "●" — basit ve herkesin anladığı.
  elx.textContent = `● ${message}`;
  elx.title = detail || ""; // teknik ayrıntı (model/whisper yolu) sadece üzerine gelince
  elx.classList.remove("is-ok", "is-warn", "is-error");
  if (kind === "ok") {
    elx.classList.add("is-ok");
  } else if (kind === "warn") {
    elx.classList.add("is-warn");
  } else if (kind === "error") {
    elx.classList.add("is-error");
  }
}

/** Meşgul durumunu ayarlar: butonları/pikerları kilitle, ana buton metnini değiştir. */
function setBusy(busy) {
  state.busy = busy;
  for (const id of BUTTON_IDS) {
    const elx = document.getElementById(id);
    if (elx) {
      elx.disabled = busy;
    }
  }
  const mp = document.getElementById("modelPicker");
  if (mp) {
    mp.disabled = busy;
  }
  const transcribe = document.getElementById("transcribeButton");
  if (transcribe) {
    transcribe.textContent = busy ? "İşleniyor…" : "Transkribe Et";
  }
}

/** Aktif projeyi döndürür; yoksa null. */
async function requireActiveProject() {
  const project = await ppro.Project.getActiveProject();
  return project || null;
}

/** Aktif sekansı döndürür; yoksa null. */
async function getActiveSequence() {
  const project = await requireActiveProject();
  if (!project) {
    return null;
  }
  return (await project.getActiveSequence()) || null;
}

/* ------------------------------------------------------------------ *
 * Playhead senkronu — satıra/zamana tıkla → o ana git; takip vurgusu
 * ------------------------------------------------------------------ */

let _rowEls = []; // [{ el, start, end }] — aktif satır vurgusu için
let _followTimer = null;
let _followBusy = false;

/** Premiere oynatma kafasını verilen saniyeye taşır (teşhisli). */
async function seekToSeconds(seconds) {
  try {
    const seq = await getActiveSequence();
    if (!seq) {
      setOutput("Aktif sekans yok; konuma gidilemedi. (Timeline'da bir sekans açık olmalı.)", "warn");
      return;
    }
    // New World: tam TickTime tipi şart (implicit coercion yok).
    const sec = Number(seconds) || 0;
    const tt = ppro.TickTime.createWithSeconds(sec);
    const ok = await seq.setPlayerPosition(tt);
    // Teşhis: dönüş değerini ve hedefi her zaman göster (playhead sorununu izlemek için).
    setOutput(
      `Playhead → ${sec.toFixed(2)} sn  ·  setPlayerPosition: ${ok}  ·  sekans: "${seq.name || "?"}"` +
        (ok === false ? "\n(false: sekans Program monitöründe aktif/odakta olmayabilir.)" : ""),
      ok === false ? "warn" : "info"
    );
  } catch (e) {
    setOutput("Konuma gidilemedi: " + describeError(e), "error");
  }
}

function stopFollow() {
  if (_followTimer) {
    clearInterval(_followTimer);
    _followTimer = null;
  }
  for (const r of _rowEls) {
    if (r.el) {
      r.el.classList.remove("is-playing");
    }
  }
}

function startFollow() {
  stopFollow();
  if (!state.followPlayhead) {
    return;
  }
  _followTimer = setInterval(followTick, 400);
}

/** Oynatma konumunu okuyup aktif satırı vurgular (ve görünür kılar). */
async function followTick() {
  if (_followBusy || !state.followPlayhead) {
    return;
  }
  _followBusy = true;
  try {
    const seq = await getActiveSequence();
    if (!seq) {
      return;
    }
    const pos = await seq.getPlayerPosition();
    const t = pos && typeof pos.seconds === "number" ? pos.seconds : -1;
    let activeEl = null;
    for (const r of _rowEls) {
      const on = t >= r.start && t < r.end;
      if (r.el) {
        r.el.classList.toggle("is-playing", on);
      }
      if (on) {
        activeEl = r.el;
      }
    }
    if (activeEl && activeEl.scrollIntoView) {
      try {
        activeEl.scrollIntoView({ block: "nearest" });
      } catch (e) {
        /* yut */
      }
    }
  } catch (e) {
    /* sessiz — sekans/oynatma okunamayabilir */
  } finally {
    _followBusy = false;
  }
}

/* ------------------------------------------------------------------ *
 * Sonuç alanı: caption listesi / boş durum / ilerleme / hata
 * ------------------------------------------------------------------ */

function clearResults() {
  hideTooltip(); // yeniden çizimde takılı kalan tooltip'i gizle
  closeMenu(); // açık konuşmacı menüsünü kapat
  const results = document.getElementById("results");
  if (results) {
    while (results.firstChild) {
      results.removeChild(results.firstChild);
    }
  }
  return results;
}

/** Ortalanmış bir "durum" görünümü (boş/ilerleme/hata) oluşturur. */
function showState(modifierClass, iconSvg, title, hint) {
  const results = clearResults();
  if (!results) {
    return;
  }
  const wrap = el("div", `state ${modifierClass}`);
  if (iconSvg) {
    const icon = el("div", "state-icon");
    icon.innerHTML = iconSvg;
    wrap.appendChild(icon);
  }
  if (title) {
    wrap.appendChild(el("div", "state-title", title));
  }
  if (hint) {
    wrap.appendChild(el("div", "state-hint", hint));
  }
  results.appendChild(wrap);
}

function showEmptyState(title, hint) {
  showState(
    "state-empty",
    ICON_CAPTIONS,
    title || "Henüz altyazı yok",
    hint || "Bir sekans seçip Transkribe Et'e basın."
  );
}

function showProgressState(text, hint) {
  showState("state-progress", ICON_CAPTIONS, text || "İşleniyor…", hint || "Bu biraz sürebilir.");
}

/** Bir ilerleme ekranındaki alt metni (hint) günceller — DOM'u yeniden kurmadan. */
function setProgressHint(hint) {
  const node = document.querySelector("#results .state-hint");
  if (node) {
    node.textContent = hint;
  }
}

function showErrorState(text) {
  showState("state-error", ICON_CAPTIONS, text || "İşlem başarısız oldu", "Ayrıntı için aşağıdaki Durum'a bakın.");
}

/**
 * SRT metnini { index, start, end, text } dizisine ayrıştırır.
 */
function parseSrt(srt) {
  if (!srt) {
    return [];
  }
  const blocks = String(srt).replace(/\r/g, "").trim().split(/\n\n+/);
  const entries = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    if (lines.length < 2) {
      continue;
    }
    // İlk satır sayıysa numara odur; değilse zaman satırı baştadır.
    let timeIdx = 0;
    let index = parseInt(lines[0], 10);
    if (Number.isFinite(index) && lines[0].trim() === String(index)) {
      timeIdx = 1;
    } else {
      index = entries.length + 1;
      timeIdx = 0;
    }
    const timeLine = lines[timeIdx] || "";
    const m = timeLine.match(
      /(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})/
    );
    if (!m) {
      continue;
    }
    const text = lines.slice(timeIdx + 1).join("\n").trim();
    entries.push({ index, start: m[1], end: m[2], text });
  }
  return entries;
}

/** Caption satırlarını (verilen liste) sonuç alanına çizer. */
function buildCaptionList(entries) {
  const results = clearResults();
  if (!results) {
    return;
  }
  const list = el("div", "cap-list");
  for (const entry of entries) {
    const row = el("div", "cap-row");
    row.setAttribute("data-index", String(entry.index));
    if (state.selectedCaptionIndex === entry.index) {
      row.classList.add("is-selected");
    }

    row.appendChild(el("div", "cap-num", String(entry.index)));

    const times = el("div", "cap-times");
    times.appendChild(el("div", "cap-in", entry.start));
    times.appendChild(el("div", "cap-out", entry.end));
    row.appendChild(times);

    row.appendChild(el("div", "cap-text", entry.text));

    // Salt-okunur seçim (mavi sol şerit); düzenleme sonraki faz.
    row.addEventListener("click", () => {
      state.selectedCaptionIndex = entry.index;
      const rows = list.querySelectorAll(".cap-row");
      for (const r of rows) {
        r.classList.remove("is-selected");
      }
      row.classList.add("is-selected");
    });

    list.appendChild(row);
  }
  results.appendChild(list);
}

/** Saniyeyi HH:MM:SS zaman koduna çevirir (Transcript görünümü için). */
function formatTimecode(totalSeconds) {
  return formatDuration(totalSeconds);
}

/** Saniyeyi kare bazlı zaman koduna çevirir: HH:MM:SS:FF (native Captions gibi). */
function formatTimecodeFrames(totalSeconds, fps) {
  const f = fps && fps > 0 ? fps : 25;
  const fpsInt = Math.max(1, Math.round(f));
  const totalFrames = Math.max(0, Math.round((Number(totalSeconds) || 0) * f));
  const frames = totalFrames % fpsInt;
  const totalSec = Math.floor(totalFrames / fpsInt);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const p2 = (n) => String(n).padStart(2, "0");
  return `${p2(h)}:${p2(m)}:${p2(s)}:${p2(frames)}`;
}

/**
 * Adobe-format transkripti, native Text paneli gibi SEGMENT başına bir satıra çevirir.
 * (Segment sınırlarını korur; yeniden akıtmaz — native'le aynı görünüm.)
 * @returns {Array<{speaker:string, start:number, end:number, text:string}>}
 */
function buildParagraphs(transcript) {
  if (!transcript || !Array.isArray(transcript.segments)) {
    return [];
  }
  // speaker id -> ad eşlemesi.
  const speakerName = {};
  for (const sp of transcript.speakers || []) {
    if (sp && sp.id) {
      speakerName[sp.id] = sp.name || "Konuşmacı";
    }
  }

  const rows = [];
  for (let i = 0; i < transcript.segments.length; i += 1) {
    const seg = transcript.segments[i];
    const words = seg.words || [];
    const text = words.map((w) => w.text || "").join(" ").trim();
    if (!text) {
      continue;
    }
    const start =
      typeof seg.start === "number" ? seg.start : (words[0] && words[0].start) || 0;
    const dur = typeof seg.duration === "number" ? seg.duration : 0;
    rows.push({
      segIndex: i, // transcript.segments içindeki gerçek indeks (düzenleme için)
      speakerId: seg.speaker, // konuşmacı id (yeniden adlandırma için)
      speaker: speakerName[seg.speaker] || "Konuşmacı",
      start,
      end: start + dur,
      text,
      words: words, // düşük-güven vurgusu için kelime düzeyli veri
      edited: !!seg._edited,
      realigning: !!seg._realigning, // wav2vec2 ile yeniden hizalanıyor (gösterge)
    });
  }
  return rows;
}

/** Bir satırın metnini, kelimeleri span olarak (düşük-güven vurgulu) içeren div döndürür. */
function buildTextDiv(rowData) {
  const textDiv = el("div", "tr-text");
  const words = rowData.words || [];
  if (words.length) {
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      const span = el("span", "tr-word", w.text || "");
      if (
        state.showLowConf &&
        typeof w.confidence === "number" &&
        w.confidence < LOW_CONF_THRESHOLD
      ) {
        span.classList.add("is-lowconf");
        const pct = `Güven: ${(w.confidence * 100).toFixed(0)}%`;
        span.title = pct; // yedek
        span.addEventListener("mouseenter", () => showTooltip(pct, span));
        span.addEventListener("mouseleave", hideTooltip);
      }
      textDiv.appendChild(span);
      if (i < words.length - 1) {
        textDiv.appendChild(document.createTextNode(" "));
      }
    }
  } else {
    textDiv.textContent = rowData.text;
  }
  textDiv.title = "Düzenlemek için tıklayın";
  return textDiv;
}

/** Böl modu: kelimeleri tıklanabilir gösterir; bir kelimeye tıklayınca oradan böler. */
function buildSplitTextDiv(rowData) {
  const div = el("div", "tr-text tr-split");
  const words = rowData.words || [];
  for (let i = 0; i < words.length; i += 1) {
    const span = el("span", "tr-splitword", words[i].text || "");
    if (i >= 1) {
      span.title = "Buradan böl (bu kelime yeni satırın başı olur)";
      span.addEventListener("click", (e) => {
        e.stopPropagation();
        splitSegment(rowData.segIndex, i);
      });
    } else {
      span.classList.add("is-first"); // ilk kelimeden önce bölünemez
    }
    div.appendChild(span);
    if (i < words.length - 1) {
      div.appendChild(document.createTextNode(" "));
    }
  }
  const cancel = el("span", "tr-split-cancel", "✕ iptal");
  cancel.addEventListener("click", (e) => {
    e.stopPropagation();
    state.splittingSegIndex = null;
    renderResults();
  });
  div.appendChild(cancel);
  return div;
}

/** Bir segmenti, verilen kelime indeksinden (o kelime ikinci parçanın başı) ikiye böler. */
function splitSegment(segIndex, wordIndex) {
  const segs = state.transcript && state.transcript.segments;
  if (!segs || !segs[segIndex]) {
    return;
  }
  const seg = segs[segIndex];
  const w = seg.words || [];
  if (wordIndex <= 0 || wordIndex >= w.length) {
    state.splittingSegIndex = null;
    renderResults();
    return;
  }
  const round3 = (n) => Math.round(n * 1000) / 1000;
  const makeSeg = (words) => {
    const s = words[0].start;
    const last = words[words.length - 1];
    const e = (last.start || 0) + (last.duration || 0);
    return {
      duration: round3(Math.max(0, e - s)),
      language: seg.language,
      speaker: seg.speaker,
      start: round3(s),
      words,
      _edited: true,
    };
  };
  segs.splice(segIndex, 1, makeSeg(w.slice(0, wordIndex)), makeSeg(w.slice(wordIndex)));
  state.splittingSegIndex = null;
  state.paragraphs = buildParagraphs(state.transcript);
  state.captions = buildCaptionsFromTranscript(state.transcript);
  renderResults();
  persistTranscriptFiles().catch(() => {});
}

/** Transcript-stili satır listesini (native "Transcript" sekmesi gibi) çizer + düzenleme. */
function buildTranscriptView(paragraphs) {
  const results = clearResults();
  if (!results) {
    return;
  }
  const list = el("div", "tr-list");
  _rowEls = []; // playhead vurgusu için satır kayıtlarını tazele

  for (let idx = 0; idx < paragraphs.length; idx += 1) {
    const p = paragraphs[idx];
    const row = el("div", "tr-row");
    _rowEls.push({ el: row, start: p.start, end: p.end });
    if (p.edited) {
      row.classList.add("is-edited");
    }

    // Sol: konuşmacı adı (tıkla → menü: yeniden ata / yeni / yeniden adlandır).
    const left = el("div", "tr-left");
    const speakerSpan = el("span", "tr-speaker", p.speaker);
    speakerSpan.title = "Konuşmacı seçenekleri (yeniden ata / adlandır)";
    speakerSpan.addEventListener("click", (e) => {
      e.stopPropagation();
      openSpeakerMenu(left, speakerSpan, p);
    });
    left.appendChild(speakerSpan);
    row.appendChild(left);

    // Sağ: zaman + (eylemler) + metin.
    const right = el("div", "tr-right");

    const meta = el("div", "tr-meta");
    // Zamana tıkla → Premiere'de o ana git.
    const timeEl = el("div", "tr-time tr-time-seek", `${formatTimecode(p.start)} – ${formatTimecode(p.end)}`);
    timeEl.title = "Bu ana git (oynatma kafasını taşı)";
    timeEl.addEventListener("click", (e) => {
      e.stopPropagation();
      seekToSeconds(p.start);
    });
    meta.appendChild(timeEl);
    if (p.realigning) {
      meta.appendChild(el("span", "tr-realign pw-pulse", "⏳ zamanlar hassaslaştırılıyor…"));
    }

    const actions = el("div", "tr-actions");
    if ((p.words || []).length >= 2) {
      const splitBtn = el("button", "tr-act", "✂ Böl");
      splitBtn.title = "Bu satırı bir kelimeden ikiye böl";
      splitBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.splittingSegIndex = p.segIndex;
        renderResults();
      });
      actions.appendChild(splitBtn);
    }
    const isLast = idx === paragraphs.length - 1;
    if (!isLast) {
      const mergeBtn = el("button", "tr-act", "⤓ Birleştir");
      mergeBtn.title = "Bu satırı bir sonrakiyle birleştir";
      mergeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        mergeWithNext(p.segIndex);
      });
      actions.appendChild(mergeBtn);
    }
    const delBtn = el("button", "tr-act tr-act-del", "✕ Sil");
    delBtn.title = "Bu satırı sil";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteSegmentRow(p.segIndex);
    });
    actions.appendChild(delBtn);
    meta.appendChild(actions);

    right.appendChild(meta);

    // Böl modundaysa: kelimeler tıklanabilir (bölme noktası); değilse normal (tıkla → düzenle).
    if (state.splittingSegIndex === p.segIndex) {
      right.appendChild(buildSplitTextDiv(p));
    } else {
      const textDiv = buildTextDiv(p);
      textDiv.addEventListener("click", () => startRowEdit(right, textDiv, p));
      right.appendChild(textDiv);
    }

    row.appendChild(right);
    list.appendChild(row);

    // Ardışık segmentler arası anlamlı boşluk varsa pause göstergesi ekle (açıksa).
    if (state.showPauses) {
      const next = paragraphs[idx + 1];
      if (next && next.segIndex === p.segIndex + 1) {
        const gap = next.start - p.end;
        if (gap >= PAUSE_DISPLAY_SEC) {
          const pause = el("div", "tr-pause", `[ ⏸ ${gap.toFixed(1)} sn duraklama ]`);
          list.appendChild(pause);
        }
      }
    }
  }
  results.appendChild(list);
}

/** Bir satırı düzenleme moduna alır (metin yerine textarea koyar). */
function startRowEdit(rightContainer, textDiv, rowData) {
  if (state.busy) {
    return;
  }
  // Zaten düzenleniyorsa tekrar açma.
  if (rightContainer.querySelector(".tr-edit")) {
    return;
  }

  const editor = document.createElement("textarea");
  editor.className = "tr-edit";
  editor.value = rowData.text;
  editor.spellcheck = false;

  let done = false;
  const finish = (save) => {
    if (done) {
      return;
    }
    done = true;
    const newText = editor.value.replace(/\s+/g, " ").trim();
    if (save && newText && newText !== rowData.text) {
      saveRowEdit(rowData.segIndex, newText);
      renderResults(); // düzenlenmiş veriden yeniden çiz
    } else {
      // İptal / değişiklik yok → eski metni geri koy.
      const restored = el("div", "tr-text", rowData.text);
      restored.title = "Düzenlemek için tıklayın";
      restored.addEventListener("click", () => startRowEdit(rightContainer, restored, rowData));
      rightContainer.replaceChild(restored, editor);
    }
  };

  // Enter (Shift'siz) kaydeder; Esc iptal eder; blur kaydeder.
  editor.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
  editor.addEventListener("blur", () => finish(true));

  rightContainer.replaceChild(editor, textDiv);
  editor.focus();
  try {
    editor.select();
  } catch (e) {
    // bazı ortamlarda select desteklenmeyebilir
  }
}

/**
 * Bir segmentin metnini günceller: kelimeleri yeni metinden yeniden üretir
 * (zamanı segment süresine eşit dağıtır), _edited işaretler, dosyaları yeniden yazar.
 */
function saveRowEdit(segIndex, newText) {
  if (!state.transcript || !state.transcript.segments || !state.transcript.segments[segIndex]) {
    return;
  }
  const seg = state.transcript.segments[segIndex];
  seg.words = regenerateSegmentWords(seg, newText);
  seg._edited = true;

  // wav2vec2 kuruluysa: düzenlenen satırı arka planda YENİDEN HİZALA. regenerateSegmentWords
  // zamanı eşit dağıtır (kaba); realignSegment akustik-hassas zamanları yazar. Önce işareti
  // koy ki caller'ın render'ında "hassaslaştırılıyor…" göstergesi görünsün.
  if (state.alignmentAvailable) {
    seg._realigning = true;
  }

  // Görünüm verisini tazele.
  state.paragraphs = buildParagraphs(state.transcript);
  // Caption listesini de (yedek görünüm) güncel tut.
  state.captions = buildCaptionsFromTranscript(state.transcript);

  // Düzenlemeleri diske yaz (native'e yeniden import + SRT güncel kalsın).
  persistTranscriptFiles().catch(() => {
    /* yazma hatası sessiz; setOutput ile bildirilir */
  });

  if (seg._realigning) {
    realignSegment(segIndex); // async; bitince hassas zamanları yazıp yeniden çizer
  }
}

/**
 * Düzenlenen bir segmenti wav2vec2 ile YENİDEN HİZALAR — yalnız o segmentin ses penceresini
 * (start/duration ± kenar payı) kırpıp hizalar (yerel, hızlı). Kelime/segment zamanlarını
 * akustik-hassas değerlerle değiştirir. Hizalama yoksa/başarısızsa kaba zamanlar korunur.
 */
async function realignSegment(segIndex) {
  const segs = state.transcript && state.transcript.segments;
  if (!segs || !segs[segIndex]) {
    return;
  }
  const seg = segs[segIndex];
  const words = seg.words || [];
  if (!words.length || !state.alignmentAvailable) {
    seg._realigning = false;
    return;
  }
  const margin = 0.3;
  const segStart = typeof seg.start === "number" ? seg.start : words[0].start || 0;
  const segEnd = segStart + (typeof seg.duration === "number" ? seg.duration : 0);
  const winStart = Math.max(0, segStart - margin);
  const winEnd = segEnd + margin;

  let aligned = null;
  try {
    const res = await fetch(ALIGN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audioPath: AUDIO_OUT_PATH,
        words: words.map((w) => w.text || ""),
        start: winStart,
        end: winEnd,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || `HTTP ${res.status}`);
    }
    aligned = Array.isArray(data.aligned) ? data.aligned : null;
  } catch (err) {
    seg._realigning = false;
    setOutput(`Yeniden hizalama atlandı (kaba zamanlar korundu): ${describeError(err)}`, "warn");
    state.paragraphs = buildParagraphs(state.transcript);
    renderResults();
    return;
  }

  if (aligned && aligned.length === words.length) {
    fillNullTimings(aligned);
    const r3 = (n) => Math.round(n * 1000) / 1000;
    for (let i = 0; i < words.length; i += 1) {
      const a = aligned[i];
      if (a && typeof a.start === "number" && typeof a.end === "number") {
        words[i].start = r3(a.start);
        words[i].duration = r3(Math.max(0, a.end - a.start));
      }
    }
    const last = words[words.length - 1];
    seg.start = r3(words[0].start);
    seg.duration = r3(Math.max(0, last.start + last.duration - words[0].start));
    setOutput("Zamanlar hassaslaştırıldı (wav2vec2).", "info");
  } else {
    setOutput("Yeniden hizalama: sonuç uyuşmadı (kaba zamanlar korundu).", "warn");
  }

  seg._realigning = false;
  state.paragraphs = buildParagraphs(state.transcript);
  state.captions = buildCaptionsFromTranscript(state.transcript);
  renderResults();
  persistTranscriptFiles().catch(() => {});
}

/** aligned[] içindeki null start/end'leri komşu kelimelerden interpolasyonla doldurur (yerinde). */
function fillNullTimings(aligned) {
  const n = aligned.length;
  for (let i = 0; i < n; i += 1) {
    const a = aligned[i];
    if (!a || a.start == null || a.end == null) {
      let prevEnd = null;
      for (let j = i - 1; j >= 0; j -= 1) {
        if (aligned[j] && aligned[j].end != null) {
          prevEnd = aligned[j].end;
          break;
        }
      }
      let nextStart = null;
      for (let j = i + 1; j < n; j += 1) {
        if (aligned[j] && aligned[j].start != null) {
          nextStart = aligned[j].start;
          break;
        }
      }
      const s = prevEnd != null ? prevEnd : nextStart != null ? nextStart : 0;
      const e = nextStart != null ? nextStart : s;
      aligned[i] = { start: s, end: Math.max(e, s) };
    }
  }
}

/** Yeni metni kelimelere böler, zamanı segment aralığına eşit dağıtır (Adobe-spec uyumlu). */
function regenerateSegmentWords(seg, newText) {
  const tokens = String(newText).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    return [];
  }
  const start = typeof seg.start === "number" ? seg.start : 0;
  const dur = typeof seg.duration === "number" && seg.duration > 0 ? seg.duration : tokens.length * 0.3;
  const per = dur / tokens.length;
  const round3 = (n) => Math.round(n * 1000) / 1000;
  return tokens.map((t, i) => ({
    confidence: 1.0,
    duration: round3(per),
    eos: i === tokens.length - 1 && /[.!?…]$/.test(t),
    start: round3(start + i * per),
    tags: [],
    text: t,
    type: "word",
  }));
}

/** Saniyeyi SRT zaman koduna çevirir: HH:MM:SS,mmm */
function formatSrtTime(totalSeconds) {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? totalSeconds : 0;
  const ms = Math.round(safe * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = ms % 1000;
  const p2 = (n) => String(n).padStart(2, "0");
  const p3 = (n) => String(n).padStart(3, "0");
  return `${p2(h)}:${p2(m)}:${p2(s)},${p3(milli)}`;
}

/** Bir segmentin metnini (kelimelerden) üretir. */
function segmentText(seg) {
  return (seg.words || []).map((w) => w.text || "").join(" ").trim();
}

/** Transcript'ten SRT metni üretir (her segment = bir cue). */
function generateSrt(transcript) {
  const segs = (transcript && transcript.segments) || [];
  const lines = [];
  let idx = 1;
  for (const seg of segs) {
    const text = segmentText(seg);
    if (!text) {
      continue;
    }
    const start = typeof seg.start === "number" ? seg.start : 0;
    const end = start + (typeof seg.duration === "number" ? seg.duration : 0);
    lines.push(String(idx));
    lines.push(`${formatSrtTime(start)} --> ${formatSrtTime(end)}`);
    lines.push(text);
    lines.push("");
    idx += 1;
  }
  return lines.join("\n");
}

/** Saniyeyi WebVTT zaman koduna çevirir: HH:MM:SS.mmm (nokta ile). */
function formatVttTime(totalSeconds) {
  return formatSrtTime(totalSeconds).replace(",", ".");
}

/** Transcript'ten WebVTT metni üretir. */
function generateVtt(transcript) {
  const segs = (transcript && transcript.segments) || [];
  const out = ["WEBVTT", ""];
  for (const seg of segs) {
    const text = segmentText(seg);
    if (!text) {
      continue;
    }
    const start = typeof seg.start === "number" ? seg.start : 0;
    const end = start + (typeof seg.duration === "number" ? seg.duration : 0);
    out.push(`${formatVttTime(start)} --> ${formatVttTime(end)}`);
    out.push(text);
    out.push("");
  }
  return out.join("\n");
}

/** Bir CSV alanını kaçırır (virgül/tırnak/yeni satır varsa tırnağa al). */
function csvEscape(s) {
  const v = String(s == null ? "" : s);
  if (/[",\n]/.test(v)) {
    return `"${v.replace(/"/g, '""')}"`;
  }
  return v;
}

/** Transcript'ten CSV üretir: index,start,end,speaker,text */
function generateCsv(transcript) {
  const segs = (transcript && transcript.segments) || [];
  const id2name = {};
  for (const sp of (transcript && transcript.speakers) || []) {
    if (sp && sp.id) {
      id2name[sp.id] = sp.name || "";
    }
  }
  const rows = ["index,start,end,speaker,text"];
  let idx = 1;
  for (const seg of segs) {
    const text = segmentText(seg);
    if (!text) {
      continue;
    }
    const start = typeof seg.start === "number" ? seg.start : 0;
    const end = start + (typeof seg.duration === "number" ? seg.duration : 0);
    const speaker = id2name[seg.speaker] || "";
    // CSV'de zaman kodu NOKTALI (virgül CSV'yi bozar): HH:MM:SS.mmm
    rows.push(
      [idx, formatVttTime(start), formatVttTime(end), csvEscape(speaker), csvEscape(text)].join(",")
    );
    idx += 1;
  }
  return rows.join("\n");
}

/** Transcript'ten düz metin üretir (konuşmacı: metin). */
function generateTxt(transcript) {
  const segs = (transcript && transcript.segments) || [];
  const id2name = {};
  for (const sp of (transcript && transcript.speakers) || []) {
    if (sp && sp.id) {
      id2name[sp.id] = sp.name || "";
    }
  }
  const multiSpeaker = ((transcript && transcript.speakers) || []).length > 1;
  const lines = [];
  for (const seg of segs) {
    const text = segmentText(seg);
    if (!text) {
      continue;
    }
    if (multiSpeaker) {
      lines.push(`${id2name[seg.speaker] || "Konuşmacı"}: ${text}`);
    } else {
      lines.push(text);
    }
  }
  return lines.join("\n");
}

/** Transcript'ten caption listesi (yedek görünüm) üretir. */
function buildCaptionsFromTranscript(transcript) {
  const segs = (transcript && transcript.segments) || [];
  const caps = [];
  let idx = 1;
  for (const seg of segs) {
    const text = segmentText(seg);
    if (!text) {
      continue;
    }
    const start = typeof seg.start === "number" ? seg.start : 0;
    const end = start + (typeof seg.duration === "number" ? seg.duration : 0);
    caps.push({ index: idx, start: formatSrtTime(start), end: formatSrtTime(end), text });
    idx += 1;
  }
  return caps;
}

/* ------------------------------------------------------------------ *
 * Caption segmentasyon (Create captions from transcript) — kelimeden cue
 * ------------------------------------------------------------------ */

/** Aktif sekansın kare hızını (fps) döndürür; alınamazsa 25 varsayar. */
let _fpsDiag = ""; // son fps tespitinin neden başarısız olduğunu tutar (teşhis)
function _ticksPerSecond() {
  try {
    const t = ppro.TickTime && ppro.TickTime.TIME_ONE_SECOND;
    if (t && typeof t.ticksNumber === "number" && t.ticksNumber > 0) {
      return t.ticksNumber;
    }
  } catch (e) {
    /* yut */
  }
  return 254016000000; // Premiere standart tick/saniye sabiti
}

async function getSequenceFps() {
  try {
    const seq = await getActiveSequence();
    if (!seq) {
      _fpsDiag = "aktif sekans yok";
      return 25;
    }

    // 1) SequenceSettings.getVideoFrameRate() (yeni build'lerde mevcut).
    try {
      const settings = await seq.getSettings();
      if (settings && typeof settings.getVideoFrameRate === "function") {
        const fr = settings.getVideoFrameRate();
        if (fr && typeof fr.value === "number" && fr.value > 0) {
          _fpsDiag = "";
          return fr.value;
        }
        if (fr && typeof fr.ticksPerFrame === "number" && fr.ticksPerFrame > 0) {
          _fpsDiag = "";
          return _ticksPerSecond() / fr.ticksPerFrame;
        }
      }
    } catch (e) {
      /* 2. yola düş */
    }

    // 2) Sequence.getTimebase() → tick/kare → fps = tick/saniye ÷ tick/kare.
    //    (getVideoFrameRate bu build'de yoksa güvenilir yedek.)
    try {
      if (typeof seq.getTimebase === "function") {
        const tb = await seq.getTimebase();
        const ticksPerFrame = parseFloat(tb);
        if (Number.isFinite(ticksPerFrame) && ticksPerFrame > 0) {
          _fpsDiag = "";
          return _ticksPerSecond() / ticksPerFrame;
        }
        _fpsDiag = "getTimebase geçersiz: " + String(tb);
        return 25;
      }
      _fpsDiag = "getVideoFrameRate ve getTimebase yok";
      return 25;
    } catch (e) {
      _fpsDiag = "getTimebase hata: " + describeError(e);
      return 25;
    }
  } catch (e) {
    _fpsDiag = "hata: " + describeError(e);
    return 25;
  }
}

/** Transkriptin tüm kelimelerini sıralı tek akışa düzleştirir. */
function flattenTranscriptWords(transcript) {
  const nameById = {};
  for (const sp of (transcript && transcript.speakers) || []) {
    if (sp && sp.id) {
      nameById[sp.id] = sp.name || "Konuşmacı";
    }
  }
  const out = [];
  for (const seg of (transcript && transcript.segments) || []) {
    const speaker = nameById[seg.speaker] || "Konuşmacı";
    for (const w of seg.words || []) {
      const start = typeof w.start === "number" ? w.start : 0;
      out.push({
        text: w.text || "",
        start,
        end: start + (typeof w.duration === "number" ? w.duration : 0),
        eos: !!w.eos,
        speaker,
      });
    }
  }
  return out;
}

/** Cue zamanlamasını (min süre + boşluk) düzeltir ve metin/index alanlarını yazar. */
function finalizeCueTiming(cues, s, fps, includeSpeaker) {
  const gapSec = (s.gapFrames || 0) / (fps || 25);
  const r3 = (n) => Math.round(n * 1000) / 1000;
  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i];
    const next = cues[i + 1];
    let end = Math.max(c.end, c.start + s.minDur);
    if (next) {
      const maxEnd = next.start - gapSec;
      if (end > maxEnd) {
        end = Math.max(c.start, maxEnd);
      }
    }
    // Pozitif süre garanti: sıfır süreli cue Premiere'de çakışma/birleşmeye yol açar.
    if (end <= c.start) {
      end = next ? Math.min(c.start + 0.08, next.start) : c.start + 0.08;
      if (end <= c.start) {
        end = c.start + 0.04;
      }
    }
    c.start = r3(c.start);
    c.end = r3(end);
    let body = c.lines.join("\n");
    if (includeSpeaker && c.speaker) {
      body = `${c.speaker}: ${body}`;
    }
    c.text = body;
    c.index = i + 1;
    delete c.lines;
  }
  return cues;
}

/**
 * Kelime akışını caption cue'larına böler (Adobe "Create captions" semantiği).
 * Konuşmacı değişiminde de yeni cue başlar (bir caption tek konuşmacıdan olur).
 * @param words [{text,start,end,eos,speaker}]
 * @param s { maxLen, lines(1|2), minDur, gapFrames, includeSpeaker }
 * @param fps kare hızı (gap kare→sn)
 */
function segmentCaptions(words, s, fps) {
  const maxLines = s.lines >= 2 ? 2 : 1;
  const maxLen = s.maxLen;
  const lineText = (arr) => arr.map((w) => w.text).join(" ");

  const cues = [];
  let cur = null;
  const closeCur = () => {
    if (!cur) {
      return;
    }
    const flat = cur.lines.reduce((a, l) => a.concat(l), []);
    cues.push({
      start: flat[0].start,
      end: flat[flat.length - 1].end,
      lines: cur.lines.map(lineText),
      speaker: cur.speaker,
    });
    cur = null;
  };
  for (const w of words) {
    if (!cur) {
      cur = { lines: [[w]], speaker: w.speaker };
    } else if (w.speaker !== cur.speaker) {
      // Konuşmacı değişti → yeni caption.
      closeCur();
      cur = { lines: [[w]], speaker: w.speaker };
    } else {
      const last = cur.lines[cur.lines.length - 1];
      if (lineText(last.concat([w])).length <= maxLen) {
        last.push(w);
      } else if (cur.lines.length < maxLines) {
        cur.lines.push([w]);
      } else {
        closeCur();
        cur = { lines: [[w]], speaker: w.speaker };
      }
    }
    if (w.eos) {
      closeCur();
    }
  }
  closeCur();
  return finalizeCueTiming(cues, s, fps, s.includeSpeaker);
}

/**
 * "Transkript satırlarını koru" modu: her transkript segmenti = bir caption.
 * Yeniden bölme yok; yalnızca min süre + boşluk uygulanır (+ opsiyonel konuşmacı öneki).
 */
function captionsFromSegments(transcript, s, fps) {
  const nameById = {};
  for (const sp of (transcript && transcript.speakers) || []) {
    if (sp && sp.id) {
      nameById[sp.id] = sp.name || "Konuşmacı";
    }
  }
  const cues = [];
  for (const seg of (transcript && transcript.segments) || []) {
    const text = (seg.words || []).map((w) => w.text || "").join(" ").trim();
    if (!text) {
      continue;
    }
    const start = typeof seg.start === "number" ? seg.start : 0;
    const end = start + (typeof seg.duration === "number" ? seg.duration : 0);
    cues.push({ start, end, lines: [text], speaker: nameById[seg.speaker] || "Konuşmacı" });
  }
  return finalizeCueTiming(cues, s, fps, s.includeSpeaker);
}

/**
 * KELİME KELİME (word-by-word): her kelimeyi (ya da N kelimelik grubu) ayrı cue yapar.
 * @param words [{text,start,end}]
 * @param o { wordsPerCue, fill, pauseThreshold, minDisplay }
 * @returns [{ index, start, end, text }]  (boşluklarda cue yok → boş ekran)
 */
function wordByWordCues(words, o) {
  const per = Math.max(1, Math.min(3, o.wordsPerCue || 1));
  const r3 = (n) => Math.round(n * 1000) / 1000;

  const cues = [];
  for (let i = 0; i < words.length; i += per) {
    const group = words.slice(i, i + per);
    const text = group.map((w) => w.text || "").join(" ").trim();
    if (!text) {
      continue;
    }
    cues.push({ start: group[0].start, end: group[group.length - 1].end, text });
  }

  // Sıfır/çok kısa süreli cue olmamalı: Premiere caption'ları ÇAKIŞAMAZ; sıfır süreli bir
  // cue'ya Premiere varsayılan bir süre atayıp sonrakilerin üstüne bindirir (kelimeler birleşik
  // görünür). Bu yüzden her cue'ya pozitif bir taban süre veriyoruz, ama asla sonraki cue'nun
  // başını geçmeden (çakışma yok).
  const HARD_MIN = 0.08; // 80ms — gözle görünür + sıfır-süreyi engeller
  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i];
    const next = cues[i + 1];
    let end = c.end;

    // Doldur modu: sonraki kelimeye kadar uzat — AMA gerçek duraklamada (eşik üstü) boş bırak.
    if (o.fill && next && next.start - end < o.pauseThreshold) {
      end = next.start;
    }

    // Pozitif süre tabanı: HARD_MIN + kullanıcının min. görünüm süresi.
    const floor = Math.max(HARD_MIN, o.minDisplay || 0);
    if (end < c.start + floor) {
      end = c.start + floor;
    }

    // Çakışma yok: bir sonraki cue'nun başını geçme.
    if (next && end > next.start) {
      end = next.start;
    }

    // Hâlâ sıfır/negatifse (iki kelime ~aynı anda) minik pozitif süre ver.
    if (end <= c.start) {
      end = c.start + 0.04;
    }

    c.start = r3(c.start);
    c.end = r3(end);
    c.index = i + 1;
  }
  return cues;
}

/** sp-slider ↔ sp-textfield senkronu (sürükle VE yaz; sınır içinde kırpar). */
/**
 * Sayı kutusundaki kısa değeri GÖRSEL olarak ortalar.
 * UXP input'larda `text-align` override çalışmadığı için, değer genişliğini karakter
 * sayısından tahmin edip simetrik sol/sağ padding uyguluyoruz (padding UXP'de çalışır).
 */
function centerNumBox(input) {
  if (!input) {
    return;
  }
  const s = String(input.value == null ? "" : input.value);
  let textW = 0;
  for (const ch of s) {
    textW += ch === "." ? 3.5 : ch === "-" ? 4 : 7; // rakam ~7px, nokta ~3.5px
  }
  const innerW = 60; // kutu 62px - 2px kenarlık
  const pad = Math.max(4, Math.round((innerW - textW) / 2));
  input.style.paddingLeft = `${pad}px`;
  input.style.paddingRight = `${pad}px`;
}

function wireSliderPair(sliderId, fieldId, isFloat) {
  const slider = document.getElementById(sliderId);
  const field = document.getElementById(fieldId);
  if (!slider || !field) {
    return;
  }
  const lo = parseFloat(slider.min);
  const hi = parseFloat(slider.max);
  const clamp = (v) => Math.min(hi, Math.max(lo, v));
  const fmt = (v) => (isFloat ? Number(v).toFixed(1) : String(Math.round(Number(v))));
  const setField = (v) => {
    field.value = v;
    centerNumBox(field);
  };

  // Slider sürüklenince textfield'i güncelle.
  slider.addEventListener("input", () => {
    setField(fmt(slider.value));
  });
  slider.addEventListener("change", () => {
    setField(fmt(slider.value));
  });
  // Textfield yazılınca slider'ı güncelle (anlık) + ortalamayı tazele.
  field.addEventListener("input", () => {
    centerNumBox(field);
    const v = parseFloat(field.value);
    if (Number.isFinite(v)) {
      slider.value = clamp(v);
    }
  });
  // Odak çıkınca/Enter'da değeri sınıra kırp ve normalize et.
  field.addEventListener("change", () => {
    let v = parseFloat(field.value);
    if (!Number.isFinite(v)) {
      v = parseFloat(slider.value);
    }
    v = clamp(v);
    setField(fmt(v));
    slider.value = v;
  });
  centerNumBox(field); // başlangıç değerini ortala
}

/** sp-radio-group'tan seçili değeri okur (UXP sürümleri arası dayanıklı). */
function readRadioGroup(id, fallback) {
  const group = document.getElementById(id);
  if (!group) {
    return fallback;
  }
  // 1) Grubun .selected özelliği (SWC) — string değer.
  if (group.selected != null && String(group.selected) !== "") {
    return String(group.selected);
  }
  // 2) Yedek: checked olan sp-radio çocuğunu bul.
  const radios = group.querySelectorAll("sp-radio");
  for (const r of radios) {
    if (r.checked || r.hasAttribute("checked")) {
      return String(r.value || r.getAttribute("value") || fallback);
    }
  }
  return fallback;
}

/** Captions ayar çubuğundaki değerleri okur (sınır içinde kırpar). */
function readCaptionSettings() {
  const numVal = (id, def, lo, hi) => {
    const elx = document.getElementById(id);
    let v = elx ? parseFloat(elx.value) : def;
    if (!Number.isFinite(v)) {
      v = def;
    }
    return Math.min(hi, Math.max(lo, v));
  };
  const modeSel = readRadioGroup("capModeGroup", "standard"); // standard | keep | wordbyword
  const linesSel = readRadioGroup("capLinesGroup", "2");
  const spk = document.getElementById("capSpeaker");
  const perEl = document.getElementById("wbwPerCue");
  const fillEl = document.getElementById("wbwFill");
  return {
    mode: modeSel === "wordbyword" ? "wordbyword" : "standard",
    maxLen: Math.round(numVal("capMaxLen", 42, 7, 72)),
    minDur: numVal("capMinDur", 3, 1.2, 6),
    gapFrames: Math.round(numVal("capGap", 0, 0, 10)),
    lines: linesSel === "1" ? 1 : 2,
    keepTranscript: modeSel === "keep",
    includeSpeaker: !!(spk && spk.checked),
    // word-by-word
    wordsPerCue: perEl ? parseInt(perEl.value, 10) || 1 : 1,
    fill: !fillEl || String(fillEl.value) !== "exact", // varsayılan: Doldur
    pauseThreshold: numVal("wbwPause", 0.3, 0.1, 1.0),
    minDisplay: numVal("wbwMinDisplay", 0, 0, 0.5),
  };
}

/** Düzenlenmiş transkriptten, ayarlara göre caption cue'ları oluşturur. */
async function createCaptionsFromTranscript() {
  if (!state.transcript || !(state.transcript.segments || []).length) {
    setOutput("Önce Transcript sekmesinde transkripsiyon yapın.", "warn");
    return;
  }
  const s = readCaptionSettings();
  const fps = await getSequenceFps();
  state.captionFps = fps;

  let modeDesc;
  if (s.mode === "wordbyword") {
    state.captionCues = wordByWordCues(flattenTranscriptWords(state.transcript), s);
    modeDesc = `kelime kelime, ${s.wordsPerCue} kelime/cue, ${s.fill ? "doldur" : "tam"}` +
      (s.fill ? `, duraklama ${s.pauseThreshold}sn` : "") +
      (s.minDisplay > 0 ? `, min görünüm ${s.minDisplay}sn` : "");
  } else if (s.keepTranscript) {
    state.captionCues = captionsFromSegments(state.transcript, s, fps);
    modeDesc = `transkript satırları korundu, min ${s.minDur}sn, boşluk ${s.gapFrames} kare`;
  } else {
    state.captionCues = segmentCaptions(flattenTranscriptWords(state.transcript), s, fps);
    modeDesc = `maks ${s.maxLen} krk, ${s.lines} satır, min ${s.minDur}sn, boşluk ${s.gapFrames} kare`;
  }

  state.activeTab = "captions";
  renderResults();
  const spk = s.includeSpeaker && s.mode !== "wordbyword" ? ", konuşmacı adı eklendi" : "";
  const fpsNote = _fpsDiag ? ` [fps teşhis: ${_fpsDiag}]` : "";

  // Word-by-word, hassas zamanlama olmadan yapıldıysa kaymaya karşı nazik uyarı.
  const needsPrecise = s.mode === "wordbyword" && state.transcriptTiming === "standard";
  if (needsPrecise) {
    setOutput(
      `✓ ${state.captionCues.length} caption oluşturuldu (${modeDesc}, ${fps} fps${spk}).\n` +
        "⚠ Bu transkript 'Standart' zamanlamayla yapıldı. Kelime kelime altyazıda sesle daha iyi " +
        "senkron için Transcript sekmesinde 'En hassas — wav2vec2' (veya 'Hassas — DTW') seçip " +
        "yeniden transkribe edin.",
      "warn"
    );
    return;
  }
  setOutput(
    `✓ ${state.captionCues.length} caption oluşturuldu (${modeDesc}, ${fps} fps${spk}).${fpsNote}`,
    "success"
  );
}

/** Caption cue'larından SRT metni üretir (çift satır için metindeki \n korunur). */
function generateSrtFromCues(cues) {
  const lines = [];
  let i = 1;
  for (const c of cues || []) {
    const text = (c.text || "").trim();
    if (!text) {
      continue;
    }
    lines.push(String(i));
    lines.push(`${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}`);
    lines.push(text);
    lines.push("");
    i += 1;
  }
  return lines.join("\n");
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

/** Dosya adı için zaman damgası: YYYY-MM-DD_HHMM */
function timestampForName() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

/** Caption cue'larını TAZE, benzersiz adlı bir SRT'ye yazar ve projeye import eder. */
async function exportCaptionsToProject() {
  if (!state.captionCues || !state.captionCues.length) {
    setOutput("Önce caption oluşturun.", "warn");
    return;
  }
  const project = await requireActiveProject();
  if (!project) {
    setOutput("Açık bir proje yok.", "warn");
    return;
  }
  // Dosya adı için sekans adı.
  let seqName = "transcript";
  try {
    const seq = await getActiveSequence();
    if (seq && seq.name) {
      seqName = seq.name;
    }
  } catch (e) {
    /* yut */
  }
  const safe = (seqName.replace(/[^\w.-]+/g, "_").slice(0, 40)) || "transcript";
  const name = `PremiereWhisper_${safe}_${timestampForName()}.srt`;
  const path = `${TEMP_DIR}/${name}`;
  const srt = generateSrtFromCues(state.captionCues);

  try {
    await ensureFolder(TEMP_DIR);
    await writeTextFile(path, srt);
  } catch (e) {
    setOutput("SRT yazılamadı: " + describeError(e), "error");
    return;
  }
  try {
    const ok = await importSrtIntoProject(project, path);
    if (ok) {
      setOutput(
        [
          `✓ "${name}" projeye eklendi.`,
          "Project panelinde bu öğeyi timeline'da bir caption (Subtitle) izine sürükleyin.",
          `Yol: ${path}`,
        ].join("\n"),
        "success"
      );
    } else {
      setOutput(`SRT yazıldı (${path}) ama projeye import edilemedi (importFiles false).`, "warn");
    }
  } catch (e) {
    setOutput("Projeye import hatası: " + describeError(e), "error");
  }
}

/** İç alanları (_edited) atarak Adobe-spec uyumlu TEMİZ transkript nesnesi döndürür. */
function toAdobeJson(transcript) {
  return {
    language: transcript.language,
    segments: (transcript.segments || []).map((s) => ({
      duration: s.duration,
      language: s.language,
      speaker: s.speaker,
      start: s.start,
      words: s.words || [],
    })),
    speakers: transcript.speakers || [],
  };
}

/** Bir metin dosyasını UXP ile yazar (yoksa oluşturur, varsa üzerine yazar). */
async function writeTextFile(nativePath, text) {
  let file;
  try {
    file = await lfs.getEntryWithUrl(fileUrl(nativePath));
  } catch (e) {
    file = await lfs.createEntryWithUrl(fileUrl(nativePath), { type: fsTypes.file });
  }
  await file.write(text);
}

/** Düzenlenmiş transkripti diske yazar: transcript_adobe.json (temiz) + transcript.srt. */
async function persistTranscriptFiles() {
  if (!state.transcript) {
    return;
  }
  try {
    await writeTextFile(ADOBE_JSON_PATH, JSON.stringify(toAdobeJson(state.transcript), null, 2));
    await writeTextFile(TRANSCRIPT_SRT_PATH, generateSrt(state.transcript));
    setOutput("✓ Düzenleme kaydedildi (transcript_adobe.json + transcript.srt güncellendi).", "success");
  } catch (e) {
    setOutput("Düzenleme kaydedilemedi (dosya yazma hatası):\n" + describeError(e), "error");
  }
}

/** Transkripti verilen formatta dışa aktarır (kaydet diyaloğu varsa onu, yoksa temp). */
async function exportTranscript(format) {
  if (!state.transcript || !(state.transcript.segments || []).length) {
    setOutput("Önce bir transkripsiyon yapın.", "warn");
    return;
  }
  const gens = {
    srt: { ext: "srt", make: () => generateSrt(state.transcript) },
    vtt: { ext: "vtt", make: () => generateVtt(state.transcript) },
    csv: { ext: "csv", make: () => generateCsv(state.transcript) },
    txt: { ext: "txt", make: () => generateTxt(state.transcript) },
    json: { ext: "json", make: () => JSON.stringify(toAdobeJson(state.transcript), null, 2) },
  };
  const g = gens[format];
  if (!g) {
    return;
  }
  const content = g.make();
  const name = `transcript.${g.ext}`;

  // 1) Native "kaydet" diyaloğu varsa onu kullan (konum seçtirir).
  if (typeof lfs.getFileForSaving === "function") {
    try {
      const file = await lfs.getFileForSaving(name);
      if (!file) {
        setOutput("Dışa aktarma iptal edildi.", "info");
        return;
      }
      await file.write(content);
      setOutput(`✓ Dışa aktarıldı: ${file.nativePath || name}`, "success");
      return;
    } catch (e) {
      setOutput("Dışa aktarma hatası: " + describeError(e), "error");
      return;
    }
  }

  // 2) getFileForSaving yoksa temp klasörüne yaz ve yolu bildir.
  const path = `${TEMP_DIR}/${name}`;
  try {
    await writeTextFile(path, content);
    setOutput(`✓ Dışa aktarıldı: ${path}`, "success");
  } catch (e) {
    setOutput("Dışa aktarma başarısız: " + describeError(e), "error");
  }
}

/** Menüye bir aç/kapa (toggle) öğesi ekler; tıklayınca durumu çevirip yeniden çizer. */
function addMenuToggle(menu, label, stateKey) {
  const item = el("div", "pw-menu-item", `${state[stateKey] ? "☑" : "☐"}  ${label}`);
  item.addEventListener("click", (e) => {
    e.stopPropagation();
    state[stateKey] = !state[stateKey];
    closeMenu();
    renderResults();
  });
  menu.appendChild(item);
}

/** Üst sağdaki ⋯ menüsü: Dışa aktar + Görünüm + Arama seçenekleri. */
function openOverflowMenu(anchorEl) {
  if (state.busy) {
    return;
  }
  closeMenu();
  const hasData = !!(state.transcript && (state.transcript.segments || []).length);
  const menu = el("div", "pw-menu");

  menu.appendChild(el("div", "pw-menu-label", "DIŞA AKTAR"));
  const exports = [
    ["SRT (.srt)", "srt"],
    ["WebVTT (.vtt)", "vtt"],
    ["CSV (.csv)", "csv"],
    ["Düz metin (.txt)", "txt"],
    ["Adobe JSON (.json)", "json"],
  ];
  for (const [label, fmt] of exports) {
    const item = el("div", `pw-menu-item${hasData ? "" : " is-disabled"}`, label);
    if (hasData) {
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        closeMenu();
        exportTranscript(fmt);
      });
    }
    menu.appendChild(item);
  }

  menu.appendChild(el("div", "pw-menu-sep"));
  menu.appendChild(el("div", "pw-menu-label", "GÖRÜNÜM"));
  addMenuToggle(menu, "Duraklamaları göster", "showPauses");
  addMenuToggle(menu, "Düşük güveni vurgula", "showLowConf");
  // Oynatmayı takip et: özel (zamanlayıcıyı başlat/durdur).
  const followItem = el("div", "pw-menu-item", `${state.followPlayhead ? "☑" : "☐"}  Oynatmayı takip et`);
  followItem.addEventListener("click", (e) => {
    e.stopPropagation();
    state.followPlayhead = !state.followPlayhead;
    closeMenu();
    if (state.followPlayhead) {
      startFollow();
    } else {
      stopFollow();
    }
  });
  menu.appendChild(followItem);

  menu.appendChild(el("div", "pw-menu-sep"));
  menu.appendChild(el("div", "pw-menu-label", "ARAMA"));
  addMenuToggle(menu, "Tam kelime", "searchWholeWord");
  addMenuToggle(menu, "Büyük/küçük harf duyarlı", "searchMatchCase");

  document.body.appendChild(menu);
  try {
    const r = anchorEl.getBoundingClientRect();
    menu.style.top = `${r.bottom + 2}px`;
    menu.style.left = `${Math.max(2, r.right - 210)}px`; // sağa hizalı
  } catch (e) {
    /* konum hesaplanamazsa görünür kalır */
  }
  _menuEl = menu;
  setTimeout(() => document.addEventListener("click", closeMenu), 0);
}

/* --- Konuşmacı menüsü (native "•••" gibi: yeniden ata / yeni / yeniden adlandır) --- */
let _menuEl = null;

function closeMenu() {
  if (_menuEl) {
    _menuEl.remove();
    _menuEl = null;
  }
  document.removeEventListener("click", closeMenu);
}

function openSpeakerMenu(leftContainer, speakerSpan, rowData) {
  if (state.busy) {
    return;
  }
  closeMenu();

  const menu = el("div", "pw-menu");
  const speakers = (state.transcript && state.transcript.speakers) || [];

  // 1) Mevcut diğer konuşmacılara taşı.
  for (const sp of speakers) {
    if (sp.id === rowData.speakerId) {
      continue;
    }
    const item = el("div", "pw-menu-item", `↦ ${sp.name}'e taşı`);
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      closeMenu();
      reassignRowSpeaker(rowData.segIndex, sp.id);
    });
    menu.appendChild(item);
  }

  // 2) Yeni konuşmacıya taşı.
  const newItem = el("div", "pw-menu-item", "＋ Yeni konuşmacıya taşı");
  newItem.addEventListener("click", (e) => {
    e.stopPropagation();
    closeMenu();
    reassignRowToNewSpeaker(rowData.segIndex);
  });
  menu.appendChild(newItem);

  menu.appendChild(el("div", "pw-menu-sep"));

  // 3) Bu konuşmacıyı (global) yeniden adlandır.
  const renameItem = el("div", "pw-menu-item", "✎ Yeniden adlandır…");
  renameItem.addEventListener("click", (e) => {
    e.stopPropagation();
    closeMenu();
    startSpeakerEdit(leftContainer, speakerSpan, rowData);
  });
  menu.appendChild(renameItem);

  document.body.appendChild(menu);
  try {
    const r = speakerSpan.getBoundingClientRect();
    menu.style.top = `${r.bottom + 2}px`;
    menu.style.left = `${Math.max(2, r.left)}px`;
  } catch (e) {
    /* konum hesaplanamazsa görünür kalır */
  }
  _menuEl = menu;
  // Dışarı tıklayınca kapat (açan tıklamayı yakalamamak için sonraki döngüye ertele).
  setTimeout(() => document.addEventListener("click", closeMenu), 0);
}

/** Bir satırı (segment) mevcut başka bir konuşmacıya taşır. */
function reassignRowSpeaker(segIndex, targetSpeakerId) {
  if (!state.transcript || !state.transcript.segments || !state.transcript.segments[segIndex]) {
    return;
  }
  const seg = state.transcript.segments[segIndex];
  seg.speaker = targetSpeakerId;
  seg._edited = true;
  state.paragraphs = buildParagraphs(state.transcript);
  state.captions = buildCaptionsFromTranscript(state.transcript);
  renderResults();
  persistTranscriptFiles().catch(() => {});
}

/** Bir satırı yeni bir konuşmacıya taşır (yeni konuşmacı oluşturur). */
function reassignRowToNewSpeaker(segIndex) {
  if (!state.transcript) {
    return;
  }
  if (!Array.isArray(state.transcript.speakers)) {
    state.transcript.speakers = [];
  }
  const num = state.transcript.speakers.length + 1;
  const newId = uuidv4();
  state.transcript.speakers.push({ id: newId, name: `Konuşmacı ${num}` });
  reassignRowSpeaker(segIndex, newId);
}

/** Konuşmacı adını satır içi düzenleme moduna alır. */
function startSpeakerEdit(leftContainer, speakerSpan, rowData) {
  if (state.busy) {
    return;
  }
  if (leftContainer.querySelector(".tr-speaker-edit")) {
    return;
  }
  const input = document.createElement("input");
  input.type = "text";
  input.className = "tr-speaker-edit";
  input.value = rowData.speaker;

  let done = false;
  const finish = (save) => {
    if (done) {
      return;
    }
    done = true;
    const name = input.value.trim();
    if (save && name && name !== rowData.speaker) {
      renameSpeaker(rowData.speakerId, name);
      renderResults();
    } else {
      const restored = el("span", "tr-speaker", rowData.speaker);
      restored.title = "Konuşmacıyı yeniden adlandırmak için tıklayın";
      restored.addEventListener("click", () => startSpeakerEdit(leftContainer, restored, rowData));
      leftContainer.replaceChild(restored, input);
    }
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));

  leftContainer.replaceChild(input, speakerSpan);
  input.focus();
  try {
    input.select();
  } catch (e) {
    /* yut */
  }
}

/** Verilen id'li konuşmacının adını değiştirir (tüm satırlara yansır). */
function renameSpeaker(speakerId, newName) {
  if (!state.transcript) {
    return;
  }
  let found = false;
  for (const sp of state.transcript.speakers || []) {
    if (sp && sp.id === speakerId) {
      sp.name = newName;
      found = true;
    }
  }
  if (!found) {
    return;
  }
  state.paragraphs = buildParagraphs(state.transcript);
  state.captions = buildCaptionsFromTranscript(state.transcript);
  persistTranscriptFiles().catch(() => {});
}

/** Bir segmenti (satırı) siler. */
function deleteSegmentRow(segIndex) {
  if (state.busy || !state.transcript || !Array.isArray(state.transcript.segments)) {
    return;
  }
  if (segIndex < 0 || segIndex >= state.transcript.segments.length) {
    return;
  }
  state.transcript.segments.splice(segIndex, 1);
  state.paragraphs = buildParagraphs(state.transcript);
  state.captions = buildCaptionsFromTranscript(state.transcript);
  renderResults();
  persistTranscriptFiles().catch(() => {});
}

/** Bir segmenti bir sonrakiyle birleştirir. */
function mergeWithNext(segIndex) {
  if (state.busy || !state.transcript || !Array.isArray(state.transcript.segments)) {
    return;
  }
  const segs = state.transcript.segments;
  if (segIndex < 0 || segIndex >= segs.length - 1) {
    return;
  }
  const a = segs[segIndex];
  const b = segs[segIndex + 1];
  const aStart = typeof a.start === "number" ? a.start : 0;
  const bEnd =
    (typeof b.start === "number" ? b.start : 0) + (typeof b.duration === "number" ? b.duration : 0);
  a.words = (a.words || []).concat(b.words || []);
  a.duration = Math.round((bEnd - aStart) * 1000) / 1000;
  a._edited = true;
  segs.splice(segIndex + 1, 1);
  state.paragraphs = buildParagraphs(state.transcript);
  state.captions = buildCaptionsFromTranscript(state.transcript);
  renderResults();
  persistTranscriptFiles().catch(() => {});
}

/** Sonuç alanını günceller: önce Transcript görünümü, yoksa caption listesi, yoksa boş durum. */
/** Regex özel karakterlerini kaçırır. */
function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Metin, arama sorgusuyla eşleşiyor mu? (tam kelime / büyük-küçük seçeneklerine göre) */
function textMatches(text, rawQuery) {
  const q = (rawQuery || "").trim();
  if (!q) {
    return true;
  }
  if (state.searchWholeWord) {
    try {
      const re = new RegExp(`(^|\\W)${escapeRegex(q)}(\\W|$)`, state.searchMatchCase ? "" : "i");
      return re.test(text);
    } catch (e) {
      // regex kurulamazsa düz aramaya düş
    }
  }
  if (state.searchMatchCase) {
    return text.indexOf(q) !== -1;
  }
  return text.toLowerCase().indexOf(q.toLowerCase()) !== -1;
}

/** Captions sekmesi: cue listesi (düzenlenebilir) ya da boş durum. */
function renderCaptionsArea() {
  const results = clearResults();
  if (!results) {
    return;
  }
  if (!state.transcript || !(state.transcript.segments || []).length) {
    showEmptyState(
      "Önce transkripsiyon yapın",
      "Transcript sekmesinde Transkribe Et, sonra burada caption oluşturun."
    );
    return;
  }
  if (!state.captionCues || !state.captionCues.length) {
    showEmptyState(
      "Henüz caption yok",
      "Yukarıdaki ayarları yapıp 'Transkriptten Caption Oluştur'a basın."
    );
    return;
  }
  const q = state.searchQuery || "";
  const cues = q ? state.captionCues.filter((c) => textMatches(c.text, q)) : state.captionCues;
  if (!cues.length) {
    showEmptyState("Eşleşme yok", `“${q}” için sonuç bulunamadı.`);
    return;
  }

  const fps = state.captionFps || 25;
  const list = el("div", "cap-list");
  for (const c of cues) {
    const row = el("div", "cap-row");
    row.appendChild(el("div", "cap-num", `${c.index}.`));
    const times = el("div", "cap-times");
    times.appendChild(el("div", "cap-in", formatTimecodeFrames(c.start, fps)));
    times.appendChild(el("div", "cap-out", formatTimecodeFrames(c.end, fps)));
    row.appendChild(times);
    const textDiv = el("div", "cap-text", c.text);
    textDiv.title = "Düzenlemek için tıklayın (Shift+Enter: alt satır)";
    textDiv.addEventListener("click", () => startCueEdit(row, textDiv, c));
    row.appendChild(textDiv);
    list.appendChild(row);
  }
  results.appendChild(list);
}

/** Bir caption cue metnini satır içi düzenleme moduna alır. */
function startCueEdit(rowEl, textDiv, cue) {
  if (state.busy || rowEl.querySelector(".tr-edit")) {
    return;
  }
  const editor = document.createElement("textarea");
  editor.className = "tr-edit";
  editor.value = cue.text;
  editor.spellcheck = false;

  let done = false;
  const finish = (save) => {
    if (done) {
      return;
    }
    done = true;
    const newText = editor.value
      .replace(/[ \t]+/g, " ")
      .replace(/\s*\n\s*/g, "\n")
      .trim();
    if (save && newText && newText !== cue.text) {
      cue.text = newText;
      renderResults();
    } else {
      const restored = el("div", "cap-text", cue.text);
      restored.title = "Düzenlemek için tıklayın (Shift+Enter: alt satır)";
      restored.addEventListener("click", () => startCueEdit(rowEl, restored, cue));
      rowEl.replaceChild(restored, editor);
    }
  };
  editor.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
  editor.addEventListener("blur", () => finish(true));

  rowEl.replaceChild(editor, textDiv);
  editor.focus();
  try {
    editor.select();
  } catch (e) {
    /* yut */
  }
}

/** Sekme değiştir: Transcript / Captions (kontrolleri ve görünümü ayarlar). */
function switchTab(tab) {
  state.activeTab = tab === "captions" ? "captions" : "transcript";
  const isCap = state.activeTab === "captions";
  const controls = document.querySelector(".controls:not(.captions-bar)");
  const capBar = document.getElementById("captionsBar");
  const tabT = document.getElementById("tabTranscript");
  const tabC = document.getElementById("tabCaptions");
  if (controls) {
    controls.classList.toggle("is-hidden", isCap);
  }
  if (capBar) {
    capBar.classList.toggle("is-hidden", !isCap);
  }
  if (tabT) {
    tabT.classList.toggle("is-active", !isCap);
  }
  if (tabC) {
    tabC.classList.toggle("is-active", isCap);
  }
  const si = document.getElementById("searchInput");
  if (si) {
    si.placeholder = isCap ? "Caption'larda ara" : "Altyazılarda ara";
  }
  renderResults();
}

function renderResults() {
  // Captions sekmesi → caption cue listesi.
  if (state.activeTab === "captions") {
    renderCaptionsArea();
    return;
  }

  const q = state.searchQuery || "";

  // 1) Transcript görünümü (kelime düzeyli veri varsa — birincil).
  if (state.paragraphs && state.paragraphs.length) {
    const paras = q ? state.paragraphs.filter((p) => textMatches(p.text, q)) : state.paragraphs;
    if (!paras.length) {
      showEmptyState("Eşleşme yok", `“${q}” için sonuç bulunamadı.`);
      return;
    }
    buildTranscriptView(paras);
    return;
  }

  // 2) Caption listesi (yalnızca SRT varsa — yedek).
  if (state.captions && state.captions.length) {
    const filtered = q ? state.captions.filter((c) => textMatches(c.text, q)) : state.captions;
    if (!filtered.length) {
      showEmptyState("Eşleşme yok", `“${q}” için sonuç bulunamadı.`);
      return;
    }
    buildCaptionList(filtered);
    return;
  }

  // 3) Hiç veri yok. Model de yoksa → "Model indir" arayüzü (manuel kopyalama gerekmez).
  if (!state.models.length && Array.isArray(state.modelCatalog) && state.modelCatalog.length) {
    showModelDownloadPrompt();
    return;
  }
  showEmptyState();
}

/* ------------------------------------------------------------------ *
 * Yeniden kullanılabilir çekirdek işlemler (ana akış + debug)
 * ------------------------------------------------------------------ */

/**
 * Bir export preset'i (.epr) bulur: önce ~/PremiereWhisper/presets/ içinde arar,
 * yoksa kullanıcıya seçtirir. Bulunamazsa null döner.
 */
async function resolveExportPreset() {
  try {
    if (await entryExists(PRESET_DIR)) {
      const folder = await lfs.getEntryWithUrl(fileUrl(PRESET_DIR));
      const entries = await folder.getEntries();
      const epr = entries.find((e) => e.isFile && /\.epr$/i.test(e.name));
      if (epr && epr.nativePath) {
        return epr.nativePath;
      }
    }
  } catch (e) {
    // Klasör okunamazsa seçiciye düş.
  }

  const file = await lfs.getFileForOpening({ types: ["epr"] });
  if (file && file.isFile && file.nativePath) {
    return file.nativePath;
  }
  return null;
}

/**
 * Aktif sekansın sesini AUDIO_OUT_PATH'e dışa aktarır.
 * @returns {Promise<{ok:boolean, size?:number, presetPath?:string, exportResult?:any, error?:string, code?:string}>}
 */
async function exportActiveSequenceAudioCore() {
  const project = await requireActiveProject();
  if (!project) {
    return { ok: false, error: "Açık bir proje bulunamadı. Lütfen önce bir proje açın." };
  }

  const sequence = await project.getActiveSequence();
  if (!sequence) {
    return { ok: false, error: "Aktif bir sekans bulunamadı. Önce bir sekans açıp seçin." };
  }

  await ensureFolder(TEMP_DIR);

  const presetPath = await resolveExportPreset();
  if (!presetPath) {
    return { ok: false, code: "no-preset", error: PRESET_HELP_TEXT };
  }

  const encoder = await ppro.EncoderManager.getManager();
  const exportResult = await encoder.exportSequence(
    sequence,
    ppro.Constants.ExportType.IMMEDIATELY,
    AUDIO_OUT_PATH,
    presetPath
  );

  // Render bitince dosya görünür; kısa bir süre bekleyip doğrula.
  let size = -1;
  for (let i = 0; i < 20; i += 1) {
    if (await entryExists(AUDIO_OUT_PATH)) {
      size = await getFileSize(AUDIO_OUT_PATH);
      if (size > 0) {
        break;
      }
    }
    await sleep(1000);
  }

  if (size > 0) {
    return { ok: true, size, presetPath, exportResult };
  }
  return {
    ok: false,
    exportResult,
    error:
      `Export çağrıldı ama çıktı dosyası bulunamadı: ${AUDIO_OUT_PATH}\n` +
      "Olası neden: seçilen preset bir WAV/ses preset'i değil ya da render bitmedi.",
  };
}

/** SRT dosyasını projeye (köke) import eder. importFiles sonucunu döndürür. */
async function importSrtIntoProject(project, srtPath) {
  return await project.importFiles(
    [srtPath],
    true, // suppressUI
    null, // targetBin: null -> proje kökü
    false // asNumberedStills
  );
}

/* ------------------------------------------------------------------ *
 * Companion: /health ile modelleri yükle
 * ------------------------------------------------------------------ */

/** Model dropdown'ını verilen liste ile (yeniden) doldurur. */
/** ggml dosya adından dostça ad: "ggml-large-v3-turbo.bin" -> "Large v3 Turbo". */
function friendlyModelName(filename) {
  const base = String(filename || "")
    .replace(/^ggml-/i, "")
    .replace(/\.bin$/i, "");
  if (!base) return String(filename || "");
  return base
    .split(/[-.]+/)
    .map((w) => (/^v\d+$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

function populateModelPicker(models) {
  const menu = document.getElementById("modelMenu");
  const picker = document.getElementById("modelPicker");
  if (!menu) {
    return;
  }
  while (menu.firstChild) {
    menu.removeChild(menu.firstChild);
  }

  state.models = Array.isArray(models) ? models.slice() : [];
  state.selectedModel = state.models.length ? state.models[0] : null;

  for (let i = 0; i < state.models.length; i += 1) {
    const item = document.createElement("sp-menu-item");
    item.value = state.models[i];
    item.textContent = friendlyModelName(state.models[i]);
    if (i === 0) {
      item.setAttribute("selected", "");
    }
    menu.appendChild(item);
  }

  if (picker) {
    if (state.models.length) {
      try {
        picker.value = state.models[0];
      } catch (e) {
        // bazı UXP sürümlerinde .value atanamayabilir; selectedModel zaten ayarlı.
      }
    }
    picker.placeholder = state.models.length ? "Model seçin" : "Model yok";
  }
}

/**
 * GET /health çağırır; modelleri yükler. Hata olursa GERÇEK nedeni gösterir
 * (ağ / HTTP / JSON / DOM aşamalarını ayrı ayrı raporlar).
 */
/**
 * Companion /health'te bildirdiği GERÇEK kurulum yollarını panele uygular.
 * Böylece panel ~/PremiereWhisper'a SABİT bağlı kalmaz; kurucu nereye kurarsa
 * (örn. ~/Library/Application Support/PremiereWhisper) panel otomatik uyumlanır.
 * Eski companion (paths döndürmeyen) ile de çalışır: varsayılanlar korunur.
 */
function applyCompanionPaths(p) {
  if (!p || typeof p !== "object") return;
  if (typeof p.baseDir === "string" && p.baseDir) BASE_DIR = p.baseDir;
  TEMP_DIR = typeof p.tempDir === "string" && p.tempDir ? p.tempDir : `${BASE_DIR}/temp`;
  AUDIO_OUT_PATH = `${TEMP_DIR}/sequence_audio.wav`;
  TRANSCRIPT_SRT_PATH = `${TEMP_DIR}/transcript.srt`;
  ADOBE_JSON_PATH = `${TEMP_DIR}/transcript_adobe.json`;
  PRESET_DIR = typeof p.presetDir === "string" && p.presetDir ? p.presetDir : `${BASE_DIR}/presets`;
}

async function refreshModels() {
  setCompanionStatus("Bağlanıyor…", "info");

  let res;
  try {
    res = await fetch(HEALTH_URL, { method: "GET" });
  } catch (netErr) {
    populateModelPicker([]);
    setCompanionConnected(false);
    setCompanionStatus("Bağlantı yok", "error", "Servis kapalı olabilir — Başlat'a basın");
    setOutput(
      `Bağlantı hatası (GET /health): ${describeError(netErr)}\n` +
        `URL: ${HEALTH_URL}\n\n` +
        "(İpucu: bu genelde companion'ın kapalı olduğunu gösterir.)\n" +
        COMPANION_DOWN_MSG,
      "error"
    );
    return;
  }

  if (!res.ok) {
    populateModelPicker([]);
    setCompanionConnected(false);
    setCompanionStatus("Bağlantı hatası", "error", `HTTP ${res.status}`);
    setOutput(`Companion yanıtı HTTP ${res.status} ${res.statusText || ""}.`.trim(), "error");
    return;
  }

  let data;
  try {
    data = await res.json();
  } catch (parseErr) {
    populateModelPicker([]);
    setCompanionConnected(false);
    setCompanionStatus("Bağlantı hatası", "error", "Yanıt çözümlenemedi");
    setOutput(`JSON çözümlenemedi (GET /health): ${describeError(parseErr)}`, "error");
    return;
  }

  try {
    setCompanionConnected(true); // buraya ulaştıysak companion yanıt veriyor
    applyCompanionPaths(data.paths); // GERÇEK kurulum yollarını companion'dan al (sabit ~/PremiereWhisper yerine)
    updateDiarizeUI(data.diarization || {}); // "Konuşmacıları ayır" anahtarını ayarla
    updateTimingDefault(data.alignment || {}); // wav2vec2 kuruluysa varsayılanı ona çek
    state.ffmpegWarning = (data.ffmpeg && data.ffmpeg.warning) || null; // torchcodec için FFmpeg şart
    updateAdvancedLink(); // "Gelişmiş özellikleri kur" linkini duruma göre göster/gizle
    state.modelCatalog = Array.isArray(data.catalog) ? data.catalog : [];
    const models = Array.isArray(data.models) ? data.models : [];
    populateModelPicker(models);
    if (!models.length) {
      if (state.modelCatalog.length) {
        setCompanionStatus("Model gerekli", "warn", "Aşağıdan tek tıkla indirin");
        setOutput("Başlamak için bir model indirin (aşağıda).", "info");
      } else {
        setCompanionStatus("Model bulunamadı", "warn", "models/ klasörü boş olabilir");
      }
    } else {
      const detail = `${models.length} model${data.whisper ? ` · whisper: ${data.whisper}` : ""}`;
      setCompanionStatus("Hazır", "ok", detail);
      setOutput("Hazır. Bir sekans seçip Transkribe Et'e basın.", "info");
    }
    // Panel indirme sırasında yeniden yüklendiyse: devam eden indirmeyi sürdür (state'i geri kur).
    if (!state.download.active && !state._downloadPolling) {
      try {
        const ds = await (await fetch(DOWNLOAD_STATUS_URL, { method: "GET" })).json();
        if (ds && ds.active) {
          state.download = {
            active: true,
            name: ds.name,
            pct: Number(ds.pct) || 0,
            received: Number(ds.received) || 0,
            total: Number(ds.total) || 0,
            error: null,
          };
          pollDownloadStatus();
        }
      } catch (e) {
        /* /download-status yoksa (eski companion) yoksay */
      }
    }

    // Sonuç alanını güncelle. Model yöneticisi açıksa açık tut (yeni kurulu model ✓ ile görünsün);
    // değilse: model yoksa indirme arayüzü, varsa boş/transkript durumu.
    if (document.querySelector("#results .model-dl")) {
      showModelDownloadPrompt();
    } else if (document.querySelector("#results .adv-wizard")) {
      showAdvancedWizard(); // gelişmiş sihirbaz açıksa açık tut (kurulum/availability güncellenir)
    } else if (!state.paragraphs.length && !state.captions.length) {
      renderResults();
    }
  } catch (domErr) {
    setCompanionStatus("Sorun oluştu", "error", "Arayüz doldurulamadı");
    setOutput(`Model listesi panele yazılamadı (DOM hatası): ${describeError(domErr)}`, "error");
  }
}

/* ------------------------------------------------------------------ *
 * Model indirme arayüzü (model yokken #results içinde gösterilir)
 * ------------------------------------------------------------------ */

/** Model yönetici/indirme arayüzünü #results'a çizer. Durumu DOM'dan DEĞİL state.download'dan
 *  okur → ikon butona basıp yeniden çizilse bile ilerleme KAYBOLMAZ. */
function showModelDownloadPrompt() {
  const results = clearResults();
  if (!results) return;
  const dl = state.download;
  const wrap = el("div", "state state-empty model-dl");

  const icon = el("div", "state-icon");
  icon.innerHTML = ICON_CAPTIONS;
  wrap.appendChild(icon);

  wrap.appendChild(
    el("div", "state-title", state.models.length ? "Modeller" : "Başlamak için bir model indirin")
  );
  wrap.appendChild(
    el(
      "div",
      "state-hint",
      "İndirme tek seferliktir; sonrası tamamen çevrimdışı çalışır. İstediğin kadar model kurabilirsin."
    )
  );

  const mb = (b) => (b ? `${(b / (1024 * 1024)).toFixed(0)} MB` : "0 MB");
  const list = el("div", "model-dl-list");
  const catalog = Array.isArray(state.modelCatalog) ? state.modelCatalog : [];
  for (const m of catalog) {
    if (!m || !m.name) continue;
    const row = el("div", "model-dl-row");
    row.appendChild(el("div", "model-dl-label", m.label || m.name));
    if (state.models.includes(m.name)) {
      row.appendChild(el("div", "model-dl-installed", "✓ Kurulu"));
    } else if (dl.active && dl.name === m.name) {
      row.appendChild(el("div", "model-dl-installed", `%${dl.pct} ↓`)); // bu model şu an iniyor
    } else {
      const btn = document.createElement("sp-button");
      btn.setAttribute("variant", "primary");
      btn.setAttribute("size", "s");
      btn.className = "model-dl-btn";
      btn.textContent = "İndir";
      if (dl.active) btn.setAttribute("disabled", ""); // başka indirme sürerken kilitli
      btn.addEventListener("click", () => startModelDownload(m.name));
      row.appendChild(btn);
    }
    list.appendChild(row);
  }
  wrap.appendChild(list);

  // İlerleme çubuğu — yalnız aktif indirmede (state'ten).
  if (dl.active) {
    const prog = el("div", "model-dl-progress");
    const bar = el("div", "model-dl-bar");
    const fill = el("div", "model-dl-fill");
    fill.style.width = `${dl.pct}%`;
    bar.appendChild(fill);
    prog.appendChild(bar);
    const sizeStr = dl.total ? `${mb(dl.received)} / ${mb(dl.total)}` : mb(dl.received);
    prog.appendChild(el("div", "model-dl-pct", `İndiriliyor… %${dl.pct} (${sizeStr})`));
    wrap.appendChild(prog);
  } else if (dl.error) {
    wrap.appendChild(el("div", "model-dl-error", `İndirme hatası: ${dl.error}`));
  }

  // Model kuruluyken (yönetici manuel açıldığında): geri dön (transkript ya da boş durum).
  if (state.models.length) {
    const back = document.createElement("sp-button");
    back.setAttribute("variant", "secondary");
    back.setAttribute("size", "s");
    back.className = "model-dl-back";
    back.textContent = "← Geri";
    back.addEventListener("click", () => renderResults());
    wrap.appendChild(back);
  }

  results.appendChild(wrap);
}

/** Manager şu an görünüyorsa state'ten yeniden çiz (canlı ilerleme). */
function refreshModelManagerIfVisible() {
  if (document.querySelector("#results .model-dl")) {
    showModelDownloadPrompt();
  }
}

/** POST /download-model → tek global yoklama döngüsünü başlatır. Aktif indirme varken
 *  yeniden başlatmaz (409 hatasını önler), sadece mevcut durumu gösterir. */
async function startModelDownload(name) {
  if (state.download.active) {
    showModelDownloadPrompt(); // zaten iniyor — mevcut ilerlemeyi göster, yeni istek atma
    return;
  }
  state.download = { active: true, name, pct: 0, received: 0, total: 0, error: null };
  showModelDownloadPrompt();
  setOutput(`Model indiriliyor: ${friendlyModelName(name)}`, "info");
  try {
    const res = await fetch(DOWNLOAD_MODEL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await res.json().catch(() => ({}));
    if (data && data.already) {
      state.download.active = false;
      await refreshModels();
      return;
    }
    if (!res.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || `HTTP ${res.status}`);
    }
  } catch (err) {
    state.download = { active: false, name: null, pct: 0, received: 0, total: 0, error: describeError(err) };
    setOutput(`İndirme başlatılamadı: ${describeError(err)}`, "error");
    refreshModelManagerIfVisible();
    return;
  }
  pollDownloadStatus();
}

/** TEK global yoklama döngüsü: state.download'ı günceller, manager görünürse yeniden çizer. */
function pollDownloadStatus() {
  if (state._downloadPolling) return; // çift döngü olmasın
  state._downloadPolling = true;
  const tick = async () => {
    let s;
    try {
      const res = await fetch(DOWNLOAD_STATUS_URL, { method: "GET" });
      s = await res.json();
    } catch (e) {
      setTimeout(tick, 1500); // geçici ağ hatası — tekrar dene
      return;
    }
    if (s) {
      state.download.received = Number(s.received) || 0;
      state.download.total = Number(s.total) || 0;
      state.download.pct = Math.max(0, Math.min(100, Number(s.pct) || 0));
    }
    if (s && s.error) {
      state._downloadPolling = false;
      state.download = { active: false, name: null, pct: 0, received: 0, total: 0, error: s.error };
      setOutput(`İndirme hatası: ${s.error}`, "error");
      refreshModelManagerIfVisible();
      return;
    }
    if (s && s.done) {
      state._downloadPolling = false;
      state.download.active = false;
      setOutput("Model indirildi. Hazır.", "info");
      await refreshModels(); // modeller güncellenir; manager görünürse ✓ Kurulu ile yenilenir
      return;
    }
    refreshModelManagerIfVisible(); // ilerlemeyi canlı yansıt
    setTimeout(tick, 1000);
  };
  tick();
}

/* ------------------------------------------------------------------ *
 * Gelişmiş kurulum sihirbazı (torch+pyannote venv + HF token rehberi)
 * ------------------------------------------------------------------ */

/** URL'yi varsayılan tarayıcıda açar (UXP shell.openExternal). */
function openUrl(url) {
  try {
    if (shell && typeof shell.openExternal === "function") {
      shell.openExternal(url);
      return;
    }
  } catch (e) {
    /* aşağıya düş */
  }
  setOutput(`Bağlantı açılamadı — elle açın: ${url}`, "warn");
}

/** Küçük Spectrum buton (size s) yardımcı. */
function _spBtn(variant, text, onClick) {
  const b = document.createElement("sp-button");
  b.setAttribute("variant", variant);
  b.setAttribute("size", "s");
  b.textContent = text;
  b.addEventListener("click", onClick);
  return b;
}

function _formatElapsed(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m} dk ${s} sn` : `${s} sn`;
}

/** Token rehberinde bir adım: [numara] açıklama + URL + [Aç] butonu. */
function _tokenStep(num, text, url) {
  const row = el("div", "adv-step");
  row.appendChild(el("div", "adv-step-num", num));
  const body = el("div", "adv-step-body");
  body.appendChild(el("div", "adv-step-text", text));
  body.appendChild(el("div", "adv-step-url", url));
  row.appendChild(body);
  const btn = _spBtn("secondary", "Aç", () => openUrl(url));
  btn.classList.add("adv-step-btn");
  row.appendChild(btn);
  return row;
}

function _advAddBack(wrap) {
  const back = _spBtn("secondary", "← Geri", () => renderResults());
  back.className = "model-dl-back";
  wrap.appendChild(back);
}

/** Gelişmiş kurulum sihirbazını #results'a çizer (durum state'ten okunur). */
function showAdvancedWizard() {
  const results = clearResults();
  if (!results) return;
  const inst = state.install;
  const venvReady = state.alignmentAvailable; // venv kurulu → wav2vec2 hazır
  const diarReady = state.diarizationAvailable; // venv + token

  const wrap = el("div", "state state-empty adv-wizard");
  const icon = el("div", "state-icon");
  icon.innerHTML = ICON_CAPTIONS;
  wrap.appendChild(icon);
  wrap.appendChild(el("div", "state-title", "Gelişmiş özellikler"));

  // 1) KURULUM SÜRÜYOR
  if (inst.active) {
    wrap.appendChild(
      el("div", "state-hint", "Kuruluyor — birkaç dakika sürebilir (büyük indirme). Panel kapalıyken de arka planda devam eder.")
    );
    wrap.appendChild(el("div", "adv-phase pw-pulse", `● ${inst.phase || "başlıyor…"}`));
    wrap.appendChild(el("div", "adv-elapsed", `Geçen süre: ${_formatElapsed(inst.elapsed)}`));
    results.appendChild(wrap);
    return;
  }

  // 2) HENÜZ KURULU DEĞİL → tanıtım + Kur
  if (!venvReady) {
    wrap.appendChild(
      el(
        "div",
        "state-hint",
        "Şunları açar: hassas kelime zamanlaması (wav2vec2, <100ms) ve konuşmacı ayrımı (kim ne zaman konuştu). Tek seferlik ~2–3 GB indirme; sonrası çevrimdışı."
      )
    );
    if (inst.error) wrap.appendChild(el("div", "model-dl-error", `Kurulum hatası: ${inst.error}`));
    wrap.appendChild(_spBtn("cta", "Gelişmiş paketi kur", () => startAdvancedInstall()));
    _advAddBack(wrap);
    results.appendChild(wrap);
    return;
  }

  // 3) venv KURULU → wav2vec2 hazır
  wrap.appendChild(el("div", "adv-ok", "✓ Hassas zamanlama (wav2vec2) hazır"));
  if (state.ffmpegWarning) wrap.appendChild(el("div", "model-dl-error", state.ffmpegWarning));

  if (diarReady) {
    wrap.appendChild(el("div", "adv-ok", "✓ Konuşmacı ayrımı hazır"));
    wrap.appendChild(
      el("div", "state-hint", "Her şey kurulu. Transcript'te 'En hassas — wav2vec2'yi seçebilir, 'Konuşmacıları ayır'ı kullanabilirsin.")
    );
    _advAddBack(wrap);
    results.appendChild(wrap);
    return;
  }

  // 4) wav2vec2 var, diarization yok → TOKEN REHBERİ (adım adım)
  wrap.appendChild(
    el("div", "state-hint", "Konuşmacı ayrımı (isteğe bağlı) için ücretsiz bir HuggingFace token'ı gerekir. Adımları sırayla yap:")
  );
  const steps = el("div", "adv-steps");
  steps.appendChild(_tokenStep("1", "Ücretsiz HuggingFace hesabı aç (hesabın varsa bu adımı atla).", HF_JOIN_URL));
  steps.appendChild(_tokenStep("2", "Token oluştur: 'New token' → Type: Read → Create → token'ı kopyala.", HF_TOKENS_URL));
  steps.appendChild(_tokenStep("3", "Model lisansını kabul et: sayfada 'Agree and access repository' butonuna bas.", HF_MODEL_URL));
  wrap.appendChild(steps);

  wrap.appendChild(el("div", "adv-token-label", "4) Kopyaladığın token'ı yapıştır ve kaydet:"));
  const inRow = el("div", "adv-token-row");
  const tf = document.createElement("sp-textfield");
  tf.id = "hfTokenInput";
  tf.setAttribute("placeholder", "hf_...");
  tf.className = "adv-token-input";
  inRow.appendChild(tf);
  inRow.appendChild(_spBtn("cta", "Kaydet", () => saveHfToken(tf.value)));
  wrap.appendChild(inRow);
  if (state._tokenError) wrap.appendChild(el("div", "model-dl-error", state._tokenError));

  wrap.appendChild(el("div", "adv-note", "Not: İlk konuşmacı ayrımında pyannote modeli internetten iner (bir kez)."));
  _advAddBack(wrap);
  results.appendChild(wrap);
}

/** POST /install-advanced → tek poll döngüsü başlatır. */
async function startAdvancedInstall() {
  if (state.install.active) {
    showAdvancedWizard();
    return;
  }
  state.install = { active: true, phase: "başlıyor", elapsed: 0, error: null };
  showAdvancedWizard();
  setOutput("Gelişmiş paket kuruluyor…", "info");
  try {
    const res = await fetch(INSTALL_ADVANCED_URL, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || `HTTP ${res.status}`);
  } catch (err) {
    state.install = { active: false, phase: null, elapsed: 0, error: describeError(err) };
    setOutput(`Kurulum başlatılamadı: ${describeError(err)}`, "error");
    showAdvancedWizard();
    return;
  }
  pollInstallStatus();
}

/** TEK global poll: /install-status; faz/süreyi günceller; sihirbaz görünürse yeniden çizer. */
function pollInstallStatus() {
  if (state._installPolling) return;
  state._installPolling = true;
  const tick = async () => {
    let s;
    try {
      s = await (await fetch(INSTALL_STATUS_URL, { method: "GET" })).json();
    } catch (e) {
      setTimeout(tick, 2000);
      return;
    }
    if (s) {
      state.install.phase = s.phase || state.install.phase;
      state.install.elapsed = Number(s.elapsed) || 0;
    }
    if (s && s.error) {
      state._installPolling = false;
      state.install = { active: false, phase: null, elapsed: 0, error: s.error };
      setOutput(`Kurulum hatası: ${s.error}`, "error");
      if (document.querySelector("#results .adv-wizard")) showAdvancedWizard();
      return;
    }
    if (s && s.done) {
      state._installPolling = false;
      state.install.active = false;
      setOutput(s.warning ? `Gelişmiş paket kuruldu. ${s.warning}` : "Gelişmiş paket kuruldu.", s.warning ? "warn" : "info");
      await refreshModels(); // /health → availability güncellenir + sihirbaz yenilenir
      return;
    }
    if (document.querySelector("#results .adv-wizard")) showAdvancedWizard();
    setTimeout(tick, 2000);
  };
  tick();
}

/** POST /set-hf-token → diarization'ı etkinleştirir. */
async function saveHfToken(token) {
  const t = String(token || "").trim();
  if (!t) {
    state._tokenError = "Token boş — kopyaladığın hf_... değerini yapıştır.";
    showAdvancedWizard();
    return;
  }
  setOutput("Token kaydediliyor…", "info");
  try {
    const res = await fetch(SET_HF_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: t }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || `HTTP ${res.status}`);
  } catch (err) {
    state._tokenError = `Kaydedilemedi: ${describeError(err)}`;
    showAdvancedWizard();
    return;
  }
  state._tokenError = null;
  setOutput("Token kaydedildi. Konuşmacı ayrımı hazır.", "info");
  await refreshModels(); // diarization availability güncellenir + sihirbaz yenilenir
}

/** "Gelişmiş özellikleri kur" linkini duruma göre göster/gizle + metnini ayarla. */
function updateAdvancedLink() {
  const row = document.getElementById("advancedSetupRow");
  const link = document.getElementById("advancedSetupLink");
  if (!row || !link) return;
  const fullyReady = state.alignmentAvailable && state.diarizationAvailable;
  row.classList.toggle("is-hidden", fullyReady || !state.companionConnected);
  link.textContent = !state.alignmentAvailable
    ? "⚙ Gelişmiş özellikleri kur (hassas zamanlama + konuşmacı ayrımı)"
    : "⚙ Konuşmacı ayrımını kur (HuggingFace token)";
}


/* ------------------------------------------------------------------ *
 * Companion başlat / durdur (panel içinden, görünmez app ile)
 * ------------------------------------------------------------------ */

/** Bağlı/kapalı durumunu ve başlat/durdur butonunun metnini günceller. */
function setCompanionConnected(connected) {
  state.companionConnected = connected;
  const btn = document.getElementById("companionToggle");
  if (btn) {
    btn.textContent = connected ? "■ Durdur" : "▶ Başlat";
    btn.title = connected ? "Companion servisini durdur" : "Companion servisini başlat";
  }
  if (!connected) {
    // Companion kapalıysa diarization da kullanılamaz.
    updateDiarizeUI({ available: false, reason: "companion kapalı" });
  }
}

/**
 * wav2vec2 (MMS) hizalama durumuna göre "Kelime zamanlama" varsayılanını ayarlar.
 * Kuruluysa varsayılanı "En hassas — wav2vec2" yapar; değilse "Hassas — DTW". Yalnız BİR kez
 * (kullanıcı sonradan elle değiştirebilsin diye sonraki health yoklamaları geçersiz kılmaz).
 */
function updateTimingDefault(alignment) {
  state.alignmentAvailable = !!(alignment && alignment.available);
  const picker = document.getElementById("timingPicker");
  if (!picker) {
    return;
  }

  // wav2vec2 seçeneğini KURULU duruma göre kilitle/aç — kurulu değilken seçilip
  // sessizce atlanmasını önler (DTW her zaman açık; whisper-cli'nin kendi özelliği).
  const wbw = picker.querySelector('sp-menu-item[value="wav2vec2"]');
  if (wbw) {
    if (state.alignmentAvailable) {
      wbw.removeAttribute("disabled");
      wbw.textContent = "En hassas — wav2vec2 (<100ms)";
    } else {
      wbw.setAttribute("disabled", "");
      wbw.textContent = "En hassas — wav2vec2 (gelişmiş kurulum gerekir)";
      if (String(picker.value) === "wav2vec2") {
        picker.value = "dtw"; // seçili ama kullanılamıyorsa DTW'ye düş
      }
    }
  }

  // Varsayılanı YALNIZ BİR kez ayarla (kullanıcı sonradan elle değiştirebilsin).
  if (!state._timingDefaultApplied) {
    picker.value = state.alignmentAvailable ? "wav2vec2" : "dtw";
    state._timingDefaultApplied = true;
  }
}

/** "Konuşmacıları ayır" sp-checkbox'ını companion'ın diarization durumuna göre ayarlar. */
function updateDiarizeUI(diar) {
  state.diarizationAvailable = !!diar.available;
  const toggle = document.getElementById("diarizeToggle");
  if (!toggle) {
    return;
  }
  toggle.disabled = !state.diarizationAvailable;
  if (!state.diarizationAvailable) {
    toggle.checked = false;
    state.diarizeEnabled = false;
  }
  toggle.textContent = state.diarizationAvailable
    ? "Konuşmacıları ayır"
    : "Konuşmacıları ayır (kurulu değil)";
  toggle.title = state.diarizationAvailable
    ? "pyannote ile gerçek konuşmacı ayrımı"
    : `Kullanılamıyor: ${diar.reason || "kurulu değil"} — diarization/setup.sh çalıştırın`;
}

/** /health'i bir kez yoklar; ayakta ise true. */
async function pingHealth() {
  try {
    const res = await fetch(HEALTH_URL, { method: "GET" });
    return !!(res && res.ok);
  } catch (e) {
    return false;
  }
}

/** Companion kapanana kadar (ya da zaman aşımına dek) yoklar. */
async function waitForDown(timeoutMs, onTick) {
  const start = Date.now();
  let attempt = 0;
  while (Date.now() - start < timeoutMs) {
    if (!(await pingHealth())) {
      return true;
    }
    attempt += 1;
    if (typeof onTick === "function") {
      onTick(Math.round((Date.now() - start) / 1000), attempt);
    }
    await sleep(400);
  }
  return false;
}

/** Görünmez StartCompanion.app ile companion'ı başlatır, sonra /health'i yoklar. */
async function startCompanion() {
  if (state.busy) {
    return;
  }
  setBusy(true);
  try {
    // Zaten çalışıyorsa yeniden başlatma.
    if (await pingHealth()) {
      setOutput("Companion zaten çalışıyor.", "info");
      await refreshModels();
      return;
    }

    // Ana alanda yanıp sönen "çalışıyor" ekranı + ilk geri bildirim.
    showProgressState("Motor başlatılıyor…", "Başlatıcı açılıyor…");
    setCompanionStatus("Başlatılıyor…", "info");
    setOutput(
      "Başlatıcı açılıyor (görünmez):\n  " + START_APP_PATH + "\n" +
        "İlk seferde macOS bir izin penceresi gösterebilir — 'İzin Ver' deyin " +
        "('hatırla' seçeneğini işaretleyebilirsiniz).",
      "info"
    );

    // ÖNEMLİ: shell.openPath bazen GEÇ dönüyor (app saniyeler önce hazır olsa bile).
    // Bu yüzden openPath'i BEKLEMİYORUZ; gerçek "hazır" sinyali /health. openPath'i
    // tetikleyip sonucunu bir değişkene düşürüyoruz, /health'i ona PARALEL yokluyoruz.
    const startedAt = Date.now();
    let openPathError = null;
    let openPathReturnedSec = null;
    Promise.resolve(
      shell.openPath(START_APP_PATH, "Premiere Whisper transkripsiyon motorunu başlatır")
    ).then(
      (msg) => {
        openPathReturnedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
        if (msg) {
          openPathError = String(msg); // openPath başarıda boş döner; doluysa hata mesajı
        }
      },
      (err) => {
        openPathReturnedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
        openPathError = describeError(err);
      }
    );

    // /health'i openPath'e paralel yokla → app hazır olur olmaz bağlanırız.
    let up = false;
    let attempt = 0;
    while (Date.now() - startedAt < 25000) {
      if (await pingHealth()) {
        up = true;
        break;
      }
      // Başlatıcının kendisi hata verdiyse (ve app gelmediyse) boşuna bekleme.
      if (openPathError) {
        break;
      }
      attempt += 1;
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      const dots = ".".repeat((attempt % 3) + 1);
      setCompanionStatus(`Motor hazırlanıyor${dots} (${elapsedSec} sn)`, "info");
      setProgressHint(
        elapsedSec >= 8
          ? `Hâlâ hazırlanıyor… ${elapsedSec} sn (ilk başlatma biraz uzun sürebilir)`
          : `Whisper motoru hazırlanıyor… ${elapsedSec} sn`
      );
      await sleep(400);
    }

    if (up) {
      const sec = ((Date.now() - startedAt) / 1000).toFixed(1);
      setProgressHint("Bağlandı, modeller yükleniyor…");
      await refreshModels(); // "Hazır" + modelleri doldurur
      renderResults(); // önceki liste varsa korunur; yoksa boş duruma döner
      void sec; // (bağlanma süresi artık kullanıcıya gösterilmiyor)
      setOutput("✓ Hazır. Bir sekans seçip Transkribe Et'e basın.", "success");
    } else if (openPathError) {
      setCompanionConnected(false);
      setCompanionStatus("Başlatılamadı", "error", openPathError);
      setOutput("Başlatıcı açılamadı: " + openPathError + "\nYol: " + START_APP_PATH, "error");
      showErrorState("Başlatıcı açılamadı");
    } else {
      setCompanionConnected(false);
      setCompanionStatus("Başlatılamadı", "error", "Zaman aşımı (25 sn)");
      setOutput(
        "Servis 25 sn içinde yanıt vermedi.\n" +
          "- macOS izin penceresini onayladınız mı?\n" +
          "- StartCompanion.app ve python3 yolları doğru mu?",
        "error"
      );
      showErrorState("Başlatma zaman aşımına uğradı");
    }
  } finally {
    setBusy(false);
  }
}

/** Companion'a /shutdown gönderir ve kapanmasını bekler. */
async function stopCompanion() {
  if (state.busy) {
    return;
  }
  setBusy(true);
  try {
    setCompanionStatus("Durduruluyor…", "info");
    setOutput("Servis kapatılıyor…", "info");
    try {
      // Basit POST (Content-Type yok → CORS preflight tetiklenmez).
      await fetch(SHUTDOWN_URL, { method: "POST" });
    } catch (e) {
      // /shutdown bağlantıyı aniden kapatabilir; bu normal.
    }

    const down = await waitForDown(8000, (elapsedSec, attempt) => {
      const dots = ".".repeat((attempt % 3) + 1);
      setCompanionStatus(`Durduruluyor${dots} (${elapsedSec} sn)`, "info");
    });
    if (down) {
      populateModelPicker([]);
      setCompanionConnected(false);
      setCompanionStatus("Durduruldu", "warn", "Servis kapalı");
      setOutput("Servis kapatıldı.", "info");
    } else {
      setOutput("Durdurma isteği gönderildi ama servis hâlâ yanıt veriyor.", "warn");
    }
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------------ *
 * ANA AKIŞ — Transkribe Et (export → /transcribe → import)
 * ------------------------------------------------------------------ */

function getSelectedModel() {
  if (state.selectedModel) {
    return state.selectedModel;
  }
  const picker = document.getElementById("modelPicker");
  return (picker && picker.value) || null;
}

function getSelectedLanguage() {
  // Dil seçici kaldırıldı: modeller dili otomatik (ve başarılı) algılıyor.
  return "auto";
}

/** Transcript sekmesindeki "Kelime zamanlama" seçimini döndürür: standard | dtw | wav2vec2. */
function _timingMode() {
  const t = document.getElementById("timingPicker");
  const v = t ? String(t.value) : "dtw";
  // wav2vec2 yalnız KURULUYSA geçerli; değilse DTW'ye düş (sessiz atlamayı önler).
  if (v === "wav2vec2") {
    return state.alignmentAvailable ? "wav2vec2" : "dtw";
  }
  return v === "standard" ? "standard" : "dtw";
}

async function runTranscribe() {
  if (state.busy) {
    return;
  }

  const model = getSelectedModel();
  if (!model) {
    setOutput(
      "Önce bir model seçilmeli. Companion çalışmıyorsa başlatıp 'Yenile'ye basın.\n\n" +
        COMPANION_DOWN_MSG,
      "warn"
    );
    return;
  }
  const language = getSelectedLanguage();

  setBusy(true);

  const steps = [];
  const showSteps = (kind = "info") => setOutput(steps.join("\n"), kind);
  const fail = (msg, kind = "error") => {
    setOutput(`${steps.join("\n")}\n\n✗ ${msg}`, kind);
    showErrorState("İşlem başarısız oldu");
  };

  try {
    // --- Aşama 1/3: ses dışa aktar ---
    showProgressState("Ses dışa aktarılıyor…  (1/2)");
    steps.push("● 1/2 Ses dışa aktarılıyor… (Premiere'de export penceresi görünebilir)");
    showSteps("info");

    const exp = await exportActiveSequenceAudioCore();
    if (!exp.ok) {
      fail(exp.error, exp.code === "no-preset" ? "warn" : "error");
      return;
    }
    steps[steps.length - 1] = `✓ 1/2 Ses dışa aktarıldı (${formatBytes(exp.size)})`;
    showSteps("info");

    // --- Aşama 2/3: companion'a gönder, SRT al ---
    showProgressState("Yazıya dökülüyor…  (2/2)");
    steps.push("● 2/2 Yazıya dökülüyor… (bu biraz sürebilir, lütfen bekleyin)");
    showSteps("info");

    let res;
    try {
      res = await fetch(TRANSCRIBE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioPath: AUDIO_OUT_PATH,
          model,
          language,
          maxLen: 42,
          splitOnWord: true,
          diarize: state.diarizationAvailable && state.diarizeEnabled,
          dtw: _timingMode() === "dtw",
          align: _timingMode() === "wav2vec2" ? "wav2vec2" : "",
        }),
      });
    } catch (netErr) {
      fail(
        "Companion'a bağlanılamadı (POST /transcribe).\n" +
          `Bağlantı hatası: ${describeError(netErr)}\n\n${COMPANION_DOWN_MSG}`,
        "error"
      );
      return;
    }

    let data = null;
    let parseError = null;
    try {
      data = await res.json();
    } catch (e) {
      parseError = e;
    }

    if (!res.ok) {
      const detail = data && data.error
        ? data.error
        : parseError
        ? `JSON çözümlenemedi: ${describeError(parseError)}`
        : "";
      fail(`Transkripsiyon hatası: Sunucu HTTP ${res.status}${detail ? `\n${detail}` : ""}`, "error");
      return;
    }
    if (parseError) {
      fail(`Sunucu yanıtı çözümlenemedi (JSON): ${describeError(parseError)}`, "error");
      return;
    }
    if (!data || !data.ok) {
      fail(`Transkripsiyon hatası:\n${data && data.error ? data.error : "bilinmeyen hata"}`, "error");
      return;
    }
    steps[steps.length - 1] = "✓ 2/2 Yazıya döküldü (SRT alındı)";
    steps[steps.length - 1] = "✓ 2/2 Yazıya döküldü (SRT alındı)";
    showSteps("info");

    // NOT: Projeye OTOMATİK import YOK (gated finalize). Kullanıcı önce Transcript'te
    // düzenler, sonra Captions sekmesinde "Projeye Aktar" ile NİHAİ SRT'yi alır.

    // --- Başarı: Transcript görünümünü (kelime düzeyli) hazırla ---
    state.transcript = data.transcript || null;
    state.splittingSegIndex = null; // yeni veride böl-modunu sıfırla
    state.captionCues = null; // yeni transkriptte eski caption'ları temizle
    state.paragraphs = buildParagraphs(state.transcript);
    state.captions = parseSrt(data.srt);
    state.selectedCaptionIndex = null;
    state.activeTab = "transcript";
    switchTab("transcript"); // görünümü Transcript'e al (kontroller görünür)
    renderResults();

    const paraCount = state.paragraphs.length;
    const wordCount = state.transcript
      ? (state.transcript.segments || []).reduce((n, s) => n + (s.words ? s.words.length : 0), 0)
      : 0;
    const speakerCount = state.transcript ? (state.transcript.speakers || []).length : 0;

    let speakerLine;
    if (data.diarized) {
      speakerLine = `Konuşmacı ayrımı: ✓ ${speakerCount} konuşmacı (pyannote).`;
    } else if (data.diarizeWarning) {
      speakerLine = `Konuşmacı ayrımı: ${data.diarizeWarning}`;
    } else {
      speakerLine = "Konuşmacı ayrımı: kapalı (tek konuşmacı).";
    }

    const timing = _timingMode();
    // Caption sekmesindeki word-by-word uyarısı için kullanılan zamanlamayı sakla.
    state.transcriptTiming = data.aligned ? "wav2vec2" : timing;
    let timingLine;
    if (data.aligned) {
      timingLine = "Kelime zamanlama: ✓ wav2vec2 forced alignment (<100ms)." + (data.alignWarning ? ` ${data.alignWarning}` : "");
    } else if (data.alignWarning) {
      timingLine = `Kelime zamanlama: ${data.alignWarning}`;
    } else if (timing === "dtw") {
      timingLine = "Kelime zamanlama: DTW (cross-attention).";
    } else {
      timingLine = "Kelime zamanlama: standart.";
    }

    setOutput(
      [
        steps.join("\n"),
        "",
        paraCount
          ? `✓ Bitti — ${paraCount} satır, ${wordCount} kelime (Transcript görünümü).`
          : `✓ Bitti — ${state.captions.length} altyazı satırı.`,
        speakerLine,
        timingLine,
        "",
        "Sıradaki adım: Transcript'i gözden geçir/düzenle → 'Captions' sekmesine geç →",
        "ayarları yap → 'Transkriptten Caption Oluştur' → 'Projeye Aktar (.srt)'.",
        "(Otomatik import KALDIRILDI; nihai SRT'yi sen onayınca aktarıyoruz.)",
      ].join("\n"),
      data.diarizeWarning || data.alignWarning ? "warn" : "success"
    );
  } catch (err) {
    setOutput(`Beklenmeyen hata:\n${describeError(err)}`, "error");
    showErrorState("Beklenmeyen hata");
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------------------ *
 * DEBUG butonları (mevcut davranış korunur)
 * ------------------------------------------------------------------ */

async function testActiveSequence() {
  if (state.busy) {
    return;
  }
  setOutput("Okunuyor…", "info");
  try {
    const project = await requireActiveProject();
    if (!project) {
      setOutput("Açık bir proje bulunamadı. Lütfen önce bir proje açın.", "warn");
      return;
    }
    const projectName = project.name || "(isimsiz proje)";

    const sequence = await project.getActiveSequence();
    if (!sequence) {
      setOutput(
        `Proje: ${projectName}\n\nAktif bir sekans bulunamadı.\n` +
          "Premiere'de bir sekans açıp seçili hale getirin, sonra tekrar deneyin.",
        "warn"
      );
      return;
    }
    const sequenceName = sequence.name || "(isimsiz sekans)";

    const endTime = await sequence.getEndTime();
    const durationSeconds = endTime && typeof endTime.seconds === "number" ? endTime.seconds : 0;

    setOutput(
      [
        `Proje:   ${projectName}`,
        `Sekans:  ${sequenceName}`,
        `Süre:    ${formatDuration(durationSeconds)}  (${durationSeconds.toFixed(2)} sn)`,
      ].join("\n"),
      "success"
    );
  } catch (err) {
    setOutput(`Bir hata oluştu:\n${describeError(err)}`, "error");
  }
}

async function exportSequenceAudio() {
  if (state.busy) {
    return;
  }
  setOutput(
    "Ses dışa aktarılıyor… (Premiere'de bir export ilerleme penceresi görünebilir, lütfen bekleyin)",
    "info"
  );
  try {
    const r = await exportActiveSequenceAudioCore();
    if (r.ok) {
      setOutput(
        [
          "✓ Ses başarıyla dışa aktarıldı.",
          `Dosya:  ${AUDIO_OUT_PATH}`,
          `Boyut:  ${formatBytes(r.size)}  (${r.size} bayt)`,
          `Preset: ${r.presetPath}`,
          `exportSequence() döndürdü: ${r.exportResult}`,
        ].join("\n"),
        "success"
      );
    } else {
      setOutput(r.error, r.code === "no-preset" ? "warn" : "error");
    }
  } catch (err) {
    setOutput(`Ses dışa aktarma hatası:\n${describeError(err)}`, "error");
  }
}

async function importCaptionSrt() {
  if (state.busy) {
    return;
  }
  setOutput("SRT içeri aktarılıyor…", "info");
  try {
    const project = await requireActiveProject();
    if (!project) {
      setOutput("Açık bir proje bulunamadı. Lütfen önce bir proje açın.", "warn");
      return;
    }

    if (!(await entryExists(SRT_PATH))) {
      setOutput(`SRT dosyası bulunamadı:\n${SRT_PATH}`, "error");
      return;
    }

    const imported = await importSrtIntoProject(project, SRT_PATH);
    if (!imported) {
      setOutput(
        [
          "SRT içeri aktarılamadı (importFiles false döndü).",
          `Yol: ${SRT_PATH}`,
          "Premiere bu SRT'yi tek başına bir öğe olarak içe almayı reddetmiş olabilir.",
        ].join("\n"),
        "error"
      );
      return;
    }

    setOutput(
      [
        "✓ SRT içeri aktarıldı (Project paneline eklendi).",
        `Dosya: ${SRT_PATH}`,
        "",
        "SRT import edildi, ancak caption izine programatik bağlama için UXP API'si bulunamadı.",
        "(Resmi @adobe/premierepro tip tanımlarında doğrulandı: CaptionTrack salt-okunur/mute.)",
        "Sonuç: caption izine bağlama bu aşamada elle yapılmalı.",
      ].join("\n"),
      "warn"
    );
  } catch (err) {
    setOutput(`SRT içe aktarma hatası:\n${describeError(err)}`, "error");
  }
}

/* ------------------------------------------------------------------ *
 * FAZ 9 SPIKE — native transkript yazma (Transcript API)
 * ------------------------------------------------------------------ *
 * Amaç: elle hazırlanmış bir Adobe Transcript JSON'unu, Project panelinde
 * SEÇİLİ klibe/sekansa `Transcript.createImportTextSegmentsAction` ile yazıp
 * Premiere'in YERLEŞİK Text > Transcript sekmesinde göründüğünü kanıtlamak.
 * (Caption izine yazmıyoruz — o UXP'de yok; bu, transkript verisidir.)
 */

/** UUID v4 üretir (speaker id için). */
function uuidv4() {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch (e) {
    // crypto yoksa manuel üret.
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Elle hazırlanmış, spec'e uygun (docs/adobe_transcript_format_spec.json) bir
 * Türkçe Adobe Transcript JSON'u döndürür. Tek segment, birkaç kelime.
 */
function buildSpikeTranscriptJson() {
  const speakerId = uuidv4();
  // Adobe'nin RESMİ örneğiyle aynı stil: noktalama kelimeye BİTİŞİK, hepsi type:"word",
  // ayrı "punctuation" token YOK (örnekteki "world." gibi). Artan zamanlamalar (saniye).
  const words = [
    { confidence: 0.99, duration: 0.6, eos: false, start: 0.0, tags: [], text: "Merhaba,", type: "word" },
    { confidence: 0.98, duration: 0.25, eos: false, start: 0.7, tags: [], text: "bu", type: "word" },
    { confidence: 0.97, duration: 0.5, eos: false, start: 1.0, tags: [], text: "Premiere", type: "word" },
    { confidence: 0.97, duration: 0.5, eos: false, start: 1.55, tags: [], text: "Whisper", type: "word" },
    { confidence: 0.96, duration: 0.7, eos: true, start: 2.1, tags: [], text: "testidir.", type: "word" },
  ];
  const payload = {
    language: "tr-tr",
    segments: [
      {
        duration: 2.8,
        language: "tr-tr",
        speaker: speakerId,
        start: 0.0,
        words,
      },
    ],
    speakers: [{ id: speakerId, name: "Konuşmacı 1" }],
  };
  return JSON.stringify(payload);
}

/** ContentType enum değerini okunaklı etikete çevirir. */
function contentTypeLabel(ct) {
  try {
    const C = ppro.Constants.ContentType;
    if (ct === C.MEDIA) return "MEDIA";
    if (ct === C.SEQUENCE) return "SEQUENCE";
    if (ct === C.ANY) return "ANY";
  } catch (e) {
    // enum erişilemezse ham değeri göster.
  }
  return `bilinmeyen(${ct})`;
}

/**
 * SADECE kullanıcının Project panelinde SEÇTİĞİ öğeyi hedef alır (otomatik bulma YOK).
 * Transkript için geçerli olması için MEDIA klibi olmalı.
 * @returns {Promise<{ok:boolean, clip?:any, name?:string, reason?:string, ctLabel?:string}>}
 */
async function resolveSelectedMediaClip(project) {
  let items = [];
  try {
    const selection = await ppro.ProjectUtils.getSelection(project);
    items = selection ? await selection.getItems() : [];
  } catch (e) {
    return { ok: false, reason: "Seçim okunamadı: " + describeError(e) };
  }

  if (!items || items.length === 0) {
    return { ok: false, reason: "no-selection" };
  }

  // İlk seçili öğeyi değerlendir.
  const clip = ppro.ClipProjectItem.cast(items[0]);
  if (!clip) {
    return { ok: false, reason: "not-clip" }; // bin/klasör vb.
  }
  const ct = await clip.getContentType();
  const ctLabel = contentTypeLabel(ct);
  if (ct !== ppro.Constants.ContentType.MEDIA) {
    return { ok: false, reason: "not-media", name: clip.name, ctLabel };
  }
  return { ok: true, clip, name: clip.name || "(isimsiz)", ctLabel };
}

async function writeNativeTranscriptSpike() {
  if (state.busy) {
    return;
  }
  setOutput("Spike: native transkript yazılıyor… (teşhis modu)", "info");

  try {
    const project = await requireActiveProject();
    if (!project) {
      setOutput("Açık bir proje bulunamadı. Lütfen önce bir proje açın.", "warn");
      return;
    }

    // --- Hedef: SADECE kullanıcının seçtiği klip (otomatik bulma yok) ---
    const sel = await resolveSelectedMediaClip(project);
    if (!sel.ok) {
      let msg;
      if (sel.reason === "no-selection") {
        msg =
          "Project panelinde bir klip SEÇİN, sonra tekrar basın.\n" +
          "Transkripti, SEÇTİĞİNİZ klibe yazacağız (otomatik bulma kaldırıldı).\n\n" +
          "Önemli: SESİ OLAN bir klip seçin (ör. bir .m4a/.wav ya da sesli video).\n" +
          "Sessiz bir video klibi (ör. generated_video….mp4) için transkript bağlanmaz.";
      } else if (sel.reason === "not-clip") {
        msg = "Seçili öğe bir klip değil (bir bin/klasör olabilir). Bir medya klibi seçin.";
      } else if (sel.reason === "not-media") {
        msg =
          `Seçili öğe "${sel.name}" bir MEDIA klibi değil (tip=${sel.ctLabel}).\n` +
          "Transkript yalnızca medya kliplerine yazılır; sekans/bin olmaz.\n" +
          "Project panelinde sesli bir kaynak klip seçin.";
      } else {
        msg = sel.reason || "Hedef çözülemedi.";
      }
      setOutput(msg, "warn");
      return;
    }

    const target = { clip: sel.clip, name: sel.name };
    const diag = [`Yazılacak klip (SİZİN seçiminiz): "${target.name}" · tip=${sel.ctLabel}`];

    // --- JSON → TextSegments ---
    // İKİ varyant var: (a) TextSegments.importFromJSON(json, callback) BOOLEAN döndürür
    // (ayrıştırma başarılı mı? KESİN sinyal), (b) Transcript.importFromJSON(json) sessizce
    // nesne döndürür (boş olsa bile). Önce (a) ile parse başarısını ölçüyoruz.
    const json = buildSpikeTranscriptJson();
    let textSegments = null;
    let parseOk = null;

    try {
      parseOk = ppro.TextSegments.importFromJSON(json, (ts) => {
        textSegments = ts;
      });
      diag.push(
        `TextSegments.importFromJSON → parseOk=${parseOk}; callback ts: ${textSegments ? "geldi" : "gelmedi"}`
      );
    } catch (e) {
      diag.push("TextSegments.importFromJSON HATA: " + describeError(e));
    }

    // Yedek: TranscriptStatic varyantı (callback'siz).
    if (!textSegments) {
      try {
        textSegments = ppro.Transcript.importFromJSON(json);
        diag.push(`Transcript.importFromJSON (yedek): ${textSegments ? "nesne döndü" : "boş"}`);
      } catch (e) {
        diag.push("Transcript.importFromJSON HATA: " + describeError(e));
      }
    }

    if (!textSegments) {
      setOutput(
        ["Transkript JSON'u TextSegments'e çevrilemedi (parse başarısız).", "", "— Teşhis —", ...diag].join("\n"),
        "error"
      );
      return;
    }

    // Yazmadan önceki durum.
    let hadBefore = false;
    try {
      hadBefore = ppro.Transcript.hasTranscript(target.clip);
    } catch (e) {
      // yut
    }
    diag.push(`hasTranscript (önce): ${hadBefore}`);

    // --- Transaction içinde yaz ---
    let ok = false;
    project.lockedAccess(() => {
      ok = project.executeTransaction((compound) => {
        const action = ppro.Transcript.createImportTextSegmentsAction(textSegments, target.clip);
        compound.addAction(action);
      }, "Premiere Whisper: spike transkript yaz");
    });
    diag.push(`executeTransaction döndü: ${ok}`);

    // Yazıldıktan sonraki durum (kısa bir nefes ver).
    await sleep(500);
    let hasAfter = false;
    try {
      hasAfter = ppro.Transcript.hasTranscript(target.clip);
    } catch (e) {
      // yut
    }
    diag.push(`hasTranscript (sonra): ${hasAfter}`);

    // KESİN KANIT: yazdığımız transkripti geri oku (exportToJSON). hasTranscript
    // güvenilmez olabilir; gerçekten veri bağlandıysa burada metnimiz görünür.
    let readback = "";
    let readbackErr = null;
    try {
      readback = await ppro.Transcript.exportToJSON(target.clip);
    } catch (e) {
      readbackErr = describeError(e);
    }
    const landed = !!readback && readback.indexOf("Merhaba") !== -1;
    if (readbackErr) {
      diag.push(`exportToJSON: HATA — ${readbackErr}`);
    } else if (!readback) {
      diag.push("exportToJSON: boş döndü (klipte transkript yok)");
    } else {
      diag.push(`exportToJSON: ${readback.length} karakter döndü; metnimiz var mı: ${landed}`);
      diag.push("exportToJSON ilk 220 krk: " + readback.slice(0, 220));
    }

    const success = landed || (ok && hasAfter);
    if (success) {
      setOutput(
        [
          "✓ SPIKE BAŞARILI — native transkript GERÇEKTEN yazıldı (exportToJSON ile doğrulandı).",
          `Hedef: "${target.name}" (MEDIA klibi)`,
          "",
          "Doğrula: Window > Text > Transcript sekmesini aç ve bu klibi aktif et",
          "(Project panelinde çift tıkla / Source monitöre getir). Şunu görmelisin:",
          "  \"Merhaba, bu Premiere Whisper testidir.\"",
          "",
          "— Teşhis —",
          ...diag,
        ].join("\n"),
        "success"
      );
    } else {
      setOutput(
        [
          "Spike: transkript bağlanmadı (exportToJSON metnimizi geri vermedi).",
          "Yani sorun hedef/ses değil — yazma fiilen gerçekleşmiyor.",
          "",
          "— Teşhis —",
          ...diag,
          "",
          "Sıradaki şüpheliler: importFromJSON'un beklediği farklı bir çağrı biçimi,",
          "ya da klibin önce Premiere tarafından 'analyze' edilmesi gerekliliği.",
        ].join("\n"),
        "error"
      );
    }
  } catch (err) {
    setOutput(`Spike hatası:\n${describeError(err)}`, "error");
  }
}

/* ------------------------------------------------------------------ *
 * Başlatma
 * ------------------------------------------------------------------ */

function init() {
  // Dropdown seçimlerini takip et.
  const modelPicker = document.getElementById("modelPicker");
  if (modelPicker) {
    modelPicker.addEventListener("change", (e) => {
      const v = e && e.target ? e.target.value : null;
      if (v) {
        state.selectedModel = v;
      }
    });
  }

  // Ana akış + yenile.
  const transcribeButton = document.getElementById("transcribeButton");
  if (transcribeButton) {
    transcribeButton.addEventListener("click", runTranscribe);
  }
  const refreshButton = document.getElementById("refreshButton");
  if (refreshButton) {
    refreshButton.addEventListener("click", refreshModels);
  }
  // Model indir/yönet — her zaman erişilebilir (kurulu + indirilebilir modeller).
  const modelDownloadBtn = document.getElementById("modelDownloadBtn");
  if (modelDownloadBtn) {
    modelDownloadBtn.addEventListener("click", () => {
      if (!state.companionConnected) {
        setOutput("Önce companion'a bağlanın (Başlat).", "warn");
        return;
      }
      showModelDownloadPrompt();
    });
  }
  // Gelişmiş özellikleri kur (hassas zamanlama + konuşmacı ayrımı).
  const advancedSetupLink = document.getElementById("advancedSetupLink");
  if (advancedSetupLink) {
    advancedSetupLink.addEventListener("click", () => {
      if (!state.companionConnected) {
        setOutput("Önce companion'a bağlanın (Başlat).", "warn");
        return;
      }
      showAdvancedWizard();
    });
  }

  // Companion başlat/durdur (tek buton; duruma göre davranır).
  const companionToggle = document.getElementById("companionToggle");
  if (companionToggle) {
    companionToggle.addEventListener("click", () => {
      if (state.companionConnected) {
        stopCompanion();
      } else {
        startCompanion();
      }
    });
  }

  // "Konuşmacıları ayır" anahtarı.
  const diarizeToggle = document.getElementById("diarizeToggle");
  if (diarizeToggle) {
    diarizeToggle.addEventListener("change", (e) => {
      state.diarizeEnabled = !!(e && e.target && e.target.checked);
    });
  }

  // Üst sağ ⋯ menüsü: Dışa aktar + görünüm + arama seçenekleri.
  const overflowButton = document.getElementById("overflowButton");
  if (overflowButton) {
    overflowButton.addEventListener("click", (e) => {
      e.stopPropagation();
      openOverflowMenu(overflowButton);
    });
  }

  // Sekmeler: Transcript / Captions.
  const tabT = document.getElementById("tabTranscript");
  if (tabT) {
    tabT.addEventListener("click", () => switchTab("transcript"));
  }
  const tabC = document.getElementById("tabCaptions");
  if (tabC) {
    tabC.addEventListener("click", () => switchTab("captions"));
  }

  // Captions: oluştur + projeye aktar.
  const createCaptionsButton = document.getElementById("createCaptionsButton");
  if (createCaptionsButton) {
    createCaptionsButton.addEventListener("click", createCaptionsFromTranscript);
  }
  const exportCaptionsButton = document.getElementById("exportCaptionsButton");
  if (exportCaptionsButton) {
    exportCaptionsButton.addEventListener("click", exportCaptionsToProject);
  }

  // sp-slider ↔ sp-textfield senkronu.
  wireSliderPair("capMaxLenRange", "capMaxLen", false);
  wireSliderPair("capMinDurRange", "capMinDur", true);
  wireSliderPair("capGapRange", "capGap", false);
  wireSliderPair("wbwPauseRange", "wbwPause", true);
  wireSliderPair("wbwMinDisplayRange", "wbwMinDisplay", true);

  // Mod (segmented radio): Standart / Transkripti koru / Kelime kelime.
  //  - standard   → standart ayarlar (slider'lar + satır) görünür
  //  - keep       → yeniden bölme yok; standart ayarlar gizlenir
  //  - wordbyword → kelime kelime ayarları görünür
  const capModeGroup = document.getElementById("capModeGroup");
  const capSettings = document.getElementById("capSettingsGroup");
  const wbwGroup = document.getElementById("wordByWordGroup");
  const applyCapMode = () => {
    const mode = readRadioGroup("capModeGroup", "standard");
    const wbw = mode === "wordbyword";
    const keep = mode === "keep";
    if (capSettings) {
      capSettings.classList.toggle("is-hidden", wbw || keep);
    }
    if (wbwGroup) {
      wbwGroup.classList.toggle("is-hidden", !wbw);
    }
  };
  if (capModeGroup) {
    capModeGroup.addEventListener("change", applyCapMode);
    // Yedek: bazı UXP sürümlerinde 'change' güvenilmez olabiliyor; tıklamadan sonra
    // (radio durumu oturunca) bir kez daha uygula.
    capModeGroup.addEventListener("click", () => setTimeout(applyCapMode, 0));
  }
  applyCapMode();

  // Arama: caption listesini filtreler.
  const searchInput = document.getElementById("searchInput");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      state.searchQuery = e && e.target ? e.target.value || "" : "";
      renderResults();
    });
  }

  // Durum başlığına tıkla → çubuğu aç/kapat (kapalı = ince tek satır).
  const statusHead = document.getElementById("statusHead");
  if (statusHead) {
    statusHead.addEventListener("click", () => {
      const bar = document.getElementById("statusbar");
      const collapsed = !!(bar && bar.classList.contains("is-collapsed"));
      setStatusCollapsed(!collapsed);
    });
  }

  // Gizli geliştirici kapısı: "Durum" etiketine 2 sn içinde 5 kez tıkla → Debug bölümünü aç.
  const statusLabel = document.getElementById("statusLabel");
  if (statusLabel) {
    let taps = 0;
    let timer = null;
    statusLabel.addEventListener("click", () => {
      taps += 1;
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        taps = 0;
      }, 2000);
      if (taps >= 5) {
        taps = 0;
        const sec = document.getElementById("debugSection");
        if (sec) {
          sec.classList.remove("is-hidden");
        }
      }
    });
  }

  // Debug bölümü içi aç/kapa.
  const debugToggle = document.getElementById("debugToggle");
  if (debugToggle) {
    debugToggle.addEventListener("click", () => {
      const body = document.getElementById("debugBody");
      const caret = document.getElementById("debugCaret");
      if (!body) {
        return;
      }
      const hidden = body.classList.toggle("is-hidden");
      if (caret) {
        caret.textContent = hidden ? "▸" : "▾";
      }
    });
  }

  // Debug butonları.
  const testButton = document.getElementById("testButton");
  if (testButton) {
    testButton.addEventListener("click", testActiveSequence);
  }
  const exportButton = document.getElementById("exportAudioButton");
  if (exportButton) {
    exportButton.addEventListener("click", exportSequenceAudio);
  }
  const captionButton = document.getElementById("importCaptionButton");
  if (captionButton) {
    captionButton.addEventListener("click", importCaptionSrt);
  }
  const spikeButton = document.getElementById("spikeTranscriptButton");
  if (spikeButton) {
    spikeButton.addEventListener("click", writeNativeTranscriptSpike);
  }

  // Başlangıç: boş durum + companion'a bağlan.
  setCompanionConnected(false);
  showEmptyState();
  refreshModels();
}

if (document.readyState === "complete") {
  init();
} else {
  window.addEventListener("load", init);
}
