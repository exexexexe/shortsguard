/*
 * Every YouTube DOM selector ShortsGuard uses. When YouTube changes its markup,
 * fix it here. Each entry is a list tried in order; the first match wins.
 */
globalThis.SG_SELECTORS = {
  // The Short currently on screen.
  activeRenderer: [
    'ytd-reel-video-renderer[is-active]',
    'ytd-shorts ytd-reel-video-renderer[is-active]',
    'ytm-reel-item-renderer[is-active]'
  ],

  // Inside the active renderer.
  title: [
    'yt-shorts-video-title-view-model h2',
    '.ytShortsVideoTitleViewModelShortsVideoTitle',
    'ytd-reel-player-header-renderer h2',
    'h2.title',
    '#shorts-title',
    '.reel-player-header-renderer-title'
  ],
  channelLink: [
    'yt-reel-channel-bar-view-model a[href*="/@"]',
    '.ytReelChannelBarViewModelChannelName a',
    'ytd-reel-player-header-renderer ytd-channel-name a',
    '#channel-name a',
    'a.yt-core-attributed-string__link[href^="/@"]',
    'a[href^="/@"]',
    'a[href^="/channel/"]'
  ],
  hashtags: [
    'a[href^="/hashtag/"]'
  ],
  // Paid promotion overlay ("Includes paid promotion").
  paidPromotion: [
    'ytd-shorts-paid-content-overlay-renderer',
    'ytm-paid-content-overlay-renderer',
    'yt-shorts-paid-content-overlay-view-model',
    '.ytp-paid-content-overlay',
    '[class*="paid-content-overlay"]'
  ],
  // Text fallback for the paid promotion label, checked against the overlay area's text.
  paidPromotionText: /\b(includes )?paid promotion\b/i,
  overlayArea: [
    'ytd-reel-player-overlay-renderer',
    '#overlay',
    '.reel-player-overlay'
  ],

  video: [
    'video'
  ],
  // Fallbacks when the active renderer has no <video> of its own (the Shorts player is shared).
  globalVideo: [
    '#shorts-player video',
    'ytd-shorts video.html5-main-video',
    'ytd-shorts video'
  ],

  nextButton: [
    '#navigation-button-down button',
    '#navigation-button-down ytd-button-renderer button',
    'ytd-shorts button[aria-label="Next video"]',
    'button[aria-label="Next video"]'
  ],
  prevButton: [
    '#navigation-button-up button',
    '#navigation-button-up ytd-button-renderer button',
    'ytd-shorts button[aria-label="Previous video"]',
    'button[aria-label="Previous video"]'
  ],
  scrollContainer: [
    '#shorts-inner-container',
    'ytd-shorts #shorts-container'
  ],

  // Watched for changes (new Shorts appended, is-active moving).
  observeRoot: [
    'ytd-shorts',
    'ytd-app',
    'body'
  ]
};
