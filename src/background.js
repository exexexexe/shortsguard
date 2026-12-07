/*
 * ShortsGuard background. Firefox loads it as an event page (manifest
 * background.scripts, after ytparse.js); Chromium loads it as a service worker.
 * Owns storage defaults, stats, the verdict cache, channel auto-blocking and
 * all network fetches (watch page, captions, transcript).
 */
'use strict';

if (typeof SGParse === 'undefined' && typeof importScripts === 'function') importScripts('ytparse.js');

const api = globalThis.browser || globalThis.chrome;

const FETCH_TIMEOUT_MS = 1500;
const CACHE_MAX = 4000;
const RECENT_MAX = 20;
const AUTO_BLOCK_AFTER = 3;

const DEFAULT_SETTINGS = { enabled: true, strictness: 2, debug: false };

// ---------- storage ----------

async function loadDefaultRules() {
  const res = await fetch(api.runtime.getURL('rules.json'));
  return res.json();
}

async function ensureDefaults() {
  const cur = await api.storage.local.get(['rules', 'settings', 'blocklist', 'allow', 'stats', 'recent', 'channelFlags', 'configVersion']);
  const patch = {};
  if (!cur.rules) patch.rules = await loadDefaultRules();
  if (!cur.settings) patch.settings = DEFAULT_SETTINGS;
  else patch.settings = Object.assign({}, DEFAULT_SETTINGS, cur.settings);
  if (!Array.isArray(cur.blocklist)) patch.blocklist = [];
  if (!cur.allow) patch.allow = { channels: [], videos: [] };
  if (!cur.stats) patch.stats = { total: 0, day: today(), today: 0 };
  if (!Array.isArray(cur.recent)) patch.recent = [];
  if (!cur.channelFlags) patch.channelFlags = {};
  if (cur.configVersion == null) patch.configVersion = 1;
  await api.storage.local.set(patch);
}

function today() {
  const d = new Date();
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

function normHandle(h) {
  h = String(h || '').trim().toLowerCase();
  if (!h) return '';
  return h.startsWith('@') || /^uc[\w-]{20,}$/.test(h) ? h : '@' + h;
}

async function bumpConfigVersion() {
  const { configVersion = 1 } = await api.storage.local.get('configVersion');
  await api.storage.local.set({ configVersion: configVersion + 1 });
}

// Serialize read-modify-write updates so concurrent messages don't clobber each other.
let queue = Promise.resolve();
function serial(fn) {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
}

// ---------- verdict cache (one key per video: "v:<id>") ----------

async function getVerdict(videoId) {
  const key = 'v:' + videoId;
  const got = await api.storage.local.get([key, 'configVersion']);
  const v = got[key];
  if (!v || v.cv !== got.configVersion) return null;
  return v;
}

let putsSincePrune = 0;
async function putVerdict(videoId, verdict) {
  const { configVersion } = await api.storage.local.get('configVersion');
  await api.storage.local.set({ ['v:' + videoId]: Object.assign({}, verdict, { cv: configVersion, at: Date.now() }) });
  if (++putsSincePrune >= 200) {
    putsSincePrune = 0;
    pruneCache();
  }
}

async function pruneCache() {
  const all = await api.storage.local.get(null);
  const keys = Object.keys(all).filter(k => k.startsWith('v:'));
  if (keys.length <= CACHE_MAX) return;
  keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0));
  await api.storage.local.remove(keys.slice(0, keys.length - CACHE_MAX));
}

async function clearCache() {
  const all = await api.storage.local.get(null);
  await api.storage.local.remove(Object.keys(all).filter(k => k.startsWith('v:')));
}

// ---------- stats, recent list, auto-block ----------

function recordBlock(item) {
  return serial(async () => {
    const got = await api.storage.local.get(['stats', 'recent', 'channelFlags', 'blocklist', 'allow']);
    const stats = got.stats || { total: 0, day: today(), today: 0 };
    if (stats.day !== today()) {
      stats.day = today();
      stats.today = 0;
    }
    stats.total++;
    stats.today++;

    const recent = (got.recent || []).filter(r => r.videoId !== item.videoId);
    recent.unshift({
      videoId: item.videoId,
      title: item.title || '',
      channel: item.channel || '',
      handle: normHandle(item.handle),
      reason: item.reason,
      layer: item.layer,
      at: Date.now()
    });
    recent.length = Math.min(recent.length, RECENT_MAX);

    const patch = { stats, recent };
    let autoBlocked = null;

    // Count distinct flagged videos per channel from content layers (not the channel layer itself).
    const handle = normHandle(item.handle);
    if (handle && item.layer !== 'channel' && !item.cached) {
      const flags = got.channelFlags || {};
      const ids = new Set(flags[handle] || []);
      ids.add(item.videoId);
      flags[handle] = Array.from(ids).slice(-10);
      patch.channelFlags = flags;
      const allowed = ((got.allow || {}).channels || []).includes(handle);
      const blocklist = got.blocklist || [];
      if (ids.size >= AUTO_BLOCK_AFTER && !allowed && !blocklist.some(b => b.handle === handle)) {
        blocklist.push({ handle, source: 'auto', added: Date.now(), note: ids.size + ' flagged videos' });
        patch.blocklist = blocklist;
        autoBlocked = handle;
      }
    }
    await api.storage.local.set(patch);
    if (autoBlocked) await bumpConfigVersion();
    return { autoBlocked };
  });
}

