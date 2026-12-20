/**
 * Spotify 自訂置頂迷你播放器 - Content Script (v1.3.0)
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

    return {
      title,
      artist,
      cover,
      isLiked,
      hasLikeBtn: Boolean(likeBtn),
      isPlaying,
      position,
      duration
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
        gap: 6px;
        flex-shrink: 0;
        min-height: 24px;
      }
      .status-widget {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 8px;
        border-radius: 999px;
        background: rgba(0, 0, 0, 0.46);
        border: 1px solid rgba(255, 255, 255, 0.14);
        backdrop-filter: blur(8px);
        font-size: 10.5px;
        line-height: 1.25;
        color: rgba(255, 255, 255, 0.92);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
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
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .status-weather:hover {
        color: #ffffff;
      }
      .status-timer {
        color: #fde68a;
        font-weight: 600;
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

      /* 窄視窗自動精簡文字避免擠壓 */
      @media (max-width: 390px) {
        .status-date,
        .status-sep.date-sep {
          display: none;
        }
      }
      @media (max-width: 315px) {
        .status-timer,
        .status-sep.timer-sep {
          display: none;
        }
      }

      /* 精簡卡片模式 */
      .app.mode-compact .content {
        padding: 9px 11px;
        justify-content: space-between;
        gap: 6px;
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
        width: 36px;
        height: 36px;
      }
      .app.mode-compact .ctrl-sm {
        width: 28px;
        height: 28px;
      }

      /* 迷你長條模式 */
      .app.mode-bar .content {
        padding: 7px 10px 8px;
        justify-content: center;
        gap: 6px;
      }
      .app.mode-bar .cover-wrap,
      .app.mode-bar .progress-wrap {
        display: none;
      }
      .app.mode-bar .thumb-img {
        display: block;
        width: 38px;
        height: 38px;
      }
      .app.mode-bar .meta-row {
        gap: 8px;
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
        width: 32px;
        height: 32px;
      }
      .app.mode-bar .ctrl-sm {
        width: 26px;
        height: 26px;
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
    if (weatherState.temp !== null) {
      pipElements.weatherText.textContent = `${weatherState.icon} ${cityLabel} ${weatherState.temp}°C`;
      pipElements.weatherText.title = t("weatherTitle");
    } else {
      pipElements.weatherText.textContent = `${weatherState.icon} ${cityLabel} --°C`;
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
