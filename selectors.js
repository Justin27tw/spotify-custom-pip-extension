/**
 * Spotify 網頁版 DOM 選擇器集中管理檔（v1.4.0 強化版）
 * 除了多種 DOM 備援選擇器外，content.js 還會自動結合
 * navigator.mediaSession.metadata 與 document.title，大幅降低改版失效風險。
 */
(() => {
  window.SPOTIFY_PIP_SELECTORS = {
    // 歌名
    trackTitle: [
      '[data-testid="now-playing-widget"] [data-testid="context-item-link"]',
      '[data-testid="now-playing-widget"] [data-testid="context-item-info-title"] a',
      '[data-testid="now-playing-widget"] [data-testid="context-item-info-title"]',
      '[data-testid="now-playing-bar"] [data-testid="context-item-link"]',
      '[data-testid="now-playing-bar"] [data-testid="context-item-info-title"] a',
      '[data-testid="now-playing-bar"] [data-testid="context-item-info-title"]',
      'footer [data-testid="context-item-link"]',
      'footer [data-testid="context-item-info-title"] a',
      'footer [data-testid="context-item-info-title"]',
      '[data-testid="now-playing-widget"] a[href*="/track/"]',
      '[data-testid="now-playing-widget"] a[href*="/episode/"]',
      '[data-testid="now-playing-widget"] a[href*="/album/"]',
      'footer a[href*="/track/"]',
      'footer a[href*="/episode/"]',
      '[data-testid="now-playing-bar"] a[href*="/track/"]'
    ],

    // 歌手
    trackArtist: [
      '[data-testid="now-playing-widget"] [data-testid="context-item-info-subtitles"]',
      '[data-testid="now-playing-widget"] [data-testid="context-item-info-artist"]',
      '[data-testid="now-playing-bar"] [data-testid="context-item-info-subtitles"]',
      '[data-testid="now-playing-bar"] [data-testid="context-item-info-artist"]',
      'footer [data-testid="context-item-info-subtitles"]',
      'footer [data-testid="context-item-info-artist"]',
      '[data-testid="now-playing-widget"] a[href*="/artist/"]',
      '[data-testid="now-playing-bar"] a[href*="/artist/"]',
      'footer a[href*="/artist/"]'
    ],

    // 專輯封面圖片
    coverImage: [
      '[data-testid="now-playing-widget"] [data-testid="cover-art-image"]',
      '[data-testid="now-playing-bar"] [data-testid="cover-art-image"]',
      '[data-testid="cover-art-image"]',
      '[data-testid="now-playing-widget"] img',
      '[data-testid="now-playing-bar"] img',
      'footer img'
    ],

    // 收藏 / 已按讚按鈕（綠色勾勾或 + 號）
    likeButton: [
      '[data-testid="now-playing-widget"] button[data-testid="add-button"]',
      '[data-testid="now-playing-bar"] button[data-testid="add-button"]',
      'footer button[data-testid="add-button"]',
      'button[data-testid="add-button"]',
      '[data-testid="now-playing-widget"] button[aria-label*="已按讚"]',
      '[data-testid="now-playing-widget"] button[aria-label*="音樂庫"]',
      '[data-testid="now-playing-widget"] button[aria-label*="Liked"]',
      '[data-testid="now-playing-widget"] button[aria-label*="Library"]',
      '[data-testid="now-playing-bar"] button[aria-label*="已按讚"]',
      '[data-testid="now-playing-bar"] button[aria-label*="音樂庫"]',
      '[data-testid="now-playing-bar"] button[aria-label*="Liked"]',
      '[data-testid="now-playing-bar"] button[aria-label*="Library"]',
      'footer button[aria-label*="已按讚"]',
      'footer button[aria-label*="音樂庫"]',
      'footer button[aria-label*="Liked"]',
      'footer button[aria-label*="Library"]',
      '[data-testid="now-playing-widget"] button[aria-checked]',
      '[data-testid="now-playing-bar"] button[aria-checked]',
      'footer button[aria-checked]'
    ],

    // 播放 / 暫停按鈕
    playPauseButton: [
      'button[data-testid="control-button-playpause"]',
      '[data-testid="player-controls"] button[aria-label="播放"]',
      '[data-testid="player-controls"] button[aria-label="暫停"]',
      '[data-testid="player-controls"] button[aria-label="Play"]',
      '[data-testid="player-controls"] button[aria-label="Pause"]',
      'footer button[aria-label="播放"]',
      'footer button[aria-label="暫停"]',
      'footer button[aria-label="Play"]',
      'footer button[aria-label="Pause"]'
    ],

    // 上一首
    prevButton: [
      'button[data-testid="control-button-skip-back"]',
      '[data-testid="player-controls"] button[aria-label*="上一首"]',
      '[data-testid="player-controls"] button[aria-label*="Previous"]',
      'footer button[aria-label*="上一首"]',
      'footer button[aria-label*="Previous"]'
    ],

    // 下一首
    nextButton: [
      'button[data-testid="control-button-skip-forward"]',
      '[data-testid="player-controls"] button[aria-label*="下一首"]',
      '[data-testid="player-controls"] button[aria-label*="Next"]',
      'footer button[aria-label*="下一首"]',
      'footer button[aria-label*="Next"]'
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

    // 音量控制（靜音按鈕與音量滑桿）
    volumeBarContainer: [
      '[data-testid="volume-bar"] [data-testid="progress-bar"]',
      '[data-testid="volume-bar"]'
    ],
    volumeInput: [
      '[data-testid="volume-bar"] input[type="range"]',
      '[data-testid="volume-bar-slider"] input[type="range"]',
      'input[data-testid="volume-bar-slider"]',
      'footer [data-testid="volume-bar"] input[type="range"]'
    ],
    muteButton: [
      'button[data-testid="volume-bar-toggle-mute-button"]',
      '[data-testid="volume-bar"] button[aria-label*="靜音"]',
      '[data-testid="volume-bar"] button[aria-label*="Mute"]',
      '[data-testid="volume-bar"] button[aria-label*="Unmute"]',
      '[data-testid="volume-bar"] button[aria-label*="ミュート"]',
      '[data-testid="volume-bar"] button[aria-label*="음소거"]',
      '[data-testid="volume-bar"] button'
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
        // 忽略不支援的選擇器語法
      }
    }
    return null;
  };
})();