function setChannel(handle, action) {
  handle = normHandle(handle);
  if (!handle) return Promise.resolve({ ok: false });
  return serial(async () => {
    const got = await api.storage.local.get(['blocklist', 'allow']);
    let blocklist = got.blocklist || [];
    const allow = got.allow || { channels: [], videos: [] };
    if (action === 'block') {
      allow.channels = allow.channels.filter(h => h !== handle);
      if (!blocklist.some(b => b.handle === handle)) blocklist.push({ handle, source: 'user', added: Date.now() });
    } else if (action === 'allow') {
      blocklist = blocklist.filter(b => b.handle !== handle);
      if (!allow.channels.includes(handle)) allow.channels.push(handle);
    } else if (action === 'unallow') {
      allow.channels = allow.channels.filter(h => h !== handle);
    }
    await api.storage.local.set({ blocklist, allow });
    await bumpConfigVersion();
    return { ok: true };
  });
}

function allowVideo(videoId) {
  return serial(async () => {
    const { allow = { channels: [], videos: [] } } = await api.storage.local.get('allow');
    if (!allow.videos.includes(videoId)) allow.videos.push(videoId);
    allow.videos = allow.videos.slice(-1000);
    await api.storage.local.set({ allow });
    await api.storage.local.remove('v:' + videoId);
    return { ok: true };
  });
}

// ---------- fetching ----------

async function fetchWithTimeout(url, init) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, Object.assign({ credentials: 'include', signal: ctrl.signal }, init));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

// The ANDROID client's player response is small (~100 ms), carries the description and
// caption tracks whose timedtext URLs work without a PO token. The web client's do not
// (they return an empty body), and the web player answers UNPLAYABLE without cookies.
// Bump the version if YouTube starts rejecting it.
const ANDROID_CLIENT = { clientName: 'ANDROID', clientVersion: '20.10.38', androidSdkVersion: 30, hl: 'en' };

async function playerViaApi(videoId) {
  const raw = await fetchWithTimeout('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: ANDROID_CLIENT }, videoId })
  });
  const info = SGParse.parsePlayerResponse(JSON.parse(raw));
  if (!info || info.playability !== 'OK') throw new Error('player api: ' + (info ? info.playability : 'bad response'));
  info.source = 'player api';
  return info;
}

// Fallback: the 1.5 MB watch page. Slower, and its caption URLs usually need a PO token.
async function playerViaWatchPage(videoId) {
  const html = await fetchWithTimeout('https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) + '&hl=en&bpctr=9999999999&has_verified=1');
  const info = SGParse.parsePlayerResponse(SGParse.extractJsonAssignment(html, 'ytInitialPlayerResponse'));
  if (!info) throw new Error('no ytInitialPlayerResponse (consent or bot page?)');
  info.source = 'watch page';
  return info;
}

// Recent player lookups, so the transcript layer reuses the description layer's fetch.
const playerMemo = new Map();

function getPlayerInfo(videoId) {
  if (playerMemo.has(videoId)) return playerMemo.get(videoId);
  const p = playerViaApi(videoId).catch(e1 =>
    playerViaWatchPage(videoId).catch(e2 => {
      throw new Error(e1.message + '; ' + e2.message);
    })
  );
  playerMemo.set(videoId, p);
  if (playerMemo.size > 30) playerMemo.delete(playerMemo.keys().next().value);
  p.catch(() => playerMemo.delete(videoId));
  return p;
}

async function getVideoData(videoId) {
  const t0 = Date.now();
  try {
    const info = await getPlayerInfo(videoId);
    return {
      ok: true,
      ms: Date.now() - t0,
      source: info.source,
      title: info.title,
      author: info.author,
      channelHandle: info.channelHandle,
      channelId: info.channelId,
      description: info.description,
      keywords: info.keywords,
      links: info.links,
      paidPromotion: info.paidPromotion,
      hasCaptions: info.captionTracks.length > 0
    };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: String(e && e.message || e) };
  }
}

async function getTranscript(videoId) {
  const t0 = Date.now();
  let info;
  try {
    info = await getPlayerInfo(videoId);
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: e && e.message || String(e) };
  }
  const track = SGParse.pickCaptionTrack(info.captionTracks, 'en');
  if (!track) return { ok: true, ms: Date.now() - t0, text: '', none: true };
  try {
    const text = SGParse.parseTimedText(await fetchWithTimeout(track.url, { credentials: 'omit' }));
    if (text) return { ok: true, ms: Date.now() - t0, source: 'timedtext (' + info.source + ')', lang: track.lang, text };
    return { ok: false, ms: Date.now() - t0, error: 'timedtext empty (PO token required?)' };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: 'timedtext: ' + (e && e.message || e) };
  }
}

// ---------- messaging ----------

const handlers = {
  getVideoData: m => getVideoData(m.videoId),
  getTranscript: m => getTranscript(m.videoId),
  getVerdict: m => getVerdict(m.videoId),
  putVerdict: m => putVerdict(m.videoId, m.verdict),
  recordBlock: m => recordBlock(m.item),
  setChannel: m => setChannel(m.handle, m.action),
  allowVideo: m => allowVideo(m.videoId),
  clearCache: () => clearCache().then(() => ({ ok: true })),
  configChanged: () => bumpConfigVersion().then(() => ({ ok: true })),
  resetRules: () => loadDefaultRules().then(rules => api.storage.local.set({ rules })).then(bumpConfigVersion).then(() => ({ ok: true }))
};

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const h = msg && handlers[msg.type];
  if (!h) return false;
  Promise.resolve()
    .then(() => h(msg, sender))
    .then(r => sendResponse(r == null ? null : r), e => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

api.runtime.onInstalled.addListener(() => ensureDefaults());
api.runtime.onStartup && api.runtime.onStartup.addListener(() => ensureDefaults());
ensureDefaults();
