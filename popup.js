const DEFAULT_SETTINGS = {
  width: 300,
  height: 410,
  mode: "full",
  rememberResize: true
};

let currentMode = DEFAULT_SETTINGS.mode;
let activeSpotifyTab = null;

const elStatus = document.getElementById("status-banner");
const elWidth = document.getElementById("input-width");
const elHeight = document.getElementById("input-height");
const elRemember = document.getElementById("remember-resize");
const elSave = document.getElementById("btn-save");
const elOpen = document.getElementById("btn-open");
const modeBtns = Array.from(document.querySelectorAll(".mode-btn"));
const presetBtns = Array.from(document.querySelectorAll(".preset-btn"));

function setModeUI(mode) {
  currentMode = mode;
  modeBtns.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
}

function clamp(val, min, max, fallback) {
  const num = Number(val);
  if (Number.isNaN(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function readSettingsFromUI() {
  return {
    width: clamp(elWidth.value, 200, 900, DEFAULT_SETTINGS.width),
    height: clamp(elHeight.value, 76, 900, DEFAULT_SETTINGS.height),
    mode: currentMode,
    rememberResize: elRemember.checked
  };
}

function setBanner(text, type = "") {
  elStatus.textContent = text;
  elStatus.className = "status-banner" + (type ? ` ${type}` : "");
}

async function saveSettings() {
  const settings = readSettingsFromUI();
  elWidth.value = settings.width;
  elHeight.value = settings.height;
  await chrome.storage.local.set({ spotifyPipSettings: settings });
  return settings;
}

async function findSpotifyTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tabs[0] && tabs[0].url && tabs[0].url.startsWith("https://open.spotify.com/")) {
    return tabs[0];
  }
  const allSpotify = await chrome.tabs.query({ url: "https://open.spotify.com/*" });
  return allSpotify[0] || null;
}

async function init() {
  const data = await chrome.storage.local.get("spotifyPipSettings");
  const settings = { ...DEFAULT_SETTINGS, ...(data.spotifyPipSettings || {}) };
  elWidth.value = settings.width;
  elHeight.value = settings.height;
  elRemember.checked = Boolean(settings.rememberResize);
  setModeUI(settings.mode);

  activeSpotifyTab = await findSpotifyTab();
  if (!activeSpotifyTab) {
    setBanner("尚未偵測到 open.spotify.com 分頁，請先開啟 Spotify 網頁版。", "warn");
    elOpen.textContent = "開啟 Spotify 網頁版";
    return;
  }

  try {
    const res = await chrome.tabs.sendMessage(activeSpotifyTab.id, { type: "PIP_GET_STATUS" });
    if (res && res.ok) {
      if (!res.supported) {
        setBanner("目前瀏覽器不支援 Document PiP API（需 Chrome / Edge 116+）。", "warn");
      } else if (res.open) {
        setBanner("置頂迷你播放器正在執行中，調整設定後會即時套用。", "ok");
        elOpen.textContent = "關閉置頂視窗";
      } else {
        setBanner("已連線至 Spotify 網頁版分頁，可立即開啟置頂視窗。", "ok");
        elOpen.textContent = "開啟置頂視窗";
      }
    }
  } catch (_) {
    setBanner("已找到 Spotify 分頁，若剛安裝擴充功能請先重新整理 Spotify 頁面。", "warn");
  }
}

modeBtns.forEach((btn) => {
  btn.addEventListener("click", () => setModeUI(btn.dataset.mode));
});

presetBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    elWidth.value = btn.dataset.w;
    elHeight.value = btn.dataset.h;
    setModeUI(btn.dataset.m);
  });
});

elSave.addEventListener("click", async () => {
  const settings = await saveSettings();
  setBanner(`已儲存設定：${settings.width} × ${settings.height} px`, "ok");
  if (activeSpotifyTab) {
    try {
      await chrome.tabs.sendMessage(activeSpotifyTab.id, {
        type: "PIP_APPLY_SETTINGS",
        settings
      });
    } catch (_) {
      // 忽略尚未載入 content script 的情況
    }
  }
});

elOpen.addEventListener("click", async () => {
  const settings = await saveSettings();
  if (!activeSpotifyTab) {
    await chrome.tabs.create({ url: "https://open.spotify.com/" });
    window.close();
    return;
  }

  try {
    const res = await chrome.tabs.sendMessage(activeSpotifyTab.id, {
      type: "PIP_TOGGLE",
      settings
    });
    if (res && res.needGesture) {
      await chrome.tabs.update(activeSpotifyTab.id, { active: true });
      setBanner("已為你切到 Spotify 分頁，請點擊右下角的「置頂」按鈕開啟視窗。", "warn");
      return;
    }
    window.close();
  } catch (_) {
    setBanner("請先重新整理 open.spotify.com 分頁後再試一次。", "warn");
  }
});

init();
