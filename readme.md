# Spotify 自訂置頂迷你播放器 / Spotify Custom PiP Player

[Version](https://www.google.com/search?q=manifest.json)
[Manifest](https://www.google.com/search?q=manifest.json)


[繁體中文](#繁體中文說明) · [English](#english-guide)



## 繁體中文說明
&lt;a id=&quot;繁體中文說明&quot;&gt;&lt;/a&gt;
免 API Key、免後端、免 Premium 限制的 **Chrome Manifest V3 擴充功能**。透過 **Document Picture-in-Picture API** 在 `open.spotify.com` 開啟一個可自由調整大小、永遠置頂於所有網頁與視窗最上方的 Spotify 迷你播放器，並內建即時日期時間、城市氣溫與本次播放計時器。

### ✨ 功能特色

* **永遠置頂與自訂大小**：浮動於所有網頁與應用程式最上方；可於設定彈窗預設寬高，也能直接拖曳視窗邊緣並透過 `chrome.storage.local` 自動記住上次尺寸。

* **三種顯示模式**：支援 **封面（Full）**、**精簡（Compact）**、**長條（Bar）** 三種排版，所有模式皆常駐右上角切換列，不會發生切到長條後無法切回的情況。

* **四國語言介面**：內建 **繁體中文 / English / 日本語 / 한국어**。首次開啟浮動視窗會跳出語言選擇畫面，之後隨時點擊右上角 **齒輪按鈕（⚙️）** 即可即時切換（設定彈窗同步套用）。

* **即時狀態列（日期時間／天氣／計時器）**：

  * 顯示目前日期、星期與時間。

  * **免 API Key 天氣**：透過 GeoJS 自動偵測城市（失敗時備援台北），再向 Open-Meteo 取得即時氣溫與天氣圖示，**每 10 分鐘自動排程更新一次**，亦可點擊溫度文字或從齒輪選單立即更新。

  * **自動播放計時器**：開啟播放器後自動啟動，僅在音樂實際播放中累加本次總計播放時間。

* **流暢的每秒進度條與穩定資訊同步**：

  * 採用 **DOM 選擇器 → `navigator.mediaSession.metadata` → `document.title`** 三層備援機制讀取歌名、歌手與高解析度封面。

  * 進度條於 PiP 視窗內部進行**每秒本地時間插值**，避免 Chrome 節流背景分頁計時器造成進度條數秒才跳一次的狀況。

* **完整播放控制**：支援播放／暫停、上／下一首、拖拉進度條，以及加入／取消收藏（綠色勾勾／加號）狀態同步。

### 📦 安裝方式（開發者模式載入）

1. 下載並解壓縮專案至任意固定資料夾。

2. 開啟 Chrome（或 Edge **116 以上版本**），在網址列輸入 `chrome://extensions`。

3. 開啟右上角的 **「開發人員模式」**。

4. 點擊左上角 **「載入未封裝項目」**，選擇解壓縮後的資料夾。

5. 開啟或重新整理 `https://open.spotify.com/`。

### 🚀 使用說明

1. 在 Spotify 網頁版開始播放任意歌曲。

2. 點擊右下角綠色的 **「置頂播放器」** 按鈕，即可開啟永遠置頂的浮動視窗。

3. 首次開啟時選擇介面語言；後續可透過右上角的 **齒輪（⚙️）** 調整語言、重置播放計時器或立即更新天氣。

4. 滑鼠移入封面模式視窗時會顯示播放控制按鈕（採用 JS `mouseenter` / `mouseleave`，解決跨視窗 `:hover` 失效問題）。

5. 點擊瀏覽器工具列的擴充功能圖示可預設視窗寬高、顯示模式與是否自動記住拖曳尺寸。

### 📂 專案結構

```
├── manifest.json     # Manifest V3 設定與權限宣告
├── i18n.js           # 繁體中文 / English / 日本語 / 한국어 字典與城市譯名
├── selectors.js      # Spotify 網頁版 DOM 選擇器集中管理（方便未來改版維護）
├── content.js        # Document PiP 核心邏輯、天氣排程、計時器與每秒進度條插值
├── popup.html        # 擴充功能設定彈窗介面
├── popup.css         # 彈窗深色樣式表
├── popup.js          # 彈窗互動與 chrome.storage 設定同步邏輯
└── icons/            # 16 / 48 / 128 px 擴充功能圖示

```

### 🔒 權限與隱私說明

* **零第三方依賴、無追蹤、無資料上傳**，不需申請任何 Spotify Developer API Key。

* **權限用途**：

  * `storage`：僅於本機儲存視窗尺寸、顯示模式、語系與天氣快取。

  * `tabs`：偵測並連線至已開啟的 `open.spotify.com` 分頁。

  * `https://open.spotify.com/*`：同步播放狀態與觸發控制按鈕。

  * `https://get.geojs.io/*`：IP 城市定位（不跳出瀏覽器定位授權視窗）。

  * `https://api.open-meteo.com/*`：取得免費即時氣溫與天氣代碼。

* 所有來自外部網頁的動態文字（歌名、歌手、時間、城市氣溫）皆使用 `textContent` 寫入，避免 DOM XSS 風險。

### 🛠️ 維護與常見問題

* **若 Spotify 網頁改版導致按鈕失效**：使用 DevTools 檢查對應按鈕的 `data-testid` 或 `aria-label`，更新 `selectors.js` 後回 `chrome://extensions` 點一下重新載入即可。

* **瀏覽器相容性**：Document Picture-in-Picture API 目前僅支援 Chromium 核心瀏覽器（Chrome / Edge 116+），Firefox 與 Safari 尚不支援。

* **為什麼建議從網頁右下角按鈕開啟？**：基於 Chrome 安全政策，`documentPictureInPicture.requestWindow()` 必須由目標分頁內的使用者點擊事件直接觸發。

### ⚠️ 免責聲明

* **非官方專案**：本擴充功能為個人開源／學習用途開發之非官方工具，與 **Spotify AB** 無任何隸屬、合作、贊助或背書關係；「Spotify」名稱、標誌及相關商標均屬其各自權利人所有。

* **依現況提供（AS IS）**：本軟體按「現況」提供，不附帶任何明示或默示之保證（包括但不限於適售性、特定用途適用性或無錯誤運作）。使用本擴充功能所產生之任何風險或損害，均由使用者自行承擔。

* **第三方服務與平台條款**：城市定位與氣溫資訊分別來自第三方公開服務（GeoJS 與 Open-Meteo），本專案不保證其準確性、可用性或即時性。本擴充功能係透過瀏覽器前端介面同步播放資訊與操作，請使用者自行留意並遵守 Spotify 及相關服務之使用條款；若因目標網站改版導致功能異常或停用，開發者恕不負任何賠償或持續維護責任。



## English Guide
&lt;a id=&quot;english-guide&quot;&gt;&lt;/a&gt;

A zero-API-key, zero-dependency **Chrome Manifest V3 extension** for Spotify Web Player (`open.spotify.com`). Powered by the **Document Picture-in-Picture API**, it creates a resizable, always-on-top floating miniplayer with a live clock, auto-updating local weather, and an automatic session playback timer.

### ✨ Features

* **Always-on-Top & Resizable**: Stays above every browser tab and OS window. Set custom dimensions in the popup or drag the window edges—your preferred size is automatically saved via `chrome.storage.local`.

* **Three Display Modes**: Switch seamlessly between **Full**, **Compact**, and **Bar** modes. Mode-switcher pills remain accessible at the top-right in every mode.

* **Multilingual UI (4 Languages)**: Supports **Traditional Chinese (`繁體中文`), English, Japanese (`日本語`), and Korean (`한국어`)**. A language picker appears on first launch, and you can switch anytime via the gear icon (`⚙️`) or extension popup.

* **Built-in Live Status Widget**:

  * Live date, weekday, and clock.

  * **Keyless Weather**: Detects city via GeoJS (falls back to Taipei if unavailable) and fetches current temperature & icon from Open-Meteo on a **fixed 10-minute auto-update schedule** (click the temperature or use the settings menu to refresh immediately).

  * **Session Playback Timer**: Starts automatically when the miniplayer opens and counts only active playback duration.

* **Smooth 1-Second Progress Bar & Resilient Sync**:

  * Uses a 3-tier metadata waterfall: **DOM selectors → `navigator.mediaSession.metadata` → `document.title`**.

  * Performs **local 1-second progress interpolation** inside the PiP window itself, preventing choppy progress updates caused by Chrome throttling background tab timers.

* **Full Playback Controls**: Play/pause, previous/next track, scrubbable seek bar, and synced Liked/Library button (green checkmark / plus icon).

### 📦 Installation (Load Unpacked)

1. Download and unzip the extension folder to a permanent location.

2. Open Chrome or Edge (**116+**) and navigate to `chrome://extensions`.

3. Enable **Developer mode** in the top-right corner.

4. Click **Load unpacked** and select the extracted folder.

5. Open or refresh `https://open.spotify.com/`.

### 🚀 Usage

1. Start playing any track on Spotify Web Player.

2. Click the green **PiP Player** button at the bottom-right corner of the page to launch the always-on-top window.

3. Choose your preferred language on first launch. Click the **gear icon (`⚙️`)** anytime to change language, reset the session timer, or refresh weather.

4. Hover over the cover in Full mode to reveal playback controls (uses JS `mouseenter` / `mouseleave` for reliable Document PiP behavior).

5. Click the extension icon in your browser toolbar to configure default window size, display mode, language, and resize memory.

### 🔒 Permissions & Privacy

* **Zero third-party dependencies, no tracking, no analytics, and no API keys required.**

* **Host & Extension Permissions**:

  * `storage`: Saves window size, display mode, language preference, and weather cache locally.

  * `tabs`: Detects your active `open.spotify.com` tab.

  * `https://open.spotify.com/*`: Syncs playback metadata and triggers native player controls.

  * `https://get.geojs.io/*`: IP-based city lookup without browser geolocation prompts.

  * `https://api.open-meteo.com/*`: Fetches current local temperature and weather code.

* Dynamic metadata (track title, artist, clock, and weather) is rendered via `textContent` to prevent DOM XSS.

### 🛠️ Maintenance & Limitations

* **Spotify DOM Updates**: All fallback selectors live in `selectors.js` for quick maintenance—update selectors there and reload the extension in `chrome://extensions`.

* **Browser Support**: Requires Chromium **116+** (Chrome / Edge) for the Document Picture-in-Picture API. Not supported on Firefox or Safari.

* **User Gesture Requirement**: Chrome requires a direct click inside `open.spotify.com` to open a Document PiP window; use the in-page green launcher button if the toolbar popup cannot open it directly.

### 🔍 Recommended Security Check (Optional)

You can scan this repository for free with **GitHub CodeQL** (enabled under *Settings → Code security → Code scanning* on public repos) or locally with **ESLint** + Mozilla's `eslint-plugin-no-unsanitized`.

### ⚠️ Disclaimer

* **Unofficial Project**: This extension is an independent, unofficial tool created for personal and educational use. It is **not affiliated with, endorsed by, sponsored by, or connected to Spotify AB**. "Spotify" and all related trademarks, logos, and service marks belong to their respective owners.

* **Provided "AS IS"**: This software is provided "as is", without warranty of any kind, express or implied, including but not limited to merchantability, fitness for a particular purpose, or uninterrupted operation. You use this extension entirely at your own risk.

* **Third-Party Services & Terms**: City lookup and weather data rely on third-party public services (GeoJS and Open-Meteo), and accuracy, availability, or timeliness are not guaranteed. Because this extension interacts with the Spotify Web Player frontend interface, users are responsible for complying with Spotify's Terms of Service. The developer assumes no liability for any issues, account actions, or breakage caused by upstream website changes.
