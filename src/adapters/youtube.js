/*
 * Platform adapter for YouTube Shorts. content.js only talks to this interface:
 *
 *   name                     platform id for logs
 *   isFeedPage()             true when the current page is a Shorts feed
 *   getActiveVideoId()       id of the Short on screen, or ''
 *   readMetadata()           { title, channelName, channelHandle, hashtags[], paidPromotion }
 *   waitForMetadata(id, ms)  readMetadata() once the DOM shows the new Short
 *   getVideo()               the playing <video> element
 *   goNext() / goPrev()      move one Short down / up
 *   onActiveChange(cb)       cb(videoId) whenever a different Short becomes active
 *
 * A TikTok or Reels adapter would implement the same shape and register itself
 * in SG_ADAPTERS with a matches(location) test.
 */
(function () {
  'use strict';
  const S = globalThis.SG_SELECTORS;

  function q(list, root) {
    root = root || document;
    for (const sel of list) {
      const el = root.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function qa(list, root) {
    root = root || document;
    for (const sel of list) {
      const els = root.querySelectorAll(sel);
      if (els.length) return Array.from(els);
    }
    return [];
  }

  function text(el) {
    return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }

  function activeRenderer() {
    return q(S.activeRenderer);
  }

  function videoIdFromPath(path) {
    const m = /^\/shorts\/([\w-]{6,})/.exec(path || location.pathname);
    return m ? m[1] : '';
  }

  function handleFromHref(href) {
    if (!href) return '';
    const m = /\/(@[^/?#]+)/.exec(href) || /\/channel\/(UC[\w-]+)/.exec(href);
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }

  function readMetadata() {
    const r = activeRenderer();
    const scope = r || document;
    let title = text(q(S.title, scope));
    if (!title && document.title) title = document.title.replace(/\s*-\s*YouTube\s*$/i, '').trim();
    const link = q(S.channelLink, scope);
    const channelHandle = link ? handleFromHref(link.getAttribute('href')) : '';
    const channelName = text(link) || channelHandle;
    const hashtags = qa(S.hashtags, scope).map(text).filter(Boolean);
    let paidPromotion = !!(r && q(S.paidPromotion, r));
    if (!paidPromotion && r) {
      const overlay = q(S.overlayArea, r);
      paidPromotion = !!overlay && S.paidPromotionText.test(overlay.textContent || '');
    }
    return { title, channelName, channelHandle, hashtags, paidPromotion, hasRenderer: !!r };
  }

  // The DOM can lag the URL by a few frames. Wait until the renderer shows a channel,
  // and something other than the previous Short's metadata, or the timeout hits.
  let lastMeta = { id: '', key: '' };
  function waitForMetadata(id, timeoutMs) {
    const t0 = performance.now();
    return new Promise(resolve => {
      (function poll() {
        const m = readMetadata();
        const key = m.title + '|' + m.channelHandle;
        const fresh = m.channelHandle && (lastMeta.id === id || key !== lastMeta.key);
        if (fresh || performance.now() - t0 > timeoutMs) {
          lastMeta = { id, key };
          resolve(m);
        } else {
          setTimeout(poll, 50);
        }
      })();
    });
  }

  function getVideo() {
    const r = activeRenderer();
    return (r && q(S.video, r)) || q(S.globalVideo);
  }

  function pressKey(key) {
    const opts = { key, code: key, keyCode: key === 'ArrowDown' ? 40 : 38, which: key === 'ArrowDown' ? 40 : 38, bubbles: true, cancelable: true };
    const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : document;
    target.dispatchEvent(new KeyboardEvent('keydown', opts));
    target.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  function move(dir) {
    const btn = q(dir > 0 ? S.nextButton : S.prevButton);
    if (btn && !btn.disabled && btn.offsetParent !== null) {
      btn.click();
      return 'button';
    }
    pressKey(dir > 0 ? 'ArrowDown' : 'ArrowUp');
    return 'key';
  }

  // Last resort, used by content.js when a move didn't change the active Short.
  function scrollBy(dir) {
    const c = q(S.scrollContainer);
    if (!c) return false;
    c.scrollBy({ top: dir * c.clientHeight, behavior: 'auto' });
    return true;
  }

  function onActiveChange(cb) {
    let last = '';
    let pending = false;
    const check = () => {
      pending = false;
      const id = videoIdFromPath();
      if (id && id !== last) {
        last = id;
        cb(id);
      } else if (!id) {
        last = '';
      }
    };
    const schedule = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(check);
    };

    document.addEventListener('yt-navigate-finish', schedule);
    window.addEventListener('popstate', schedule);

    let observer = null;
    const attach = () => {
      const root = q(S.observeRoot);
      if (!root) return;
      if (observer) observer.disconnect();
      observer = new MutationObserver(schedule);
      observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['is-active'] });
    };
    attach();
    // ytd-shorts is created lazily when entering Shorts from another page; re-attach then.
    document.addEventListener('yt-navigate-finish', attach);
    // Safety net for URL changes that fire neither event nor mutation.
    setInterval(schedule, 1000);
    schedule();
    return () => observer && observer.disconnect();
  }

  const adapter = {
    name: 'youtube-shorts',
    matches: loc => /(^|\.)youtube\.com$/.test(loc.hostname),
    isFeedPage: () => !!videoIdFromPath(),
    getActiveVideoId: () => videoIdFromPath(),
    readMetadata,
    waitForMetadata,
    getVideo,
    goNext: () => move(1),
    goPrev: () => move(-1),
    scrollBy,
    onActiveChange
  };

  globalThis.SG_ADAPTERS = globalThis.SG_ADAPTERS || [];
  globalThis.SG_ADAPTERS.push(adapter);
})();
