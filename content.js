/**
 * Spotify 自訂置頂迷你播放器 - Content Script (v1.4.0)
 * 新增／強化：
 * 1. 四國語言（繁體中文 / English / 日本語 / 한국어），首次開啟自動跳出語言選擇畫面。
 * 2. 頂部常駐小齒輪（設定）按鈕，可隨時切換語言、立即更新天氣、重置本次播放計時器。
 * 3. 天氣改為固定每 10 分鐘自動排程更新（免 API Key：GeoJS + Open-Meteo）。
 * 4. 自動啟動本次開啟播放器後的累計播放計時器（僅於播放中累加）。
 * 5. 播放條進度改為在 PiP 視窗內進行「每秒本地時間插值」，解決 Spotify 分頁在背景時 Chrome 節流造成 5 秒才跳一次的問題。
 */
(() => {
  if (window.__SPOTIFY_CUSTOM_PIP_LOADED__) return;
  window.__SPOTIFY_CUSTOM_PIP_LOADED__ = true;

  const DEFAULT_SETTINGS = {
    width: 320,
    height: 440,
    mode: "full", // full | compact | bar
    rememberResize: true,
    language: "" // 空字串代表尚未選擇，首次開啟 PiP 時會跳出選擇畫面
  };

  const MODE_DEFAULT_SIZES = {
    full: { width: 320, height: 440 },
    compact: { width: 380, height: 175 },
    bar: { width: 460, height: 116 }
  };

  const WEATHER_CACHE_KEY = "spotifyPipWeatherCache";
  const WEATHER_INTERVAL_MS = 10 * 60 * 1000; // 固定每 10 分鐘自動更新

  let settings = { ...DEFAULT_SETTINGS };
  let pipWindow = null;
  let domSyncTimer = null;
  let pipTickTimer = null;
  let weatherTimer = null;
  let resizeSaveTimer = null;
  let isSeeking = false;
  let isAdjustingVolume = false;
  let lastTrackSignature = "";
  let pipElements = null;
  let settingsPopoverOpen = false;

  // 天氣狀態（保留原始 city/region 以支援即時切換語言顯示）
  let weatherState = { rawCity: "", rawRegion: "", temp: null, icon: "🌡️" };

  // 本地每秒插值播放進度與本次累計播放計時器
  let playbackAnchor = {
    position: 0,
    duration: 0,
    isPlaying: false,
    updatedAt: Date.now()
  };
  let sessionPlayedMs = 0;
  let lastSessionTickAt = Date.now();

  const S = () => window.SPOTIFY_PIP_SELECTORS;
  const Q = (list, root) => window.spotifyPipQuery(list, root);
  const currentLang = () => settings.language || "zh-TW";
  const t = (key) => window.spotifyPipT(currentLang(), key);

  async function loadSettings() {
    try {
      const data = await chrome.storage.local.get("spotifyPipSettings");
      if (data && data.spotifyPipSettings) {
        settings = { ...DEFAULT_SETTINGS, ...data.spotifyPipSettings };
      }
    } catch (_) {}
  }

  async function saveSettings(partial) {
    settings = { ...settings, ...partial };
    try {
      await chrome.storage.local.set({ spotifyPipSettings: settings });
    } catch (_) {}
  }

  function weatherCodeToIcon(code) {
    if (code === 0) return "☀️";
    if (code === 1 || code === 2) return "🌤️";
    if (code === 3) return "☁️";
    if (code === 45 || code === 48) return "🌫️";
    if (code >= 51 && code <= 67) return "🌧️";
    if (code >= 71 && code <= 77) return "❄️";
    if (code >= 80 && code <= 82) return "🌦️";
    if (code >= 95) return "⛈️";
    return "🌡️";
  }

  async function fetchWeatherIfNeeded(force = false) {
    try {
      if (!force) {
        const cached = await chrome.storage.local.get(WEATHER_CACHE_KEY);
        const item = cached && cached[WEATHER_CACHE_KEY];
        if (item && Date.now() - item.updatedAt < WEATHER_INTERVAL_MS) {
          weatherState = item.data;
          renderClockAndWeather();
          return;
        }
      }
    } catch (_) {}

    let lat = 25.033;
    let lon = 121.5654;
    let rawCity = "Taipei";
    let rawRegion = "Taipei City";

    try {
      const geoRes = await fetch("https://get.geojs.io/v1/ip/geo.json");
      if (geoRes.ok) {
        const geo = await geoRes.json();
        const parsedLat = parseFloat(geo.latitude);
        const parsedLon = parseFloat(geo.longitude);
        if (Number.isFinite(parsedLat) && Number.isFinite(parsedLon)) {
          lat = parsedLat;
          lon = parsedLon;
        }
        rawCity = geo.city || rawCity;
        rawRegion = geo.region || rawRegion;
      }
    } catch (_) {}

    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`;
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        const current = json.current || {};
        const temp =
          typeof current.temperature_2m === "number"
            ? Math.round(current.temperature_2m)
            : null;
        const icon = weatherCodeToIcon(current.weather_code);
        weatherState = { rawCity, rawRegion, temp, icon };
        try {
          await chrome.storage.local.set({
            [WEATHER_CACHE_KEY]: { updatedAt: Date.now(), data: weatherState }
          });
        } catch (_) {}
      }
    } catch (_) {
      weatherState = { rawCity, rawRegion, temp: null, icon: "🌡️" };
    }

    renderClockAndWeather();
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const total = Math.floor(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function formatSessionTime(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function parseTimeText(text) {
    if (!text) return 0;
    const parts = text.trim().split(":").map(Number);
    if (parts.some((n) => Number.isNaN(n))) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }

  function upgradeCoverUrl(src) {
    if (!src) return "";
    return src.replace(/ab67616d00004851/, "ab67616d0000b273");
  }

  function parseDocumentTitle() {
    const raw = (document.title || "").trim();
    if (!raw) return null;
    if (/^spotify(\s*[–-]\s*web player.*)?$/i.test(raw)) return null;
    const separators = [" • ", " · ", " - "];
    for (const sep of separators) {
      if (raw.includes(sep)) {
        const idx = raw.indexOf(sep);
        const title = raw.slice(0, idx).trim();
        const artist = raw.slice(idx + sep.length).trim();
        if (title) return { title, artist: artist || "" };
      }
    }
    return null;
  }

  function getMediaSessionInfo() {
    try {
      const meta = navigator.mediaSession && navigator.mediaSession.metadata;
      if (!meta) return null;
      let cover = "";
      if (Array.isArray(meta.artwork) && meta.artwork.length > 0) {
        const sorted = [...meta.artwork].sort((a, b) => {
          const aw = parseInt((a.sizes || "0").split("x")[0], 10) || 0;
          const bw = parseInt((b.sizes || "0").split("x")[0], 10) || 0;
          return bw - aw;
        });
        cover = sorted[0].src || "";
      }
      return {
        title: (meta.title || "").trim(),
        artist: (meta.artist || "").trim(),
        cover
      };
    } catch (_) {
      return null;
    }
  }

  function detectIsLiked(likeBtn) {
    if (!likeBtn) return false;
    const ariaChecked = likeBtn.getAttribute("aria-checked");
    const ariaPressed = likeBtn.getAttribute("aria-pressed");
    if (ariaChecked === "true" || ariaPressed === "true") return true;

    const ariaLabel = (likeBtn.getAttribute("aria-label") || "").toLowerCase();
    if (
      ariaLabel.includes("remove") ||
      ariaLabel.includes("移除") ||
      ariaLabel.includes("unlike") ||
      ariaLabel.includes("取消") ||
      ariaLabel.includes("削除") ||
      ariaLabel.includes("삭제")
    ) {
      return true;
    }

    const svg = likeBtn.querySelector("svg");
    if (svg) {
      const color = getComputedStyle(svg).color || "";
      const fill = getComputedStyle(svg).fill || "";
      if (
        color.includes("29, 185, 84") ||
        color.includes("30, 215, 96") ||
        fill.includes("29, 185, 84") ||
        fill.includes("30, 215, 96")
      ) {
        return true;
      }
    }
    return false;
  }

  function getPlayerState() {
    const titleEl = Q(S().trackTitle);
    const artistEl = Q(S().trackArtist);
    const coverEl = Q(S().coverImage);
    const likeBtn = Q(S().likeButton);
    const playPauseBtn = Q(S().playPauseButton);
    const progressInput = Q(S().progressInput);
    const posEl = Q(S().positionText);
    const durEl = Q(S().durationText);
    const volumeInput = Q(S().volumeInput);
    const muteBtn = Q(S().muteButton);

    const ms = getMediaSessionInfo();
    const dt = parseDocumentTitle();

    const domTitle = titleEl ? titleEl.textContent.trim() : "";
    const domArtist = artistEl ? artistEl.textContent.trim() : "";
    const domCover = coverEl ? upgradeCoverUrl(coverEl.currentSrc || coverEl.src || "") : "";

    const title = domTitle || (ms && ms.title) || (dt && dt.title) || t("notPlaying");
    const artist = domArtist || (ms && ms.artist) || (dt && dt.artist) || "open.spotify.com";
    const cover = domCover || (ms && upgradeCoverUrl(ms.cover)) || "";

    const isLiked = detectIsLiked(likeBtn);

    let isPlaying = false;
    if (playPauseBtn) {
      const label = (playPauseBtn.getAttribute("aria-label") || "").toLowerCase();
      isPlaying =
        label.includes("pause") ||
        label.includes("暫停") ||
        label.includes("一時停止") ||
        label.includes("일시정지");
    } else if (navigator.mediaSession) {
      isPlaying = navigator.mediaSession.playbackState === "playing";
    }

    let position = 0;
    let duration = 0;
    if (progressInput) {
      const val = Number(progressInput.value);
      const max = Number(progressInput.max);
      if (Number.isFinite(val) && Number.isFinite(max) && max > 0) {
        position = max > 10000 ? val / 1000 : val;
        duration = max > 10000 ? max / 1000 : max;
      }
    }
    if (!duration && durEl) duration = parseTimeText(durEl.textContent);
    if (!position && posEl) position = parseTimeText(posEl.textContent);

    let volume = 1;
    let hasVolumeInput = false;
    if (volumeInput) {
      const min = Number(volumeInput.min) || 0;
      const max = Number(volumeInput.max);
      const val = Number(volumeInput.value);
      if (Number.isFinite(val) && Number.isFinite(max) && max > min) {
        volume = Math.max(0, Math.min(1, (val - min) / (max - min)));
        hasVolumeInput = true;
      }
    }

    let isMuted = volume <= 0.001 && hasVolumeInput;
    if (muteBtn) {
      const ml = (muteBtn.getAttribute("aria-label") || "").toLowerCase();
      if (
        ml.includes("unmute") ||
        ml.includes("取消靜音") ||
        ml.includes("ミュート解除") ||
        ml.includes("음소거 해제")
      ) {
        isMuted = true;
      }
    }

    return {
      title,
      artist,
      cover,
      isLiked,
      hasLikeBtn: Boolean(likeBtn),
      isPlaying,
      position,
      duration,
      volume,
      isMuted,
      hasVolumeCtrl: Boolean(hasVolumeInput || muteBtn)
    };
  }

  function clickControl(selectorList) {
    const btn = Q(selectorList);
    if (btn) btn.click();
  }

  function seekToRatio(ratio) {
    const clamped = Math.max(0, Math.min(1, ratio));
    const input = Q(S().progressInput);
    if (input) {
      const max = Number(input.max) || 100;
      const targetValue = clamped * max;
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value"
      )?.set;
      if (nativeSetter) {
        nativeSetter.call(input, String(targetValue));
      } else {
        input.value = String(targetValue);
      }
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    const container = Q(S().progressBarContainer);
    if (container) {
      const rect = container.getBoundingClientRect();
      const clientX = rect.left + rect.width * clamped;
      const clientY = rect.top + rect.height / 2;
      container.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, clientX, clientY })
      );
    }
  }

  function setVolumeRatio(ratio) {
    const clamped = Math.max(0, Math.min(1, ratio));
    const input = Q(S().volumeInput);
    if (input) {
      const min = Number(input.min) || 0;
      const max = Number(input.max);
      const effectiveMax = Number.isFinite(max) && max > min ? max : 1;
      const targetValue = min + clamped * (effectiveMax - min);
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value"
      )?.set;
      if (nativeSetter) {
        nativeSetter.call(input, String(targetValue));
      } else {
        input.value = String(targetValue);
      }
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    const container = Q(S().volumeBarContainer);
    if (container) {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0) {
        const clientX = rect.left + rect.width * clamped;
        const clientY = rect.top + rect.height / 2;
        container.dispatchEvent(
          new MouseEvent("click", { bubbles: true, cancelable: true, clientX, clientY })
        );
      }
    }
  }

  function buildPipStyles() {
    return `
      * {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
        user-select: none;
      }
      html, body {
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #121212;
        color: #ffffff;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft JhengHei", "Noto Sans TC", "Noto Sans JP", "Noto Sans KR", sans-serif;
      }
      .app {
        position: relative;
        width: 100%;
        height: 100%;
        display: flex;
        flex-direction: column;
        background: #121212;
        overflow: hidden;
      }
      .ambient-bg {
        position: absolute;
        inset: -24px;
        background-size: cover;
        background-position: center;
        filter: blur(28px) saturate(1.35) brightness(0.42);
        transform: scale(1.12);
        pointer-events: none;
        z-index: 0;
        transition: background-image 0.35s ease;
      }
      .shade {
        position: absolute;
        inset: 0;
        background: linear-gradient(180deg, rgba(18,18,18,0.28) 0%, rgba(18,18,18,0.82) 72%, rgba(14,14,14,0.96) 100%);
        pointer-events: none;
        z-index: 1;
      }
      .content {
        position: relative;
        z-index: 2;
        width: 100%;
        height: 100%;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 9px 11px 10px;
        gap: 8px;
      }

      /* 頂部列：左側日期時間＋城市溫度＋播放計時，右側模式切換＋設定齒輪 */
      .top-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 4px 6px;
        flex-shrink: 0;
        min-height: 22px;
      }
      .status-widget {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 1px 5px;
        padding: 3px 8px;
        border-radius: 12px;
        background: rgba(0, 0, 0, 0.46);
        border: 1px solid rgba(255, 255, 255, 0.14);
        backdrop-filter: blur(8px);
        font-size: 10.5px;
        line-height: 1.25;
        color: rgba(255, 255, 255, 0.92);
        max-width: 100%;
        min-width: 0;
        font-variant-numeric: tabular-nums;
      }
      .status-date {
        color: rgba(255, 255, 255, 0.72);
      }
      .status-time {
        font-weight: 700;
        color: #ffffff;
      }
      .status-sep {
        color: rgba(255, 255, 255, 0.3);
      }
      .status-weather {
        color: #a7f3c2;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .status-weather:hover {
        color: #ffffff;
      }
      .status-timer {
        color: #fde68a;
        font-weight: 600;
        white-space: nowrap;
        flex-shrink: 0;
      }

      .top-actions {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
      }
      .mode-switch {
        display: flex;
        gap: 3px;
        opacity: 0.75;
        transition: opacity 0.18s ease;
      }
      .app.hovered .mode-switch,
      .mode-switch:hover {
        opacity: 1;
      }
      .mini-chip {
        border: 1px solid rgba(255,255,255,0.24);
        background: rgba(0,0,0,0.48);
        color: #f0f0f0;
        border-radius: 999px;
        padding: 2px 7px;
        font-size: 10px;
        line-height: 1.35;
        cursor: pointer;
        transition: background 0.15s, border-color 0.15s, color 0.15s;
      }
      .mini-chip:hover {
        background: rgba(255,255,255,0.16);
      }
      .mini-chip.active {
        border-color: #1db954;
        background: rgba(29, 185, 84, 0.22);
        color: #4bf088;
        font-weight: 600;
      }
      .gear-btn {
        width: 23px;
        height: 23px;
        border-radius: 50%;
        border: 1px solid rgba(255,255,255,0.24);
        background: rgba(0,0,0,0.48);
        color: #f0f0f0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        font-size: 12px;
        transition: transform 0.2s ease, background 0.15s, border-color 0.15s;
      }
      .gear-btn:hover {
        background: rgba(255,255,255,0.18);
        border-color: #1db954;
        transform: rotate(24deg);
      }

      /* 封面區 */
      .cover-wrap {
        position: relative;
        flex: 1;
        min-height: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .cover-img {
        width: 100%;
        height: 100%;
        max-height: 100%;
        object-fit: cover;
        border-radius: 10px;
        box-shadow: 0 10px 28px rgba(0,0,0,0.48);
        background: #242424;
      }
      .hover-controls {
        position: absolute;
        inset: 0;
        border-radius: 10px;
        background: rgba(0,0,0,0.48);
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 14px;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.18s ease;
      }
      .app.hovered .hover-controls {
        opacity: 1;
        pointer-events: auto;
      }

      .icon-btn {
        border: none;
        background: transparent;
        color: #ffffff;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 50%;
        transition: transform 0.12s ease, background 0.15s ease, color 0.15s ease;
      }
      .icon-btn:hover {
        transform: scale(1.08);
      }
      .icon-btn:active {
        transform: scale(0.95);
      }
      .ctrl-sm {
        width: 34px;
        height: 34px;
        background: rgba(0,0,0,0.38);
      }
      .ctrl-play {
        width: 48px;
        height: 48px;
        background: #1db954;
        color: #0b0b0b;
        box-shadow: 0 6px 18px rgba(29, 185, 84, 0.38);
      }

      /* 底部歌曲資訊＋收藏＋進度條 */
      .info-section {
        display: flex;
        flex-direction: column;
        gap: 6px;
        flex-shrink: 0;
      }
      .meta-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .thumb-img {
        display: none;
        width: 44px;
        height: 44px;
        border-radius: 6px;
        object-fit: cover;
        flex-shrink: 0;
        background: #242424;
        box-shadow: 0 4px 12px rgba(0,0,0,0.4);
      }
      .meta-text {
        min-width: 0;
        flex: 1;
      }
      .title {
        font-size: 15px;
        font-weight: 700;
        line-height: 1.25;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        cursor: pointer;
      }
      .artist {
        font-size: 12px;
        color: rgba(255,255,255,0.78);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 2px;
      }
      .like-btn {
        width: 30px;
        height: 30px;
        flex-shrink: 0;
        color: rgba(255,255,255,0.78);
      }
      .like-btn.liked {
        color: #1db954;
      }

      .progress-wrap {
        display: flex;
        align-items: center;
        gap: 7px;
      }
      .time {
        font-size: 10px;
        color: rgba(255,255,255,0.76);
        font-variant-numeric: tabular-nums;
        min-width: 28px;
      }
      .time.right {
        text-align: right;
      }
      .seek {
        flex: 1;
        -webkit-appearance: none;
        appearance: none;
        height: 4px;
        border-radius: 999px;
        background: rgba(255,255,255,0.24);
        outline: none;
        cursor: pointer;
      }
      .seek::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 11px;
        height: 11px;
        border-radius: 50%;
        background: #ffffff;
        box-shadow: 0 1px 4px rgba(0,0,0,0.45);
      }

      /* 音量控制列 */
      .volume-wrap {
        display: flex;
        align-items: center;
        gap: 6px;
        min-height: 20px;
      }
      .mute-btn {
        width: 22px;
        height: 22px;
        flex-shrink: 0;
        color: rgba(255,255,255,0.82);
      }
      .mute-btn.muted {
        color: #f87171;
      }
      .volume-slider {
        flex: 1;
        min-width: 44px;
        -webkit-appearance: none;
        appearance: none;
        height: 4px;
        border-radius: 999px;
        background: rgba(255,255,255,0.24);
        outline: none;
        cursor: pointer;
      }
      .volume-slider::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: #ffffff;
        box-shadow: 0 1px 4px rgba(0,0,0,0.45);
      }
      .volume-val {
        font-size: 10px;
        color: rgba(255,255,255,0.72);
        font-variant-numeric: tabular-nums;
        min-width: 28px;
        text-align: right;
        flex-shrink: 0;
      }

      .inline-controls {
        display: none;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }

      /* 首次語言選擇覆蓋層 & 齒輪設定彈窗 */
      .overlay {
        position: absolute;
        inset: 0;
        z-index: 20;
        display: none;
        align-items: center;
        justify-content: center;
        background: rgba(12, 12, 12, 0.86);
        backdrop-filter: blur(12px);
        padding: 14px;
      }
      .overlay.open {
        display: flex;
      }
      .dialog {
        width: 100%;
        max-width: 270px;
        background: rgba(28, 28, 28, 0.96);
        border: 1px solid rgba(255,255,255,0.16);
        border-radius: 14px;
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        box-shadow: 0 16px 36px rgba(0,0,0,0.65);
        max-height: 100%;
        overflow-y: auto;
      }
      .dialog h2 {
        font-size: 14px;
        font-weight: 700;
        color: #ffffff;
      }
      .dialog p {
        font-size: 11px;
        color: #b3b3b3;
        line-height: 1.35;
      }
      .lang-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
      }
      .dialog-btn {
        border: 1px solid rgba(255,255,255,0.18);
        background: #242424;
        color: #f5f5f5;
        border-radius: 8px;
        padding: 7px 8px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.15s, border-color 0.15s;
      }
      .dialog-btn:hover {
        background: #303030;
      }
      .dialog-btn.active {
        border-color: #1db954;
        background: rgba(29, 185, 84, 0.22);
        color: #4bf088;
      }
      .dialog-btn.primary {
        background: #1db954;
        border-color: #1db954;
        color: #0b0b0b;
        font-weight: 700;
      }
      .dialog-row {
        display: flex;
        gap: 6px;
      }
      .dialog-row .dialog-btn {
        flex: 1;
        font-size: 11px;
        padding: 6px;
      }

      /* 精簡卡片模式 */
      .app.mode-compact .content {
        padding: 8px 10px;
        justify-content: space-between;
        gap: 5px;
      }
      .app.mode-compact .cover-wrap {
        display: none;
      }
      .app.mode-compact .thumb-img {
        display: block;
      }
      .app.mode-compact .inline-controls {
        display: flex;
      }
      .app.mode-compact .ctrl-play {
        width: 34px;
        height: 34px;
      }
      .app.mode-compact .ctrl-sm {
        width: 26px;
        height: 26px;
      }

      /* 迷你長條模式 */
      .app.mode-bar .content {
        padding: 6px 9px 7px;
        justify-content: space-between;
        gap: 4px;
      }
      .app.mode-bar .cover-wrap,
      .app.mode-bar .progress-wrap {
        display: none;
      }
      .app.mode-bar .thumb-img {
        display: block;
        width: 36px;
        height: 36px;
      }
      .app.mode-bar .meta-row {
        gap: 7px;
      }
      .app.mode-bar .title {
        font-size: 13px;
      }
      .app.mode-bar .artist {
        font-size: 11px;
      }
      .app.mode-bar .inline-controls {
        display: flex;
      }
      .app.mode-bar .ctrl-play {
        width: 30px;
        height: 30px;
      }
      .app.mode-bar .ctrl-sm {
        width: 24px;
        height: 24px;
      }

      /* RWD：窄視窗（保留天氣與累計時間，僅精簡非關鍵文字與間距） */
      @media (max-width: 420px) {
        .status-date,
        .status-sep.date-sep {
          display: none;
        }
        .status-widget {
          font-size: 10px;
          padding: 2px 7px;
        }
      }
      @media (max-width: 340px) {
        .content {
          padding: 6px 8px 7px;
          gap: 5px;
        }
        .weather-city {
          display: none;
        }
        .status-widget {
          font-size: 9.5px;
          padding: 2px 6px;
          gap: 1px 4px;
        }
        .mini-chip {
          padding: 1px 5px;
          font-size: 9.5px;
        }
        .gear-btn {
          width: 21px;
          height: 21px;
        }
        .title {
          font-size: 13px;
        }
        .artist {
          font-size: 11px;
        }
        .meta-row {
          gap: 6px;
        }
        .thumb-img {
          width: 36px;
          height: 36px;
        }
        .like-btn {
          width: 26px;
          height: 26px;
        }
      }
      @media (max-width: 260px) {
        .content {
          padding: 5px 6px 6px;
          gap: 4px;
        }
        .top-bar {
          gap: 3px;
        }
        .status-widget {
          font-size: 9px;
          padding: 2px 5px;
          gap: 1px 3px;
        }
        .volume-val {
          display: none;
        }
        .inline-controls {
          gap: 2px;
        }
        .ctrl-play,
        .app.mode-compact .ctrl-play,
        .app.mode-bar .ctrl-play {
          width: 28px;
          height: 28px;
        }
        .ctrl-sm,
        .app.mode-compact .ctrl-sm,
        .app.mode-bar .ctrl-sm {
          width: 22px;
          height: 22px;
        }
        .thumb-img,
        .app.mode-bar .thumb-img {
          width: 30px;
          height: 30px;
        }
      }

      /* RWD：視窗高度自動調整（即使未切換模式按鈕也會自動排版） */
      @media (max-height: 240px) {
        .content {
          padding: 6px 9px;
          gap: 4px;
          justify-content: space-between;
        }
        .cover-wrap {
          display: none;
        }
        .thumb-img {
          display: block;
          width: 38px;
          height: 38px;
        }
        .inline-controls {
          display: flex;
        }
        .ctrl-play {
          width: 32px;
          height: 32px;
        }
        .ctrl-sm {
          width: 24px;
          height: 24px;
        }
        .info-section {
          gap: 4px;
        }
      }
      @media (max-height: 155px) {
        .content {
          padding: 5px 8px;
          gap: 3px;
        }
        .progress-wrap {
          display: none;
        }
        .status-widget {
          font-size: 9.5px;
          padding: 2px 6px;
        }
        .thumb-img,
        .app.mode-bar .thumb-img {
          width: 32px;
          height: 32px;
        }
        .title {
          font-size: 12.5px;
        }
        .artist {
          font-size: 10.5px;
        }
        .volume-wrap {
          min-height: 16px;
          gap: 5px;
        }
        .mute-btn {
          width: 19px;
          height: 19px;
        }
      }
      @media (max-height: 118px) {
        .content {
          padding: 4px 7px;
          gap: 2px;
        }
        .artist {
          display: none;
        }
        .top-bar {
          min-height: 18px;
        }
        .status-widget {
          font-size: 9px;
          padding: 1px 5px;
        }
        .mini-chip {
          padding: 1px 4px;
          font-size: 9px;
        }
        .gear-btn {
          width: 18px;
          height: 18px;
        }
        .thumb-img,
        .app.mode-bar .thumb-img {
          width: 26px;
          height: 26px;
        }
        .title {
          font-size: 12px;
        }
        .ctrl-play,
        .app.mode-compact .ctrl-play,
        .app.mode-bar .ctrl-play {
          width: 26px;
          height: 26px;
        }
        .ctrl-sm,
        .app.mode-compact .ctrl-sm,
        .app.mode-bar .ctrl-sm {
          width: 21px;
          height: 21px;
        }
        .like-btn {
          width: 22px;
          height: 22px;
        }
      }
    `;
  }

  function svgPlay() {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11-6.86a1 1 0 0 0 0-1.7l-11-6.86A1 1 0 0 0 8 5.14z"/></svg>`;
  }
  function svgPause() {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
  }
  function svgPrev() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h2v14H6V5zm3.5 7 9.5 7V5l-9.5 7z"/></svg>`;
  }
  function svgNext() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M16 5h2v14h-2V5zM5 19l9.5-7L5 5v14z"/></svg>`;
  }
  function svgLiked() {
    return `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.15 14.2L6.9 12.25l1.4-1.4 2.55 2.53 5.25-5.25 1.4 1.41-6.65 6.66z"/></svg>`;
  }
  function svgAdd() {
    return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>`;
  }
  function svgGear() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
  }

  function svgVolHigh() {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
  }
  function svgVolLow() {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;
  }
  function svgVolMute() {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
  }

  function renderVolumeUI(volume, isMuted, hasCtrl = true) {
    if (!pipElements || !pipElements.volumeSlider) return;
    const displayRatio = isMuted ? 0 : Math.max(0, Math.min(1, volume));
    const pct = Math.round(displayRatio * 100);
    pipElements.volumeSlider.value = String(pct);
    pipElements.volumeSlider.style.background = `linear-gradient(90deg, #1db954 ${pct}%, rgba(255,255,255,0.24) ${pct}%)`;
    pipElements.volumeSlider.title = `${t("volume")}: ${pct}%`;
    pipElements.volumeVal.textContent = `${pct}%`;

    pipElements.muteBtn.classList.toggle("muted", isMuted);
    if (isMuted || displayRatio <= 0.001) {
      pipElements.muteBtn.innerHTML = svgVolMute();
      pipElements.muteBtn.title = t("unmute");
    } else if (displayRatio < 0.5) {
      pipElements.muteBtn.innerHTML = svgVolLow();
      pipElements.muteBtn.title = t("mute");
    } else {
      pipElements.muteBtn.innerHTML = svgVolHigh();
      pipElements.muteBtn.title = t("mute");
    }

    const wrap = pipElements.volumeWrap;
    if (wrap) {
      wrap.style.opacity = hasCtrl ? "1" : "0.45";
    }
  }

  function applyLanguageToPip() {
    if (!pipElements) return;
    const lang = currentLang();

    pipElements.modeChips.forEach((chip) => {
      if (chip.dataset.mode === "full") chip.textContent = t("modeFull");
      if (chip.dataset.mode === "compact") chip.textContent = t("modeCompact");
      if (chip.dataset.mode === "bar") chip.textContent = t("modeBar");
    });

    pipElements.gearBtn.title = t("settingsTitle");
    pipElements.title.title = t("clickFocus");
    pipElements.timerText.title = t("timerTitle");

    pipElements.prevBtns.forEach((b) => { b.title = t("prev"); });
    pipElements.nextBtns.forEach((b) => { b.title = t("next"); });

    pipElements.settingsTitle.textContent = t("settingsTitle");
    pipElements.settingsLangLabel.textContent = t("langLabel");
    pipElements.btnRefreshWeather.textContent = t("refreshWeatherNow");
    pipElements.btnResetTimer.textContent = t("resetTimer");
    pipElements.btnSettingsDone.textContent = t("done");

    pipElements.langBtns.forEach((b) => {
      b.classList.toggle("active", b.dataset.lang === lang);
    });

    renderClockAndWeather();
    updateLauncherButton();
  }

  function renderClockAndWeather() {
    if (!pipWindow || pipWindow.closed || !pipElements) return;
    const lang = currentLang();
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const weekdays = window.spotifyPipT(lang, "weekdays");
    const wd = Array.isArray(weekdays) ? weekdays[now.getDay()] : "";
    const hh = String(now.getHours()).padStart(2, "0");
    const min = String(now.getMinutes()).padStart(2, "0");

    pipElements.dateText.textContent = `${mm}/${dd} (${wd})`;
    pipElements.timeText.textContent = `${hh}:${min}`;

    const cityLabel = window.spotifyPipFormatCity(weatherState.rawCity, weatherState.rawRegion, lang);
    const safeCity = cityLabel.replace(/[<>&"']/g, "");
    if (weatherState.temp !== null) {
      pipElements.weatherText.innerHTML = `${weatherState.icon} <span class="weather-city">${safeCity} </span>${weatherState.temp}°C`;
      pipElements.weatherText.title = t("weatherTitle");
    } else {
      pipElements.weatherText.innerHTML = `${weatherState.icon} <span class="weather-city">${safeCity} </span>--°C`;
      pipElements.weatherText.title = t("weatherFail");
    }

    pipElements.timerText.textContent = `⏱ ${formatSessionTime(sessionPlayedMs)}`;
  }

  function renderSmoothProgress() {
    if (!pipWindow || pipWindow.closed || !pipElements || isSeeking) return;
    const now = Date.now();
    const deltaMs = Math.max(0, now - lastSessionTickAt);
    lastSessionTickAt = now;

    if (playbackAnchor.isPlaying) {
      sessionPlayedMs += deltaMs;
    }

    let livePos = playbackAnchor.position;
    if (playbackAnchor.isPlaying && playbackAnchor.duration > 0) {
      const elapsedSec = (now - playbackAnchor.updatedAt) / 1000;
      livePos = Math.min(playbackAnchor.duration, playbackAnchor.position + elapsedSec);
    }

    const ratio =
      playbackAnchor.duration > 0
        ? Math.min(100, (livePos / playbackAnchor.duration) * 100)
        : 0;
    pipElements.seek.value = String(ratio);
    pipElements.seek.style.background = `linear-gradient(90deg, #1db954 ${ratio}%, rgba(255,255,255,0.24) ${ratio}%)`;
    pipElements.posTime.textContent = formatTime(livePos);
    pipElements.durTime.textContent = formatTime(playbackAnchor.duration);

    renderClockAndWeather();
  }

  function applyModeToPip(mode, tryResize = false) {
    if (!pipElements) return;
    pipElements.app.classList.remove("mode-full", "mode-compact", "mode-bar");
    pipElements.app.classList.add(`mode-${mode}`);
    pipElements.modeChips.forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.mode === mode);
    });

    if (tryResize && pipWindow && !pipWindow.closed) {
      const preset = MODE_DEFAULT_SIZES[mode];
      if (preset) {
        try {
          pipWindow.resizeTo(preset.width, preset.height);
        } catch (_) {}
      }
    }
  }

  function syncFromSpotifyDOM() {
    if (!pipWindow || pipWindow.closed || !pipElements) return;
    const state = getPlayerState();
    const now = Date.now();

    const sig = `${state.title}|${state.artist}|${state.cover}`;
    if (sig !== lastTrackSignature) {
      lastTrackSignature = sig;
      pipElements.title.textContent = state.title;
      pipElements.artist.textContent = state.artist;

      if (state.cover) {
        pipElements.cover.src = state.cover;
        pipElements.cover.style.display = "block";
        pipElements.thumb.src = state.cover;
        pipElements.thumb.style.visibility = "visible";
        pipElements.ambientBg.style.backgroundImage = `url("${state.cover}")`;
      } else {
        pipElements.cover.removeAttribute("src");
        pipElements.cover.style.display = "none";
        pipElements.thumb.removeAttribute("src");
        pipElements.thumb.style.visibility = "hidden";
        pipElements.ambientBg.style.backgroundImage = "none";
      }
    }

    const playHtml = state.isPlaying ? svgPause() : svgPlay();
    pipElements.playBtns.forEach((btn) => {
      btn.innerHTML = playHtml;
      btn.title = state.isPlaying ? t("pause") : t("play");
    });

    pipElements.likeBtn.classList.toggle("liked", state.isLiked);
    pipElements.likeBtn.innerHTML = state.isLiked ? svgLiked() : svgAdd();
    pipElements.likeBtn.title = state.isLiked ? t("likeRemove") : t("likeAdd");
    pipElements.likeBtn.style.opacity = state.hasLikeBtn ? "1" : "0.4";

    if (!isAdjustingVolume) {
      renderVolumeUI(state.volume, state.isMuted, state.hasVolumeCtrl);
    }

    // 更新本地插值錨點：當播放狀態改變、總長改變、或實際進度誤差大於 1.5 秒時重新校正
    const expectedPos = playbackAnchor.isPlaying
      ? playbackAnchor.position + (now - playbackAnchor.updatedAt) / 1000
      : playbackAnchor.position;

    if (
      state.isPlaying !== playbackAnchor.isPlaying ||
      Math.abs(state.duration - playbackAnchor.duration) > 0.5 ||
      Math.abs(state.position - expectedPos) > 1.5 ||
      !state.isPlaying
    ) {
      playbackAnchor = {
        position: state.position,
        duration: state.duration,
        isPlaying: state.isPlaying,
        updatedAt: now
      };
    }
  }

  function buildPipDOM(win) {
    const doc = win.document;
    doc.title = "Spotify Miniplayer";

    const style = doc.createElement("style");
    style.textContent = buildPipStyles();
    doc.head.appendChild(style);

    const app = doc.createElement("div");
    app.className = `app mode-${settings.mode}`;
    app.innerHTML = `
      <div class="ambient-bg"></div>
      <div class="shade"></div>
      <div class="content">
        <div class="top-bar">
          <div class="status-widget">
            <span class="status-date">--/--</span>
            <span class="status-sep date-sep"></span>
            <span class="status-time">--:--</span>
            <span class="status-sep">·</span>
            <span class="status-weather">🌡️ --°C</span>
            <span class="status-sep timer-sep">·</span>
            <span class="status-timer">⏱ 00:00</span>
          </div>
          <div class="top-actions">
            <div class="mode-switch">
              <button type="button" class="mini-chip" data-mode="full">封面</button>
              <button type="button" class="mini-chip" data-mode="compact">精簡</button>
              <button type="button" class="mini-chip" data-mode="bar">長條</button>
            </div>
            <button type="button" class="gear-btn" title="Settings">${svgGear()}</button>
          </div>
        </div>

        <div class="cover-wrap">
          <img class="cover-img" alt="Album Cover" />
          <div class="hover-controls">
            <button type="button" class="icon-btn ctrl-sm btn-prev">${svgPrev()}</button>
            <button type="button" class="icon-btn ctrl-play btn-play">${svgPlay()}</button>
            <button type="button" class="icon-btn ctrl-sm btn-next">${svgNext()}</button>
          </div>
        </div>

        <div class="info-section">
          <div class="meta-row">
            <img class="thumb-img" alt="Cover" />
            <div class="meta-text">
              <div class="title">—</div>
              <div class="artist">open.spotify.com</div>
            </div>
            <div class="inline-controls">
              <button type="button" class="icon-btn ctrl-sm btn-prev">${svgPrev()}</button>
              <button type="button" class="icon-btn ctrl-play btn-play">${svgPlay()}</button>
              <button type="button" class="icon-btn ctrl-sm btn-next">${svgNext()}</button>
            </div>
            <button type="button" class="icon-btn like-btn">${svgAdd()}</button>
          </div>

          <div class="progress-wrap">
            <span class="time pos-time">0:00</span>
            <input class="seek" type="range" min="0" max="100" step="0.1" value="0" />
            <span class="time right dur-time">0:00</span>
          </div>

          <div class="volume-wrap">
            <button type="button" class="icon-btn mute-btn" title="Mute">${svgVolHigh()}</button>
            <input class="volume-slider" type="range" min="0" max="100" step="1" value="100" />
            <span class="volume-val">100%</span>
          </div>
        </div>
      </div>

      <!-- 首次開啟語言選擇覆蓋層 -->
      <div class="overlay first-lang-overlay">
        <div class="dialog">
          <h2>Language / 選擇語言</h2>
          <p>Choose your language. You can change it anytime via the gear icon (⚙️).</p>
          <div class="lang-grid">
            <button type="button" class="dialog-btn first-lang-btn" data-lang="zh-TW">繁體中文</button>
            <button type="button" class="dialog-btn first-lang-btn" data-lang="en">English</button>
            <button type="button" class="dialog-btn first-lang-btn" data-lang="ja">日本語</button>
            <button type="button" class="dialog-btn first-lang-btn" data-lang="ko">한국어</button>
          </div>
        </div>
      </div>

      <!-- 齒輪設定覆蓋層 -->
      <div class="overlay settings-overlay">
        <div class="dialog">
          <h2 class="settings-title">設定</h2>
          <p class="settings-lang-label">介面語言</p>
          <div class="lang-grid">
            <button type="button" class="dialog-btn lang-btn" data-lang="zh-TW">繁體中文</button>
            <button type="button" class="dialog-btn lang-btn" data-lang="en">English</button>
            <button type="button" class="dialog-btn lang-btn" data-lang="ja">日本語</button>
            <button type="button" class="dialog-btn lang-btn" data-lang="ko">한국어</button>
          </div>
          <div class="dialog-row">
            <button type="button" class="dialog-btn btn-refresh-weather">立即更新天氣</button>
            <button type="button" class="dialog-btn btn-reset-timer">重置播放計時</button>
          </div>
          <button type="button" class="dialog-btn primary btn-settings-done">完成</button>
        </div>
      </div>
    `;

    doc.body.innerHTML = "";
    doc.body.appendChild(app);

    app.addEventListener("mouseenter", () => app.classList.add("hovered"));
    app.addEventListener("mouseleave", () => app.classList.remove("hovered"));

    const firstLangOverlay = app.querySelector(".first-lang-overlay");
    const settingsOverlay = app.querySelector(".settings-overlay");

    if (!settings.language) {
      firstLangOverlay.classList.add("open");
    }

    app.querySelectorAll(".first-lang-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await saveSettings({ language: btn.dataset.lang });
        firstLangOverlay.classList.remove("open");
        lastTrackSignature = "";
        applyLanguageToPip();
        syncFromSpotifyDOM();
      });
    });

    const gearBtn = app.querySelector(".gear-btn");
    gearBtn.addEventListener("click", () => {
      settingsPopoverOpen = !settingsPopoverOpen;
      settingsOverlay.classList.toggle("open", settingsPopoverOpen);
    });

    app.querySelector(".btn-settings-done").addEventListener("click", () => {
      settingsPopoverOpen = false;
      settingsOverlay.classList.remove("open");
    });

    app.querySelectorAll(".lang-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await saveSettings({ language: btn.dataset.lang });
        lastTrackSignature = "";
        applyLanguageToPip();
        syncFromSpotifyDOM();
      });
    });

    app.querySelector(".btn-refresh-weather").addEventListener("click", () => {
      weatherText.textContent = `↻ ${t("refreshing")}`;
      fetchWeatherIfNeeded(true);
    });

    app.querySelector(".btn-reset-timer").addEventListener("click", () => {
      sessionPlayedMs = 0;
      lastSessionTickAt = Date.now();
      renderClockAndWeather();
    });

    const modeChips = Array.from(app.querySelectorAll(".mini-chip"));
    modeChips.forEach((chip) => {
      chip.addEventListener("click", async () => {
        const mode = chip.dataset.mode;
        await saveSettings({ mode });
        applyModeToPip(mode, true);
      });
    });

    const weatherText = app.querySelector(".status-weather");
    weatherText.addEventListener("click", () => {
      weatherText.textContent = `↻ ${t("refreshing")}`;
      fetchWeatherIfNeeded(true);
    });

    app.querySelectorAll(".btn-play").forEach((btn) => {
      btn.addEventListener("click", () => {
        clickControl(S().playPauseButton);
        setTimeout(() => { syncFromSpotifyDOM(); renderSmoothProgress(); }, 120);
      });
    });
    app.querySelectorAll(".btn-prev").forEach((btn) => {
      btn.addEventListener("click", () => {
        clickControl(S().prevButton);
        setTimeout(() => { syncFromSpotifyDOM(); renderSmoothProgress(); }, 220);
      });
    });
    app.querySelectorAll(".btn-next").forEach((btn) => {
      btn.addEventListener("click", () => {
        clickControl(S().nextButton);
        setTimeout(() => { syncFromSpotifyDOM(); renderSmoothProgress(); }, 220);
      });
    });

    const likeBtn = app.querySelector(".like-btn");
    likeBtn.addEventListener("click", () => {
      clickControl(S().likeButton);
      setTimeout(syncFromSpotifyDOM, 180);
    });

    const titleEl = app.querySelector(".title");
    titleEl.addEventListener("click", () => window.focus());

    const seek = app.querySelector(".seek");
    seek.addEventListener("pointerdown", () => { isSeeking = true; });
    seek.addEventListener("input", () => {
      const val = Number(seek.value);
      seek.style.background = `linear-gradient(90deg, #1db954 ${val}%, rgba(255,255,255,0.24) ${val}%)`;
      if (playbackAnchor.duration > 0) {
        pipElements.posTime.textContent = formatTime((val / 100) * playbackAnchor.duration);
      }
    });
    const finishSeek = () => {
      if (!isSeeking) return;
      isSeeking = false;
      const ratio = Number(seek.value) / 100;
      seekToRatio(ratio);
      if (playbackAnchor.duration > 0) {
        playbackAnchor.position = ratio * playbackAnchor.duration;
        playbackAnchor.updatedAt = Date.now();
      }
      setTimeout(() => { syncFromSpotifyDOM(); renderSmoothProgress(); }, 150);
    };
    seek.addEventListener("pointerup", finishSeek);
    seek.addEventListener("change", finishSeek);

    const volumeWrap = app.querySelector(".volume-wrap");
    const muteBtn = app.querySelector(".mute-btn");
    const volumeSlider = app.querySelector(".volume-slider");
    const volumeVal = app.querySelector(".volume-val");

    muteBtn.addEventListener("click", () => {
      clickControl(S().muteButton);
      setTimeout(syncFromSpotifyDOM, 120);
    });

    volumeSlider.addEventListener("pointerdown", () => { isAdjustingVolume = true; });
    volumeSlider.addEventListener("input", () => {
      const pct = Math.max(0, Math.min(100, Number(volumeSlider.value)));
      setVolumeRatio(pct / 100);
      renderVolumeUI(pct / 100, pct === 0, true);
    });
    const finishVolume = () => {
      if (!isAdjustingVolume) return;
      isAdjustingVolume = false;
      const pct = Math.max(0, Math.min(100, Number(volumeSlider.value)));
      setVolumeRatio(pct / 100);
      setTimeout(syncFromSpotifyDOM, 120);
    };
    volumeSlider.addEventListener("pointerup", finishVolume);
    volumeSlider.addEventListener("change", finishVolume);

    volumeWrap.addEventListener("wheel", (e) => {
      e.preventDefault();
      const cur = Number(volumeSlider.value) || 0;
      const step = e.deltaY < 0 ? 5 : -5;
      const next = Math.max(0, Math.min(100, cur + step));
      setVolumeRatio(next / 100);
      renderVolumeUI(next / 100, next === 0, true);
    }, { passive: false });

    pipElements = {
      app,
      ambientBg: app.querySelector(".ambient-bg"),
      cover: app.querySelector(".cover-img"),
      thumb: app.querySelector(".thumb-img"),
      title: titleEl,
      artist: app.querySelector(".artist"),
      likeBtn,
      playBtns: Array.from(app.querySelectorAll(".btn-play")),
      prevBtns: Array.from(app.querySelectorAll(".btn-prev")),
      nextBtns: Array.from(app.querySelectorAll(".btn-next")),
      seek,
      posTime: app.querySelector(".pos-time"),
      durTime: app.querySelector(".dur-time"),
      volumeWrap,
      muteBtn,
      volumeSlider,
      volumeVal,
      modeChips,
      gearBtn,
      dateText: app.querySelector(".status-date"),
      timeText: app.querySelector(".status-time"),
      weatherText,
      timerText: app.querySelector(".status-timer"),
      langBtns: Array.from(app.querySelectorAll(".lang-btn")),
      settingsTitle: app.querySelector(".settings-title"),
      settingsLangLabel: app.querySelector(".settings-lang-label"),
      btnRefreshWeather: app.querySelector(".btn-refresh-weather"),
      btnResetTimer: app.querySelector(".btn-reset-timer"),
      btnSettingsDone: app.querySelector(".btn-settings-done")
    };

    applyModeToPip(settings.mode, false);
    applyLanguageToPip();
  }

  async function openPip() {
    if (!("documentPictureInPicture" in window)) {
      alert(t("statusUnsupported"));
      return { ok: false, unsupported: true };
    }

    await loadSettings();

    if (pipWindow && !pipWindow.closed) {
      pipWindow.close();
      return { ok: true, open: false };
    }

    const win = await window.documentPictureInPicture.requestWindow({
      width: settings.width,
      height: settings.height
    });

    pipWindow = win;
    lastTrackSignature = "";
    settingsPopoverOpen = false;
    sessionPlayedMs = 0;
    lastSessionTickAt = Date.now();

    buildPipDOM(win);
    syncFromSpotifyDOM();
    renderSmoothProgress();
    fetchWeatherIfNeeded(false);

    win.addEventListener("resize", () => {
      if (!settings.rememberResize) return;
      clearTimeout(resizeSaveTimer);
      resizeSaveTimer = setTimeout(() => {
        if (!win.closed) {
          saveSettings({
            width: Math.round(win.outerWidth || win.innerWidth),
            height: Math.round(win.outerHeight || win.innerHeight)
          });
        }
      }, 300);
    });

    win.addEventListener("pagehide", () => {
      clearInterval(domSyncTimer);
      if (pipTickTimer) clearInterval(pipTickTimer);
      clearInterval(weatherTimer);
      domSyncTimer = null;
      pipTickTimer = null;
      weatherTimer = null;
      pipWindow = null;
      pipElements = null;
      updateLauncherButton();
    });

    // DOM 狀態同步（每 1 秒校正）
    clearInterval(domSyncTimer);
    domSyncTimer = setInterval(syncFromSpotifyDOM, 1000);

    // 播放進度條與計時器在 PiP 視窗本身每秒平滑更新（不受背景分頁節流影響）
    if (pipTickTimer) clearInterval(pipTickTimer);
    pipTickTimer = win.setInterval(renderSmoothProgress, 500);

    // 天氣排程固定每 10 分鐘自動更新
    clearInterval(weatherTimer);
    weatherTimer = setInterval(() => fetchWeatherIfNeeded(true), WEATHER_INTERVAL_MS);

    updateLauncherButton();
    return { ok: true, open: true };
  }

  function updateLauncherButton() {
    const btn = document.getElementById("spotify-custom-pip-launcher");
    if (!btn) return;
    const isOpen = Boolean(pipWindow && !pipWindow.closed);
    btn.textContent = isOpen ? t("launcherClose") : t("launcherOpen");
    btn.style.background = isOpen ? "#2a2a2a" : "#1db954";
    btn.style.color = isOpen ? "#1db954" : "#0b0b0b";
    btn.style.borderColor = "#1db954";
  }

  function injectLauncherButton() {
    if (document.getElementById("spotify-custom-pip-launcher")) return;
    const btn = document.createElement("button");
    btn.id = "spotify-custom-pip-launcher";
    btn.type = "button";
    Object.assign(btn.style, {
      position: "fixed",
      right: "18px",
      bottom: "94px",
      zIndex: "99999",
      padding: "7px 14px",
      borderRadius: "999px",
      border: "1px solid #1db954",
      background: "#1db954",
      color: "#0b0b0b",
      fontSize: "12px",
      fontWeight: "700",
      cursor: "pointer",
      boxShadow: "0 6px 18px rgba(0,0,0,0.45)",
      fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft JhengHei', sans-serif",
      transition: "transform 0.12s ease, opacity 0.15s ease"
    });
    btn.addEventListener("mouseenter", () => { btn.style.transform = "scale(1.04)"; });
    btn.addEventListener("mouseleave", () => { btn.style.transform = "scale(1)"; });
    btn.addEventListener("click", () => {
      openPip().catch((err) => {
        console.warn("[Spotify Custom PiP] 無法開啟視窗：", err);
      });
    });

    document.body.appendChild(btn);
    updateLauncherButton();
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === "PIP_GET_STATUS") {
      sendResponse({
        ok: true,
        supported: "documentPictureInPicture" in window,
        open: Boolean(pipWindow && !pipWindow.closed)
      });
      return true;
    }

    if (msg.type === "PIP_APPLY_SETTINGS") {
      if (msg.settings) {
        saveSettings(msg.settings).then(() => {
          applyModeToPip(settings.mode, true);
          applyLanguageToPip();
          syncFromSpotifyDOM();
          sendResponse({ ok: true });
        });
        return true;
      }
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === "PIP_TOGGLE") {
      if (pipWindow && !pipWindow.closed) {
        pipWindow.close();
        sendResponse({ ok: true, open: false });
        return true;
      }
      if (msg.settings) saveSettings(msg.settings);
      openPip()
        .then((res) => sendResponse(res))
        .catch(() => sendResponse({ ok: false, needGesture: true }));
      return true;
    }
  });

  loadSettings().then(() => {
    injectLauncherButton();
    const observer = new MutationObserver(() => {
      if (!document.getElementById("spotify-custom-pip-launcher")) {
        injectLauncherButton();
      }
    });
    observer.observe(document.body, { childList: true, subtree: false });
  });
})();
