/*
 * Pure parsers for YouTube responses (no DOM, no fetch). Used by the background
 * and by the Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SGParse = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** Pull the object literal assigned to `name` out of a page's inline scripts. */
  function extractJsonAssignment(html, name) {
    const re = new RegExp('(?:var\\s+|window\\[["\']|\\b)' + name + '["\']?\\]?\\s*=\\s*\\{');
    const m = re.exec(html);
    if (!m) return null;
    const start = m.index + m[0].length - 1;
    const end = matchBrace(html, start);
    if (end < 0) return null;
    try {
      return JSON.parse(html.slice(start, end + 1));
    } catch (e) {
      return null;
    }
  }

  // Index of the brace closing the one at `start`, skipping over JSON strings.
  function matchBrace(s, start) {
    let depth = 0;
    let inStr = false;
    for (let i = start; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (inStr) {
        if (c === 92) i++; // backslash
        else if (c === 34) inStr = false;
        continue;
      }
      if (c === 34) inStr = true;
      else if (c === 123) depth++;
      else if (c === 125 && --depth === 0) return i;
    }
    return -1;
  }

  function extractLinks(text) {
    return Array.from(new Set(String(text || '').match(/\bhttps?:\/\/[^\s<>"')]+/gi) || []));
  }

  /** Summarize ytInitialPlayerResponse into what the detection layers need. */
  function parsePlayerResponse(pr) {
    if (!pr || typeof pr !== 'object') return null;
    const vd = pr.videoDetails || {};
    const mf = (pr.microformat && pr.microformat.playerMicroformatRenderer) || {};
    const description = vd.shortDescription || (mf.description && mf.description.simpleText) || '';
    const tracks = (((pr.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks || []).map(t => ({
      url: t.baseUrl,
      lang: t.languageCode || '',
      kind: t.kind || '',
      name: (t.name && (t.name.simpleText || (t.name.runs || []).map(r => r.text).join(''))) || ''
    })).filter(t => t.url);
    const handleMatch = String(mf.ownerProfileUrl || '').match(/\/(@[^/?#]+)/);
    return {
      videoId: vd.videoId || '',
      title: vd.title || '',
      author: vd.author || mf.ownerChannelName || '',
      channelId: vd.channelId || mf.externalChannelId || '',
      channelHandle: handleMatch ? decodeURIComponent(handleMatch[1]) : '',
      description,
      keywords: Array.isArray(vd.keywords) ? vd.keywords : [],
      links: extractLinks(description),
      paidPromotion: !!(pr.paidContentOverlay && pr.paidContentOverlay.paidContentOverlayRenderer),
      playability: (pr.playabilityStatus && pr.playabilityStatus.status) || '',
      captionTracks: tracks
    };
  }

  /** Prefer manual English, then auto English, then any manual track, then anything. */
  function pickCaptionTrack(tracks, preferLang) {
    if (!tracks || !tracks.length) return null;
    const lang = (preferLang || 'en').toLowerCase();
    const isLang = t => t.lang.toLowerCase().split('-')[0] === lang;
    return tracks.find(t => isLang(t) && t.kind !== 'asr') ||
      tracks.find(t => isLang(t)) ||
      tracks.find(t => t.kind !== 'asr') ||
      tracks[0];
  }

  function decodeEntities(s) {
    return s
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }

  /** Timedtext body in json3 or XML (srv1/srv3) format -> plain text. */
  function parseTimedText(body) {
    body = String(body || '').trim();
    if (!body) return '';
    if (body[0] === '{') {
      try {
        const j = JSON.parse(body);
        return (j.events || [])
          .map(ev => (ev.segs || []).map(s => s.utf8 || '').join(''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
      } catch (e) {
        return '';
      }
    }
    // srv1: <text>…</text>. srv3 (format="3"): <p><s>word</s><s> word</s></p>.
    // Entities arrive double-encoded ("&amp;#39;"), so decode twice.
    const parts = [];
    const re = /<(text|p)\b[^>]*>([\s\S]*?)<\/\1>/g;
    let m;
    while ((m = re.exec(body))) {
      const t = decodeEntities(decodeEntities(m[2].replace(/<[^>]+>/g, '')));
      if (t.trim()) parts.push(t);
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  return {
    extractJsonAssignment,
    extractLinks,
    parsePlayerResponse,
    pickCaptionTrack,
    parseTimedText
  };
});
