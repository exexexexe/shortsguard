'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/detect.js');
const rules = require('../rules.json');
const F = require('./fixtures.js');

const C = D.compileRules(rules);
const run = (fx, opts) => D.classify(fx, C, opts);

test('direct slots video is blocked by metadata', () => {
  const v = run(F.directSlots);
  assert.equal(v.block, true);
  assert.equal(v.layer, 'metadata');
  assert.match(v.reason, /^Metadata: /);
  assert.deepEqual(v.layersRun, ['metadata']); // stopped at the first match
});

test('skit with a spoken Packdraw plug is only caught by the transcript', () => {
  const v = run(F.skitTranscriptOnly);
  assert.equal(v.block, true);
  assert.equal(v.layer, 'transcript');
  assert.match(v.reason, /pack draw/);
  assert.deepEqual(v.layersRun, ['metadata', 'channel', 'description', 'transcript']);

  // Medium strictness skips the transcript, so it passes.
  assert.equal(run(F.skitTranscriptOnly, { strictness: 1 }).block, false);
});

test('affiliate code in the description only is blocked by the description layer', () => {
  const v = run(F.affiliateDescriptionOnly);
  assert.equal(v.block, true);
  assert.equal(v.layer, 'description');
  assert.match(v.reason, /^Description: /);
  assert.match(v.reason, /duelbits/);
  // Low strictness = metadata only: passes.
  assert.equal(run(F.affiliateDescriptionOnly, { strictness: 0 }).block, false);
});

test('ambiguous "stake" plus an affiliate pattern blocks, naming both signals', () => {
  const v = run(F.ambiguousPlusAffiliate);
  assert.equal(v.block, true);
  assert.equal(v.layer, 'description');
  assert.match(v.reason, /"stake"/);
  assert.match(v.reason, /affiliate "promo code"/);
  // Title alone (one ambiguous word) is not enough.
  assert.equal(run(F.ambiguousPlusAffiliate, { strictness: 0 }).block, false);
});

test('"stake" meaning steak passes through', () => {
  const v = run(F.steak);
  assert.equal(v.block, false, v.reason);
});

test('chess "duel" passes through', () => {
  const v = run(F.chessDuel);
  assert.equal(v.block, false, v.reason);
});

test('car "crash" passes through', () => {
  assert.equal(run(F.carCrash).block, false);
});

test('ordinary sponsor code with a paid-promotion label passes through', () => {
  const v = run(F.normalSponsor);
  assert.equal(v.block, false, v.reason);
});

test('blocklisted channel is blocked by the channel layer', () => {
  const v = run(F.blocklisted, { blocklist: ['@VibesClips'] });
  assert.equal(v.block, true);
  assert.equal(v.layer, 'channel');
  assert.match(v.reason, /channel on blocklist "@vibesclips"/);
  assert.equal(run(F.blocklisted).block, false);
});

test('starter list channel is blocked', () => {
  const v = run({ title: 'hi', channelHandle: '@Stake' });
  assert.equal(v.block, true);
  assert.match(v.reason, /starter list/);
});

test('ambiguous term plus a blocklisted channel blocks via the channel', () => {
  const v = run({ title: 'crazy duel', channelHandle: '@someone' }, { blocklist: ['@someone'] });
  assert.equal(v.block, true);
});

test('two ambiguous words including a site name block; two plain ambiguous words do not', () => {
  assert.equal(run({ title: 'one more spin on duel' }, { strictness: 0 }).block, true);
  assert.equal(run({ title: 'in most cases the spin is fine' }, { strictness: 0 }).block, false);
});

test('domains are strong even for ambiguous names, written or spoken', () => {
  for (const text of ['go to stake.com now', 'check out stake dot us', 'link: https://duel.com/r/abc', 'join DUEL.GG']) {
    const v = run({ title: 'x', description: text }, { strictness: 1 });
    assert.equal(v.block, true, text);
    assert.match(v.reason, /domain/, text);
  }
});

test('a sentence break is not read as a domain', () => {
  assert.equal(run({ title: 'x', transcript: 'he won the duel. game over' }).block, false);
  assert.equal(run({ title: 'x', transcript: 'what is at stake us vs them' }).block, false);
});

test('word boundaries: substrings of other words do not match', () => {
  for (const title of ['Mistakes I made', 'Shuffleboard trick shot', 'Slotted spoon review', 'Casinos of history: architecture']) {
    const v = run({ title }, { strictness: 0 });
    if (title.startsWith('Casinos')) assert.equal(v.block, true, 'plural "casinos" should match');
    else assert.equal(v.block, false, title + ' -> ' + v.reason);
  }
});

test('separators are flexible and matching is case/diacritic-insensitive', () => {
  assert.equal(run({ title: 'BC GAME giveaway' }, { strictness: 0 }).block, true);
  assert.equal(run({ title: 'keydrop vs Key-Drop' }, { strictness: 0 }).block, true);
  assert.equal(run({ title: 'CÁSINO night' }, { strictness: 0 }).block, true);
  assert.equal(run({ title: 'ｓｌｏｔｓ' }, { strictness: 0 }).block, true); // fullwidth
});

test('glued hashtags and handles match by substring', () => {
  assert.equal(run({ title: 'lol', hashtags: ['#packdrawwins'] }, { strictness: 0 }).block, true);
  assert.equal(run({ title: 'lol', channelHandle: '@roobetclips' }, { strictness: 0 }).block, true);
  // Ambiguous words only match a whole hashtag, and alone stay weak.
  assert.equal(run({ title: 'lol', hashtags: ['#stakeout'] }, { strictness: 0 }).block, false);
});

test('reddit /r/ links are not affiliate links', () => {
  const v = run({ title: 'a stake', description: 'discuss at reddit.com/r/cooking' }, { strictness: 1 });
  assert.equal(v.block, false, v.reason);
});

test('every block carries a layer and a reason', () => {
  for (const [name, fx] of Object.entries(F)) {
    const v = run(fx, { blocklist: ['@vibesclips'] });
    if (v.block) {
      assert.ok(D.LAYERS.includes(v.layer), name);
      assert.ok(v.reason.length > 0, name);
    }
  }
});

test('bad user regex in affiliatePatterns is ignored, not fatal', () => {
  const c = D.compileRules(Object.assign({}, rules, { affiliatePatterns: ['(unclosed', 'use code'] }));
  assert.equal(c.affiliate.length, 1);
});

test('normalizeHandle', () => {
  assert.equal(D.normalizeHandle('Stake'), '@stake');
  assert.equal(D.normalizeHandle('https://www.youtube.com/@PackDraw/shorts'), '@packdraw');
  assert.equal(D.normalizeHandle('/channel/UCabcdefghijklmnopqrstuv'), 'ucabcdefghijklmnopqrstuv');
});

test('metadata + channel layers are fast', () => {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 1000; i++) {
    D.detectMetadata(F.chessDuel, C);
    D.detectChannel(F.chessDuel.channelHandle, C, new Set());
  }
  const perShortMs = Number(process.hrtime.bigint() - t0) / 1e6 / 1000;
  assert.ok(perShortMs < 2, 'metadata layers took ' + perShortMs.toFixed(3) + 'ms');
});
