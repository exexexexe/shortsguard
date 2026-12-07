'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/ytparse.js');

const playerResponse = {
  playabilityStatus: { status: 'OK' },
  videoDetails: {
    videoId: 'abc123XYZ_-',
    title: 'Skit "with" {braces}',
    author: 'Jake Laughs',
    channelId: 'UCabcdefghijklmnopqrstuv',
    shortDescription: 'Use code JAKE → https://packdraw.com/?ref=jake\nend }',
    keywords: ['comedy', 'packdraw']
  },
  microformat: { playerMicroformatRenderer: { ownerProfileUrl: 'http://www.youtube.com/@jakelaughs' } },
  paidContentOverlay: { paidContentOverlayRenderer: { text: { simpleText: 'Includes paid promotion' } } },
  captions: {
    playerCaptionsTracklistRenderer: {
      captionTracks: [
        { baseUrl: 'https://www.youtube.com/api/timedtext?v=abc&lang=de', languageCode: 'de', kind: 'asr' },
        { baseUrl: 'https://www.youtube.com/api/timedtext?v=abc&lang=en&kind=asr', languageCode: 'en', kind: 'asr' }
      ]
    }
  }
};

const html = '<html><script>var ytInitialPlayerResponse = ' + JSON.stringify(playerResponse) + ';var meta = {"x":1};</script></html>';

test('extracts ytInitialPlayerResponse with braces and quotes inside strings', () => {
  const pr = P.extractJsonAssignment(html, 'ytInitialPlayerResponse');
  assert.equal(pr.videoDetails.title, 'Skit "with" {braces}');
  assert.equal(P.extractJsonAssignment('<html>nothing</html>', 'ytInitialPlayerResponse'), null);
});

test('parsePlayerResponse pulls description, links, handle, paid flag and tracks', () => {
  const info = P.parsePlayerResponse(P.extractJsonAssignment(html, 'ytInitialPlayerResponse'));
  assert.equal(info.videoId, 'abc123XYZ_-');
  assert.equal(info.channelHandle, '@jakelaughs');
  assert.match(info.description, /Use code JAKE/);
  assert.deepEqual(info.links, ['https://packdraw.com/?ref=jake']);
  assert.equal(info.paidPromotion, true);
  assert.equal(info.captionTracks.length, 2);
  assert.equal(P.pickCaptionTrack(info.captionTracks).lang, 'en');
});

test('no captions -> empty track list, pick returns null', () => {
  const info = P.parsePlayerResponse({ videoDetails: { videoId: 'x' } });
  assert.deepEqual(info.captionTracks, []);
  assert.equal(P.pickCaptionTrack(info.captionTracks), null);
});

test('parseTimedText handles json3, srv1 XML and srv3 XML', () => {
  const json3 = JSON.stringify({ events: [{ segs: [{ utf8: 'let me spin' }, { utf8: ' one' }] }, { segs: [{ utf8: '\n' }] }, { segs: [{ utf8: 'on packdraw' }] }] });
  assert.equal(P.parseTimedText(json3), 'let me spin one on packdraw');
  const xml = '<?xml version="1.0"?><transcript><text start="0" dur="1">let me &amp;#39;spin&amp;#39;</text><text start="1">on <b>pack</b>draw &amp;amp; win</text></transcript>';
  assert.equal(P.parseTimedText(xml.replace(/&amp;/g, '&')), "let me 'spin' on packdraw & win");
  // srv3, as returned for Shorts (format="3", double-encoded entities, empty <p> spacers).
  const srv3 = '<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><head><ws id="0"/></head><body>' +
    '<w t="0" id="1"/><p t="100" d="2500" w="1"><s>hold</s><s t="200"> on</s></p>' +
    '<p t="1190" d="1410" w="1" a="1">\n</p>' +
    '<p t="1200" d="2800" w="1"><s>LET&amp;#39;S</s><s t="200"> spin</s><s t="500"> on</s><s t="700"> packdraw</s></p>' +
    '<p t="4000" d="900">&amp;gt;&amp;gt; no way</p></body></timedtext>';
  assert.equal(P.parseTimedText(srv3), "hold on LET'S spin on packdraw >> no way");
  assert.equal(P.parseTimedText(''), '');
});
