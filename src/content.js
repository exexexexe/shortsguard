/*
 * ShortsGuard content core. Platform-agnostic: everything platform-specific
 * goes through the adapter (see adapters/youtube.js). Loaded after detect.js,
 * selectors.js and the adapters.
 */
(function () {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;
  const D = globalThis.SGDetect;

  const adapter = (globalThis.SG_ADAPTERS || []).find(a => a.matches(location));
  if (!adapter) return;

  // Content-side ceiling per background request. The background aborts its own fetches at 1.5s;
  // this also covers a background that never answers.
  const LAYER_TIMEOUT_MS = 2000;
  const METADATA_WAIT_MS = 1200;

  const cfg = {
    settings: { enabled: true, strictness: 2, debug: false },
    compiled: D.compileRules({}),
    blocklist: new Set(),
    allowChannels: new Set(),
    allowVideos: new Set()
  };
  let ready = null;

  async function loadConfig() {
    const got = await api.storage.local.get(['rules', 'settings', 'blocklist', 'allow']);
    cfg.settings = Object.assign({ enabled: true, strictness: 2, debug: false }, got.settings);
    cfg.compiled = D.compileRules(got.rules || {});
    cfg.blocklist = new Set((got.blocklist || []).map(b => D.normalizeHandle(b.handle || b)));
    const allow = got.allow || {};
    cfg.allowChannels = new Set((allow.channels || []).map(D.normalizeHandle));
    cfg.allowVideos = new Set(allow.videos || []);
  }

  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.rules || changes.settings || changes.blocklist || changes.allow) ready = loadConfig();
  });

  function log(...args) {
    if (cfg.settings.debug) console.log('%c[ShortsGuard]', 'color:#e5484d;font-weight:bold', ...args);
  }

  function send(msg, timeoutMs) {
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), timeoutMs || LAYER_TIMEOUT_MS);
      Promise.resolve(api.runtime.sendMessage(msg)).then(
        r => { clearTimeout(timer); resolve(r); },
        e => { clearTimeout(timer); resolve({ ok: false, error: String(e && e.message || e) }); }
      );
    });
  }

  // ---------- mute handling ----------
  // The Shorts player is one <video> reused for every Short, so a mute we apply must be
  // undone once the next Short is cleared, or the whole feed goes silent.
  let mutedByUs = null; // { video, wasMuted }

  function muteActive() {
    const v = adapter.getVideo();
    if (!v) return;
    if (!mutedByUs) mutedByUs = { video: v, wasMuted: v.muted };
    v.muted = true;
  }

  function restoreMute() {
    if (!mutedByUs) return;
    const { video, wasMuted } = mutedByUs;
    mutedByUs = null;
    if (video && video.isConnected) video.muted = wasMuted;
    const cur = adapter.getVideo();
    if (cur && cur !== video) cur.muted = wasMuted;
  }

  // ---------- skipping ----------

  function skipFrom(videoId) {
    const how = adapter.goNext();
    log('skip via', how);
    // If the active Short didn't change, try the next method.
    setTimeout(() => {
      if (adapter.getActiveVideoId() !== videoId) return;
      log('skip retry: scroll container');
      if (!adapter.scrollBy(1)) adapter.goNext();
    }, 700);
  }

  // ---------- pipeline ----------

  let seq = 0;

  async function handleShort(videoId) {
    const token = ++seq;
    await ready;
    if (!cfg.settings.enabled) {
      restoreMute();
      return;
    }
    const t0 = performance.now();
    const timings = {};
    const isCurrent = () => token === seq && adapter.getActiveVideoId() === videoId;

    if (cfg.allowVideos.has(videoId)) {
      restoreMute();
      log(videoId, 'PASS (video allowlisted)');
      return;
    }

    const cached = await send({ type: 'getVerdict', videoId }, 500);
    timings.cache = Math.round(performance.now() - t0);
    if (cached && cached.block != null && !cached.error) {
      log(videoId, cached.block ? 'BLOCK (cached)' : 'PASS (cached)', cached.reason || '', timings);
      if (cached.block && isCurrent()) block(videoId, cached, true);
      else if (!cached.block) restoreMute();
      return;
    }

    const meta = await adapter.waitForMetadata(videoId, METADATA_WAIT_MS);
    timings.metadataWait = Math.round(performance.now() - t0);
    if (token !== seq) return;

    const handle = D.normalizeHandle(meta.channelHandle);
    if (handle && cfg.allowChannels.has(handle)) {
      restoreMute();
      log(videoId, 'PASS (channel allowlisted)', handle);
      return;
    }

    const strictness = Number(cfg.settings.strictness);
    const p = D.createPipeline();
    const info = { videoId, title: meta.title, channel: meta.channelName, handle };
    let partial = false;
    let v;

    let t = performance.now();
    v = p.add('metadata', D.detectMetadata(meta, cfg.compiled));
    if (!v.block) v = p.add('channel', D.detectChannel(handle, cfg.compiled, cfg.blocklist));
    timings.metadata = +(performance.now() - t).toFixed(2);

    if (!v.block) {
      // Cheap layers passed: let this Short be heard while the slower layers run.
      restoreMute();

      if (strictness >= 1) {
        t = performance.now();
        const data = await send({ type: 'getVideoData', videoId });
        timings.description = Math.round(performance.now() - t);
        if (data && data.ok) {
          if (!info.title) info.title = data.title;
          if (!info.handle && data.channelHandle) info.handle = D.normalizeHandle(data.channelHandle);
          if (!info.channel) info.channel = data.author;
          if (!handle && info.handle) {
            if (cfg.allowChannels.has(info.handle)) {
              log(videoId, 'PASS (channel allowlisted)', info.handle);
              return;
            }
            v = p.add('channel', D.detectChannel(info.handle, cfg.compiled, cfg.blocklist));
          }
          if (!v.block) v = p.add('description', D.detectDescription(data, cfg.compiled));
        } else {
          partial = true;
          log(videoId, 'description layer skipped:', data && data.error);
        }
      }

      if (!v.block && strictness >= 2) {
        t = performance.now();
        const tr = await send({ type: 'getTranscript', videoId }, LAYER_TIMEOUT_MS * 2);
        timings.transcript = Math.round(performance.now() - t);
        if (tr && tr.ok && tr.text) {
          v = p.add('transcript', D.detectTranscript(tr.text, cfg.compiled));
          timings.transcriptSource = tr.source;
        } else if (tr && tr.ok && tr.none) {
          timings.transcriptSource = 'no captions';
        } else {
          partial = true;
          log(videoId, 'transcript layer skipped:', tr && tr.error);
        }
      }
    }

    timings.total = Math.round(performance.now() - t0);
    const verdict = { block: v.block, reason: v.reason, layer: v.layer, matches: v.matches };
    log(videoId, v.block ? 'BLOCK' : 'PASS', v.reason || '', { layers: p.layersRun, signals: p.signals, timings, meta });

    // Don't cache a pass that skipped a layer because of a failed fetch; it gets another try next time.
    if (v.block || !partial) send({ type: 'putVerdict', videoId, verdict: Object.assign({}, verdict, info) }, 1000);

    if (v.block) {
      if (isCurrent()) block(videoId, Object.assign({}, verdict, info), false);
      else send({ type: 'recordBlock', item: Object.assign({}, verdict, info) }, 1000);
    }
  }

  function block(videoId, verdict, fromCache) {
    muteActive();
    toast(verdict, videoId);
    skipFrom(videoId);
    send({ type: 'recordBlock', item: Object.assign({}, verdict, { videoId, cached: fromCache }) }, 1000).then(r => {
      if (r && r.autoBlocked) log('auto-blocked channel', r.autoBlocked);
    });
  }

  // ---------- toast ----------

  let toastHost = null;
  let toastTimer = null;

  function toast(verdict, videoId) {
    if (!toastHost || !toastHost.isConnected) {
      toastHost = document.createElement('div');
      toastHost.id = 'shortsguard-toast';
      toastHost.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;';
      const root = toastHost.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = `
        .t{display:flex;align-items:center;gap:12px;max-width:min(520px,92vw);padding:10px 12px 10px 14px;
           border-radius:10px;background:rgba(20,20,22,.94);color:#f2f2f2;font:13px/1.35 system-ui,sans-serif;
           box-shadow:0 6px 24px rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.08)}
        .m{flex:1;min-width:0}
        .h{font-weight:600;color:#ff6b6b}
        .r{opacity:.85;word-break:break-word}
        button{flex:none;font:600 12px system-ui,sans-serif;padding:6px 10px;border-radius:7px;border:0;
           background:#f2f2f2;color:#111;cursor:pointer}
        button:hover{background:#fff}
        .x{background:transparent;color:#aaa;padding:4px 6px}
        .x:hover{background:transparent;color:#fff}`;
      const box = document.createElement('div');
      box.className = 't';
      box.innerHTML = '<div class="m"><div class="h">Blocked by ShortsGuard</div><div class="r"></div></div>' +
        '<button class="u" type="button">Undo / Allow</button><button class="x" type="button" aria-label="Dismiss">✕</button>';
      root.append(style, box);
      root.querySelector('.x').addEventListener('click', hideToast);
      document.documentElement.appendChild(toastHost);
    }
    const root = toastHost.shadowRoot;
    root.querySelector('.r').textContent = 'Blocked: ' + verdict.reason;
    const undo = root.querySelector('.u');
    undo.onclick = async () => {
      hideToast();
      cfg.allowVideos.add(videoId);
      await send({ type: 'allowVideo', videoId }, 1000);
      log(videoId, 'allowed by user, going back');
      adapter.goPrev();
    };
    toastHost.style.display = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 6000);
  }

  function hideToast() {
    if (toastHost) toastHost.style.display = 'none';
  }

  // ---------- start ----------

  ready = loadConfig();
  adapter.onActiveChange(id => {
    handleShort(id).catch(e => console.warn('[ShortsGuard] pipeline error', e));
  });
})();
