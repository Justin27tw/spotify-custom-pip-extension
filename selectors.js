/**
 * Spotify 網頁版 DOM 選擇器集中管理檔
 * 若未來 Spotify 改版導致按鈕或資訊抓不到，只需更新這個檔案即可。
 */
(() => {
  window.SPOTIFY_PIP_SELECTORS = {
    // 左下角目前播放資訊容器
    nowPlayingWidget: [
      '[data-testid="now-playing-widget"]',
      'footer [data-testid="context-item-info-title"]',
      'footer'
    ],

    // 歌名
    trackTitle: [
      '[data-testid="context-item-info-title"] a',
      '[data-testid="context-item-info-title"]',
      '[data-testid="now-playing-widget"] a[href*="/track/"]',
      '[data-testid="now-playing-widget"] a[href*="/episode/"]',
      '[data-testid="now-playing-widget"] a[href*="/album/"]'
    ],

    // 歌手
    trackArtist: [
      '[data-testid="context-item-info-subtitles"]',
      '[data-testid="context-item-info-artist"]',
      '[data-testid="now-playing-widget"] a[href*="/artist/"]'
    ],

    // 專輯封面圖片
    coverImage: [
      '[data-testid="now-playing-widget"] [data-testid="cover-art-image"]',
      '[data-testid="cover-art-image"]',
      '[data-testid="now-playing-widget"] img'
    ],

    // 收藏 / 已按讚按鈕（綠色勾勾或 + 號）
    likeButton: [
      '[data-testid="now-playing-widget"] button[data-testid="add-button"]',
      'button[data-testid="add-button"]',
      '[data-testid="now-playing-widget"] button[aria-label*="已按讚"]',
      '[data-testid="now-playing-widget"] button[aria-label*="音樂庫"]',
      '[data-testid="now-playing-widget"] button[aria-label*="Liked"]',
      '[data-testid="now-playing-widget"] button[aria-label*="Library"]',
      '[data-testid="now-playing-widget"] button[aria-checked]'
    ],

    // 播放 / 暫停按鈕
    playPauseButton: [
      'button[data-testid="control-button-playpause"]',
      '[data-testid="player-controls"] button[aria-label="播放"]',
      '[data-testid="player-controls"] button[aria-label="暫停"]',
      '[data-testid="player-controls"] button[aria-label="Play"]',
      '[data-testid="player-controls"] button[aria-label="Pause"]'
    ],

    // 上一首
    prevButton: [
      'button[data-testid="control-button-skip-back"]',
      '[data-testid="player-controls"] button[aria-label*="上一首"]',
      '[data-testid="player-controls"] button[aria-label*="Previous"]'
    ],

    // 下一首
    nextButton: [
      'button[data-testid="control-button-skip-forward"]',
      '[data-testid="player-controls"] button[aria-label*="下一首"]',
      '[data-testid="player-controls"] button[aria-label*="Next"]'
    ],

    // 進度條 input[type="range"] 與時間文字
    progressBarContainer: [
      '[data-testid="playback-progressbar"]'
    ],
    progressInput: [
      '[data-testid="playback-progressbar"] input[type="range"]',
      'input[data-testid="progress-bar"]',
      '[data-testid="player-controls"] input[type="range"]'
    ],
    positionText: [
      '[data-testid="playback-position"]'
    ],
    durationText: [
      '[data-testid="playback-duration"]'
    ],

    // 注入「開啟置頂迷你播放器」按鈕的目標容器（右下角工具列）
    injectTarget: [
      '[data-testid="now-playing-bar"] div:has(> [data-testid="volume-bar"])',
      '[data-testid="volume-bar"]',
      'footer'
    ]
  };

  /**
   * 依序嘗試多個選擇器，回傳第一個符合的元素
   */
  window.spotifyPipQuery = function queryFirst(list, root = document) {
    if (!Array.isArray(list)) return null;
    for (const sel of list) {
      try {
        const el = root.querySelector(sel);
        if (el) return el;
      } catch (_) {
        // 忽略不支援的選擇器語法（例如舊版瀏覽器 :has）
      }
    }
    return null;
  };
})();
