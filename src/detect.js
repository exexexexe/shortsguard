/*
 * ShortsGuard detection core. Pure and DOM-free: works in content scripts,
 * the background and plain Node (module.exports).
 *
 * A layer scans its text and returns signals. Signals add up across layers and
 * evaluate() turns the running list into a verdict:
 *   strong signal (site, term, domain, blocklisted channel)  -> block
 *   ambiguous word + any non-ambiguous signal (affiliate, paid promo, ...) -> block
 *   two distinct ambiguous words, at least one of them a site name ("duel", "stake") -> block
 *   anything else -> pass
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SGDetect = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LAYERS = ['metadata', 'channel', 'description', 'transcript'];
  const LAYER_LABELS = {
    metadata: 'Metadata',
    channel: 'Channel',
    description: 'Description',
    transcript: 'Transcript'
  };

  function normalize(text) {
    return String(text || '')
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase();
  }

  function compact(text) {
    return normalize(text).replace(/[^\p{L}\p{N}]/gu, '');
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // "bc.game" -> bc[\s._-]*game so "bc game", "bcgame" and "bc.game" all match.
  // A trailing optional s/es covers plurals ("casinos", "slot machines").
  function termPattern(term) {
    const parts = normalize(term).trim().split(/[\s._-]+/).filter(Boolean).map(escapeRe);
    return parts.join('[\\s._-]*') + '(?:e?s)?';
  }

  // A written or spoken dot: "stake.com" or "stake dot com". No spaces around a written dot,
  // so a sentence break ("won the duel. Game over") isn't read as duel.game.
  const DOT = '(?:\\.|\\s+dot\\s+)';

  function dottedPattern(term) {
    return normalize(term).trim().split('.').map(p => escapeRe(p).replace(/-/g, '-?')).join(DOT);
  }

  function wrapBoundary(src) {
    return new RegExp('(?<![\\p{L}\\p{N}])' + src + '(?![\\p{L}\\p{N}])', 'u');
  }

  function boundaryRe(term) {
    return wrapBoundary(termPattern(term));
  }

  function uniq(list) {
    return Array.from(new Set((list || []).map(s => normalize(s).trim()).filter(Boolean)));
  }

  function compileRules(rules) {
    rules = rules || {};
    const ambiguous = new Set(uniq(rules.ambiguous));
    const siteSet = new Set(uniq(rules.sites));
    const tlds = uniq(rules.domainTlds && rules.domainTlds.length ? rules.domainTlds : ['com', 'gg', 'io', 'us', 'bet']);

    const entry = (term, kind) => {
      // "stake.us" must not fire on the phrase "stake us": dotted names whose base is an
      // ambiguous word need a real dot (or spoken "dot").
      const dottedAmbiguous = term.includes('.') && ambiguous.has(term.split('.')[0]);
      return {
        term,
        kind,
        ambiguous: ambiguous.has(term),
        isSite: siteSet.has(term),
        re: dottedAmbiguous ? wrapBoundary(dottedPattern(term)) : boundaryRe(term),
        compact: dottedAmbiguous ? null : compact(term)
      };
    };

    const sites = Array.from(siteSet).map(t => entry(t, 'site'));
    const terms = uniq(rules.terms).filter(t => !siteSet.has(t)).map(t => entry(t, 'term'));
    // Ambiguous words not listed under sites/terms still get scanned.
    const extra = Array.from(ambiguous)
      .filter(t => !siteSet.has(t) && !terms.some(e => e.term === t))
      .map(t => entry(t, 'term'));

    // Domains: any site name followed by a TLD, written ("stake.com") or spoken ("stake dot com").
    // A site that already contains a dot ("bc.game") is a domain on its own.
    const tldAlt = tlds.map(escapeRe).join('|');
    const domains = Array.from(siteSet)
      .filter(t => !/\s/.test(t))
      .map(t => {
        const src = t.includes('.')
          ? dottedPattern(t)
          : escapeRe(t).replace(/-/g, '-?') + DOT + '(?:' + tldAlt + ')';
        return { term: t, kind: 'domain', re: wrapBoundary(src) };
      });

    const affiliate = (rules.affiliatePatterns || []).map(src => {
      try {
        return { term: src, kind: 'affiliate', re: new RegExp(src, 'iu') };
      } catch (e) {
        return null;
      }
    }).filter(Boolean);

    const starter = new Set((rules.starterChannels || []).map(normalizeHandle).filter(Boolean));

    return { sites, terms: terms.concat(extra), domains, affiliate, starter, ambiguous };
  }

  function normalizeHandle(h) {
    h = String(h || '').trim().toLowerCase();
    if (!h) return '';
    const m = h.match(/(?:youtube\.com)?\/?(@[^/?#\s]+|channel\/(uc[\w-]+)|(uc[\w-]{20,}))/i);
    if (m) return m[2] || m[3] || decodeURIComponentSafe(m[1]);
    return h.startsWith('@') || /^uc[\w-]{20,}$/.test(h) ? h : '@' + h;
  }

  function decodeURIComponentSafe(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }

  function signal(layer, e, match, kindOverride) {
    const kind = kindOverride || e.kind;
    const ambiguous = !!e.ambiguous && kind !== 'domain';
    return {
      layer,
      kind,
      match: match || e.term,
      ambiguous,
      isSite: !!e.isSite,
      strength: ambiguous || kind === 'affiliate' || kind === 'paid' ? 'weak' : 'strong'
    };
  }

  /**
   * Scan free text (title, description, transcript).
   * opts.affiliate: also look for affiliate patterns (description/transcript).
   */
  function scanText(text, compiled, layer, opts) {
    opts = opts || {};
    const out = [];
    const norm = normalize(text);
    if (!norm.trim()) return out;

    for (const d of compiled.domains) {
      const m = norm.match(d.re);
      if (m) out.push(signal(layer, d, m[0].replace(/\s+/g, ' ').trim()));
    }
    for (const e of compiled.sites) if (e.re.test(norm)) out.push(signal(layer, e));
    for (const e of compiled.terms) if (e.re.test(norm)) out.push(signal(layer, e));
    if (opts.affiliate) {
      for (const a of compiled.affiliate) {
        const m = norm.match(a.re);
        if (m) out.push(signal(layer, a, m[0]));
      }
    }
    return out;
  }

  /**
   * Scan glued-together tokens (channel handles, hashtags) by substring, since
   * "@stakecasinoclips" or "#packdrawwins" have no word boundaries. Only
   * non-ambiguous entries of 5+ chars, to keep "#dice" or "#timeslots"-style noise out.
   */
  function scanTokens(tokens, compiled, layer) {
    const out = [];
    const seen = new Set();
    for (const raw of tokens || []) {
      const tok = compact(raw);
      if (!tok) continue;
      for (const e of compiled.sites.concat(compiled.terms)) {
        if (e.ambiguous) {
          if (tok === e.compact && !seen.has(e.term)) {
            seen.add(e.term);
            out.push(signal(layer, e, raw));
          }
          continue;
        }
        if (e.compact && e.compact.length >= 5 && tok.includes(e.compact) && !seen.has(e.term)) {
          seen.add(e.term);
          out.push(signal(layer, e, raw));
        }
      }
    }
    return out;
  }

  /** meta: { title, channelName, channelHandle, hashtags[], paidPromotion } */
  function detectMetadata(meta, compiled) {
    meta = meta || {};
    const hashtags = (meta.hashtags || []).slice();
    const titleTags = String(meta.title || '').match(/#[\p{L}\p{N}_]+/gu) || [];
    hashtags.push(...titleTags);
    const text = [meta.title, meta.channelName].filter(Boolean).join(' \n ');
    const out = scanText(text, compiled, 'metadata');
    out.push(...scanTokens(hashtags.concat([meta.channelHandle, meta.channelName]).filter(Boolean), compiled, 'metadata'));
    if (meta.paidPromotion) {
      out.push({ layer: 'metadata', kind: 'paid', match: 'paid promotion label', ambiguous: false, isSite: false, strength: 'weak' });
    }
    return dedupe(out);
  }

  /** blocklist: Set or array of normalized handles. */
  function detectChannel(handle, compiled, blocklist) {
    const h = normalizeHandle(handle);
    if (!h) return [];
    const set = blocklist instanceof Set ? blocklist : new Set((blocklist || []).map(normalizeHandle));
    if (set.has(h)) return [{ layer: 'channel', kind: 'channel', match: h, ambiguous: false, isSite: false, strength: 'strong', source: 'blocklist' }];
    if (compiled.starter.has(h)) return [{ layer: 'channel', kind: 'channel', match: h, ambiguous: false, isSite: false, strength: 'strong', source: 'starter list' }];
    return [];
  }

  /** data: { description, keywords[], links[], paidPromotion } */
  function detectDescription(data, compiled) {
    data = data || {};
    const text = [data.description, (data.links || []).join(' ')].filter(Boolean).join('\n');
    const out = scanText(text, compiled, 'description', { affiliate: true });
    out.push(...scanTokens(data.keywords || [], compiled, 'description'));
    if (data.paidPromotion) {
      out.push({ layer: 'description', kind: 'paid', match: 'paid promotion flag', ambiguous: false, isSite: false, strength: 'weak' });
    }
    return dedupe(out);
  }

  function detectTranscript(text, compiled) {
    return dedupe(scanText(text, compiled, 'transcript', { affiliate: true }));
  }

  function dedupe(signals) {
    const seen = new Set();
    return signals.filter(s => {
      const k = s.layer + '|' + s.kind + '|' + s.match;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  function describe(s) {
    const kind = s.kind === 'channel' ? 'channel on ' + (s.source || 'blocklist') : s.kind;
    return kind + ' "' + s.match + '"';
  }

  function evaluate(signals) {
    signals = signals || [];
    const strong = signals.find(s => s.strength === 'strong');
    if (strong) {
      return {
        block: true,
        layer: strong.layer,
        matches: [strong.match],
        reason: LAYER_LABELS[strong.layer] + ': ' + describe(strong)
      };
    }
    const amb = signals.filter(s => s.ambiguous);
    if (amb.length) {
      const support = signals.find(s => !s.ambiguous);
      if (support) {
        const a = amb[0];
        const last = [a, support].sort((x, y) => LAYERS.indexOf(y.layer) - LAYERS.indexOf(x.layer))[0];
        return {
          block: true,
          layer: last.layer,
          matches: [a.match, support.match],
          reason: LAYER_LABELS[a.layer] + ': "' + a.match + '" + ' +
            (support.layer !== a.layer ? LAYER_LABELS[support.layer] + ': ' : '') + describe(support)
        };
      }
      const distinct = [];
      for (const s of amb) if (!distinct.some(d => d.match === s.match)) distinct.push(s);
      if (distinct.length >= 2 && distinct.some(s => s.isSite)) {
        const a = distinct.find(s => s.isSite);
        const b = distinct.find(s => s !== a);
        const last = [a, b].sort((x, y) => LAYERS.indexOf(y.layer) - LAYERS.indexOf(x.layer))[0];
        return {
          block: true,
          layer: last.layer,
          matches: [a.match, b.match],
          reason: LAYER_LABELS[a.layer] + ': "' + a.match + '" + ' + LAYER_LABELS[b.layer] + ': "' + b.match + '"'
        };
      }
    }
    return { block: false, layer: null, matches: [], reason: '' };
  }

  /** Incremental pipeline used by the content script: add a layer, get the running verdict. */
  function createPipeline() {
    const signals = [];
    const layersRun = [];
    return {
      add(layer, layerSignals) {
        layersRun.push(layer);
        signals.push(...(layerSignals || []));
        return evaluate(signals);
      },
      get signals() { return signals.slice(); },
      get layersRun() { return layersRun.slice(); }
    };
  }

  /**
   * One-shot classification of a fully known Short (tests, and anything that has all data up front).
   * input: { title, channelName, channelHandle, hashtags, paidPromotion, description, keywords, links, transcript }
   * opts:  { strictness: 0 low | 1 medium | 2 high, blocklist }
   */
  function classify(input, compiled, opts) {
    opts = opts || {};
    const strictness = opts.strictness == null ? 2 : opts.strictness;
    const p = createPipeline();
    let v = p.add('metadata', detectMetadata(input, compiled));
    if (!v.block) v = p.add('channel', detectChannel(input.channelHandle, compiled, opts.blocklist));
    if (!v.block && strictness >= 1 && (input.description || input.keywords || input.links)) {
      v = p.add('description', detectDescription(input, compiled));
    }
    if (!v.block && strictness >= 2 && input.transcript) {
      v = p.add('transcript', detectTranscript(input.transcript, compiled));
    }
    v.layersRun = p.layersRun;
    v.signals = p.signals;
    return v;
  }

  return {
    LAYERS,
    LAYER_LABELS,
    normalize,
    normalizeHandle,
    compileRules,
    scanText,
    scanTokens,
    detectMetadata,
    detectChannel,
    detectDescription,
    detectTranscript,
    evaluate,
    createPipeline,
    classify
  };
});
