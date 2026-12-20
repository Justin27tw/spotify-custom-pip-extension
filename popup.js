const DEFAULT_SETTINGS = {
  width: 320,
  height: 440,
  mode: "full",
  rememberResize: true,
  language: "zh-TW"
};

let currentMode = DEFAULT_SETTINGS.mode;
let currentLang = DEFAULT_SETTINGS.language;
let activeSpotifyTab = null;

const t = (key) => window.spotifyPipT(currentLang, key);

const elStatus = document.getElementById("status-banner");
const elWidth = document.getElementById("input-width");
const elHeight = document.getElementById("input-height");
const elRemember = document.getElementById("remember-resize");
const elSave = document.getElementById("btn-save");
const elOpen = document.getElementById("btn-open");
const modeBtns = Array.from(document.querySelectorAll(".mode-btn[data-mode]"));
const langBtns = Array.from(document.querySelectorAll(".lang-btn[data-lang]"));
const presetBtns = Array.from(document.querySelectorAll(".preset-btn"));

function applyPopupLanguage(lang) {
  currentLang = lang || "zh-TW";
  langBtns.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.lang === currentLang);
  });

  document.getElementById("popup-title").textContent = t("popupTitle");
  document.getElementById("popup-subtitle").textContent = t("popupSubtitle");
  document.getElementById("lang-label").textContent = t("langLabel");
  document.getElementById("mode-label").textContent = t("modeLabel");
  document.getElementById("mode-full-btn").textContent = t("modeFullLong");
  document.getElementById("mode-compact-btn").textContent = t("modeCompactLong");
  document.getElementById("mode-bar-btn").textContent = t("modeBarLong");
  document.getElementById("preset-square").textContent = t("presetSquare");
  document.getElementById("preset-compact").textContent = t("presetCompact");
  document.getElementById("preset-bar").textContent = t("presetBar");
  document.getElementById("size-label").textContent = t("sizeLabel");
  document.getElementById("label-width").textContent = t("width");
  document.getElementById("label-height").textContent = t("height");
  document.getElementById("label-remember").textContent = t("rememberResize");
  elSave.textContent = t("saveBtn");
  document.getElementById("tip-text").textContent = t("tipText");
}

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
    rememberResize: elRemember.checked,
    language: currentLang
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
  applyPopupLanguage(settings.language || "zh-TW");
  setModeUI(settings.mode);
  setBanner(t("statusChecking"));

  activeSpotifyTab = await findSpotifyTab();
  if (!activeSpotifyTab) {
    setBanner(t("statusNoTab"), "warn");
    elOpen.textContent = t("openSpotifyBtn");
    return;
  }

  try {
    const res = await chrome.tabs.sendMessage(activeSpotifyTab.id, { type: "PIP_GET_STATUS" });
    if (res && res.ok) {
      if (!res.supported) {
        setBanner(t("statusUnsupported"), "warn");
        elOpen.textContent = t("openBtn");
      } else if (res.open) {
        setBanner(t("statusOpen"), "ok");
        elOpen.textContent = t("closeBtn");
      } else {
        setBanner(t("statusReady"), "ok");
        elOpen.textContent = t("openBtn");
      }
    }
  } catch (_) {
    setBanner(t("statusReload"), "warn");
    elOpen.textContent = t("openBtn");
  }
}

langBtns.forEach((btn) => {
  btn.addEventListener("click", async () => {
    applyPopupLanguage(btn.dataset.lang);
    const settings = await saveSettings();
    if (activeSpotifyTab) {
      try {
        await chrome.tabs.sendMessage(activeSpotifyTab.id, {
          type: "PIP_APPLY_SETTINGS",
          settings
        });
      } catch (_) {}
    }
  });
});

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
  setBanner(`${t("statusSaved")}${settings.width} × ${settings.height} px`, "ok");
  if (activeSpotifyTab) {
    try {
      await chrome.tabs.sendMessage(activeSpotifyTab.id, {
        type: "PIP_APPLY_SETTINGS",
        settings
      });
    } catch (_) {}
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
      setBanner(t("tipText"), "warn");
      return;
    }
    window.close();
  } catch (_) {
    setBanner(t("statusReload"), "warn");
  }
});

init();
