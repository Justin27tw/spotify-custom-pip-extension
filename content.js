/**
 * Spotify 自訂置頂迷你播放器 - Content Script (v1.2.0)
 * 新增功能：
 * - 播放器旁新增精簡的「即時日期時間＋所在城市溫度」顯示區塊（免 API Key）。
 * - 透過 GeoJS IP 定位取得目前城市（失敗則備援台北），再以 Open-Meteo 取得即時氣溫與天氣圖示，快取 15 分鐘。
 */
(() => {
  if (window.__SPOTIFY_CUSTOM_PIP_LOADED__) return;
  window.__SPOTIFY_CUSTOM_PIP_LOADED__ = true;

  const DEFAULT_SETTINGS = {
    width: 300,
    height: 410,
    mode: "full", // full | compact | bar
    rememberResize: true
  };

  const MODE_DEFAULT_SIZES = {
    full: { width: 300, height: 424 },
    compact: { width: 360, height: 170 },
    bar: { width: 440, height: 112 }
  };

  const WEATHER_CACHE_KEY = "spotifyPipWeatherCache";
  const WEATHER_TTL_MS = 15 * 60 * 1000;
  const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"];

  let settings = { ...DEFAULT_SETTINGS };
  let pipWindow = null;
  let syncTimer = null;
  let clockTimer = null;
  let weatherTimer = null;
  let resizeSaveTimer = null;
  let isSeeking = false;
  let lastTrackSignature = "";
  let pipElements = null;
  let weatherState = { city: "定位中", temp: null, icon: "🌡️" };

  const S = () => window.SPOTIFY_PIP_SELECTORS;
  const Q = (list, root) => window.spotifyPipQuery(list, root);

  async function loadSettings() {
    try {
      const data = await chrome.storage.local.get("spotifyPipSettings");
      if (data && data.spotifyPipSettings) {
        settings = { ...DEFAULT_SETTINGS, ...data.spotifyPipSettings };
      }
    } catch (_) {
      // 忽略 storage 讀取失敗
    }
  }

  async function saveSettings(partial) {
    settings = { ...settings, ...partial };
    try {
      await chrome.storage.local.set({ spotifyPipSettings: settings });
    } catch (_) {
      // 忽略 storage 寫入失敗
    }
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

  function formatCityName(rawCity, region) {
    const cityMap = {
      Taipei: "台北",
      "Taipei City": "台北",
      "New Taipei": "新北",
      "New Taipei City": "新北",
      Taoyuan: "桃園",
      Taichung: "台中",
      Tainan: "台南",
      Kaohsiung: "高雄",
      Hsinchu: "新竹",
      Keelung: "基隆",
      Chiayi: "嘉義",
      Hualien: "花蓮",
      Yilan: "宜蘭",
      Tokyo: "東京",
      Osaka: "大阪",
      Seoul: "首爾"
    };
    const key = (rawCity || "").trim();
    if (cityMap[key]) return cityMap[key];
    const rKey = (region || "").trim();
    if (cityMap[rKey]) return cityMap[rKey];
    return key || rKey || "台北";
  }

  async function fetchWeatherIfNeeded(force = false) {
    try {
      if (!force) {
        const cached = await chrome.storage.local.get(WEATHER_CACHE_KEY);
        const item = cached && cached[WEATHER_CACHE_KEY];
        if (item && Date.now() - item.updatedAt < WEATHER_TTL_MS) {
          weatherState = item.data;
          renderClockAndWeather();
          return;
        }
      }
    } catch (_) {
      // 忽略快取讀取失敗
    }

    let lat = 25.033;
    let lon = 121.5654;
    let city = "台北";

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
        city = formatCityName(geo.city, geo.region);
      }
    } catch (_) {
      // 若 IP 定位失敗則備援台北市座標
    }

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
        weatherState = { city, temp, icon };
        try {
          await chrome.storage.local.set({
            [WEATHER_CACHE_KEY]: { updatedAt: Date.now(), data: weatherState }
          });
        } catch (_) {
          // 忽略寫入快取失敗
        }
      }
    } catch (_) {
      weatherState = { city, temp: null, icon: "🌡️" };
    }

    renderClockAndWeather();
  }

  function renderClockAndWeather() {
    if (!pipWindow || pipWindow.closed || !pipElements) return;
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const wd = WEEKDAYS_ZH[now.getDay()];
    const hh = String(now.getHours()).padStart(2, "0");
    const min = String(now.getMinutes()).padStart(2, "0");

    pipElements.dateText.textContent = `${mm}/${dd} (${wd})`;
    pipElements.timeText.textContent = `${hh}:${min}`;

    if (weatherState.temp !== null) {
      pipElements.weatherText.textContent = `${weatherState.icon} ${weatherState.city} ${weatherState.temp}°C`;
      pipElements.weatherText.title = `${weatherState.city}目前氣溫 ${weatherState.temp}°C（點擊重新整理）`;
    } else {
      pipElements.weatherText.textContent = `${weatherState.icon} ${weatherState.city} --°C`;
      pipElements.weatherText.title = "暫時無法取得氣溫，點擊重試";
    }
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const total = Math.floor(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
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
      ariaLabel.includes("取消")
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

    const title = domTitle || (ms && ms.title) || (dt && dt.title) || "尚未播放音樂";
    const artist = domArtist || (ms && ms.artist) || (dt && dt.artist) || "open.spotify.com";
    const cover = domCover || (ms && upgradeCoverUrl(ms.cover)) || "";

    const isLiked = detectIsLiked(likeBtn);

    let isPlaying = false;
    if (playPauseBtn) {
      const label = (playPauseBtn.getAttribute("aria-label") || "").toLowerCase();
      isPlaying = label.includes("pause") || label.includes("暫停");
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
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft JhengHei", "Noto Sans TC", sans-serif;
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
        background: linear-gradient(180deg, rgba(18,18,18,0.25) 0%, rgba(18,18,18,0.82) 72%, rgba(14,14,14,0.96) 100%);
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

      /* 頂部列：左側日期時間＋城市溫度，右側模式切換按鈕（所有模式皆常駐） */
      .top-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        flex-shrink: 0;
        min-height: 22px;
      }
      .status-widget {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 8px;
        border-radius: 999px;
        background: rgba(0, 0, 0, 0.42);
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
        color: rgba(255, 255, 255, 0.32);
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

      .mode-switch {
        display: flex;
        gap: 4px;
        flex-shrink: 0;
        opacity: 0.72;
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
        line-height: 1.4;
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

      /* 完整封面模式 */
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
        color: rgba(255,255,255,0.72);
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

      /* 視窗極窄時自動隱藏星期，避免擠壓模式切換鈕 */
      @media (max-width: 310px) {
        .status-date {
          display: none;
        }
        .status-sep.first {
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
        } catch (_) {
          // 忽略瀏覽器限制
        }
      }
    }
  }

  function renderPipState() {
    if (!pipWindow || pipWindow.closed || !pipElements) return;
    const state = getPlayerState();

    const sig = `${state.title}|${state.artist}|${state.cover}`;
    if (sig !== lastTrackSignature) {
      lastTrackSignature = sig;
      pipElements.title.textContent = state.title;
      pipElements.title.title = state.title;
      pipElements.artist.textContent = state.artist;
      pipElements.artist.title = state.artist;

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
      btn.title = state.isPlaying ? "暫停" : "播放";
    });

    pipElements.likeBtn.classList.toggle("liked", state.isLiked);
    pipElements.likeBtn.innerHTML = state.isLiked ? svgLiked() : svgAdd();
    pipElements.likeBtn.title = state.isLiked ? "從音樂庫移除" : "加入已按讚的歌曲";
    pipElements.likeBtn.style.opacity = state.hasLikeBtn ? "1" : "0.4";

    if (!isSeeking) {
      const ratio = state.duration > 0 ? Math.min(100, (state.position / state.duration) * 100) : 0;
      pipElements.seek.value = String(ratio);
      pipElements.seek.style.background = `linear-gradient(90deg, #1db954 ${ratio}%, rgba(255,255,255,0.24) ${ratio}%)`;
      pipElements.posTime.textContent = formatTime(state.position);
      pipElements.durTime.textContent = formatTime(state.duration);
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
            <span class="status-date">--/-- (-)</span>
            <span class="status-time">--:--</span>
            <span class="status-sep first">·</span>
            <span class="status-weather" title="點擊重新整理天氣">🌡️ 載入中</span>
          </div>
          <div class="mode-switch">
            <button type="button" class="mini-chip" data-mode="full">封面</button>
            <button type="button" class="mini-chip" data-mode="compact">精簡</button>
            <button type="button" class="mini-chip" data-mode="bar">長條</button>
          </div>
        </div>

        <div class="cover-wrap">
          <img class="cover-img" alt="Album Cover" />
          <div class="hover-controls">
            <button type="button" class="icon-btn ctrl-sm btn-prev" title="上一首">${svgPrev()}</button>
            <button type="button" class="icon-btn ctrl-play btn-play" title="播放 / 暫停">${svgPlay()}</button>
            <button type="button" class="icon-btn ctrl-sm btn-next" title="下一首">${svgNext()}</button>
          </div>
        </div>

        <div class="info-section">
          <div class="meta-row">
            <img class="thumb-img" alt="Cover" />
            <div class="meta-text">
              <div class="title" title="點擊返回 Spotify 分頁">讀取播放資訊中…</div>
              <div class="artist">open.spotify.com</div>
            </div>
            <div class="inline-controls">
              <button type="button" class="icon-btn ctrl-sm btn-prev" title="上一首">${svgPrev()}</button>
              <button type="button" class="icon-btn ctrl-play btn-play" title="播放 / 暫停">${svgPlay()}</button>
              <button type="button" class="icon-btn ctrl-sm btn-next" title="下一首">${svgNext()}</button>
            </div>
            <button type="button" class="icon-btn like-btn" title="加入 / 移除收藏">${svgAdd()}</button>
          </div>

          <div class="progress-wrap">
            <span class="time pos-time">0:00</span>
            <input class="seek" type="range" min="0" max="100" step="0.2" value="0" />
            <span class="time right dur-time">0:00</span>
          </div>
        </div>
      </div>
    `;

    doc.body.innerHTML = "";
    doc.body.appendChild(app);

    app.addEventListener("mouseenter", () => app.classList.add("hovered"));
    app.addEventListener("mouseleave", () => app.classList.remove("hovered"));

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
      weatherText.textContent = "↻ 更新中…";
      fetchWeatherIfNeeded(true);
    });

    app.querySelectorAll(".btn-play").forEach((btn) => {
      btn.addEventListener("click", () => {
        clickControl(S().playPauseButton);
        setTimeout(renderPipState, 120);
      });
    });
    app.querySelectorAll(".btn-prev").forEach((btn) => {
      btn.addEventListener("click", () => {
        clickControl(S().prevButton);
        setTimeout(renderPipState, 220);
      });
    });
    app.querySelectorAll(".btn-next").forEach((btn) => {
      btn.addEventListener("click", () => {
        clickControl(S().nextButton);
        setTimeout(renderPipState, 220);
      });
    });

    const likeBtn = app.querySelector(".like-btn");
    likeBtn.addEventListener("click", () => {
      clickControl(S().likeButton);
      setTimeout(renderPipState, 180);
    });

    const titleEl = app.querySelector(".title");
    titleEl.addEventListener("click", () => {
      window.focus();
    });

    const seek = app.querySelector(".seek");
    seek.addEventListener("pointerdown", () => {
      isSeeking = true;
    });
    seek.addEventListener("input", () => {
      const val = Number(seek.value);
      seek.style.background = `linear-gradient(90deg, #1db954 ${val}%, rgba(255,255,255,0.24) ${val}%)`;
    });
    const finishSeek = () => {
      if (!isSeeking) return;
      isSeeking = false;
      seekToRatio(Number(seek.value) / 100);
      setTimeout(renderPipState, 150);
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
      seek,
      posTime: app.querySelector(".pos-time"),
      durTime: app.querySelector(".dur-time"),
      modeChips,
      dateText: app.querySelector(".status-date"),
      timeText: app.querySelector(".status-time"),
      weatherText
    };

    applyModeToPip(settings.mode, false);
  }

  async function openPip() {
    if (!("documentPictureInPicture" in window)) {
      alert("目前瀏覽器不支援 Document Picture-in-Picture API，請使用 Chrome 或 Edge 116 以上版本。");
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
    buildPipDOM(win);
    renderPipState();
    renderClockAndWeather();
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
      clearInterval(syncTimer);
      clearInterval(clockTimer);
      clearInterval(weatherTimer);
      syncTimer = null;
      clockTimer = null;
      weatherTimer = null;
      pipWindow = null;
      pipElements = null;
      updateLauncherButton();
    });

    clearInterval(syncTimer);
    clearInterval(clockTimer);
    clearInterval(weatherTimer);
    syncTimer = setInterval(renderPipState, 500);
    clockTimer = setInterval(renderClockAndWeather, 1000 * 10);
    weatherTimer = setInterval(() => fetchWeatherIfNeeded(true), WEATHER_TTL_MS);

    updateLauncherButton();
    return { ok: true, open: true };
  }

  function updateLauncherButton() {
    const btn = document.getElementById("spotify-custom-pip-launcher");
    if (!btn) return;
    const isOpen = Boolean(pipWindow && !pipWindow.closed);
    btn.textContent = isOpen ? "關閉置頂" : "置頂播放器";
    btn.style.background = isOpen ? "#2a2a2a" : "#1db954";
    btn.style.color = isOpen ? "#1db954" : "#0b0b0b";
    btn.style.borderColor = "#1db954";
  }

  function injectLauncherButton() {
    if (document.getElementById("spotify-custom-pip-launcher")) return;
    const btn = document.createElement("button");
    btn.id = "spotify-custom-pip-launcher";
    btn.type = "button";
    btn.title = "開啟自訂大小且永遠置頂的 Spotify 迷你播放器";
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
      if (msg.settings) {
        saveSettings(msg.settings);
      }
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
