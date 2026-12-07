'use strict';
const api = globalThis.browser || globalThis.chrome;
const $ = id => document.getElementById(id);
const RULE_LISTS = ['sites', 'terms', 'ambiguous', 'affiliatePatterns', 'domainTlds', 'starterChannels'];
const STRICTNESS = [
  ['Low', 'Title, channel, hashtags, paid-promotion label and the channel blocklist. Instant, no network requests.'],
  ['Medium', 'Low, plus the description, tags and links, fetched from the watch page in the background.'],
  ['High', 'Medium, plus the captions/transcript. Catches spoken plugs ("let me spin one on Packdraw"). Slowest: a flagged Short may play a moment before the skip.']
];

const lines = s => s.split(/\r?\n/).map(x => x.trim()).filter(Boolean);

function status(id, msg, err) {
  const el = $(id);
  el.textContent = msg;
  el.className = 'status' + (err ? ' err' : '');
  if (!err) setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, 3000);
}

async function load() {
  const got = await api.storage.local.get(['settings', 'rules', 'blocklist', 'allow']);
  const s = got.settings || {};
  $('enabled').checked = s.enabled !== false;
  $('debug').checked = !!s.debug;
  $('strictness').value = s.strictness == null ? 2 : s.strictness;
  showStrictness();

  const rules = got.rules || {};
  for (const k of RULE_LISTS) $(k).value = (rules[k] || []).join('\n');

  const bl = got.blocklist || [];
  $('blocklist').value = bl.map(b => b.handle).join('\n');
  const auto = bl.filter(b => b.source === 'auto');
  $('autoInfo').textContent = auto.length ? 'Auto-added: ' + auto.map(b => b.handle).join(', ') : '';

  const allow = got.allow || {};
  $('allowChannels').value = (allow.channels || []).join('\n');
  $('allowVideos').value = (allow.videos || []).join('\n');
}

function showStrictness() {
  const [name, help] = STRICTNESS[+$('strictness').value];
  $('strictnessLabel').textContent = name;
  $('strictnessHelp').textContent = help;
}

async function saveSettings() {
  const { settings = {} } = await api.storage.local.get('settings');
  const prevStrictness = settings.strictness;
  settings.enabled = $('enabled').checked;
  settings.debug = $('debug').checked;
  settings.strictness = +$('strictness').value;
  await api.storage.local.set({ settings });
  if (prevStrictness !== settings.strictness) await api.runtime.sendMessage({ type: 'configChanged' });
}

function readRulesForm() {
  const rules = { version: 1 };
  for (const k of RULE_LISTS) rules[k] = lines($(k).value);
  return rules;
}

function validateRules(rules) {
  for (const src of rules.affiliatePatterns || []) {
    try { new RegExp(src, 'iu'); } catch (e) { return 'Bad affiliate pattern: ' + src + ' (' + e.message + ')'; }
  }
  try { SGDetect.compileRules(rules); } catch (e) { return 'Rules did not compile: ' + e.message; }
  return '';
}

async function saveRules(rules) {
  const err = validateRules(rules);
  if (err) return status('rulesStatus', err, true);
  await api.storage.local.set({ rules });
  await api.runtime.sendMessage({ type: 'configChanged' });
  status('rulesStatus', 'Saved.');
}

function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readFile(input) {
  return new Promise((resolve, reject) => {
    const f = input.files[0];
    if (!f) return reject(new Error('no file'));
    const r = new FileReader();
    r.onload = () => { input.value = ''; resolve(r.result); };
    r.onerror = () => reject(r.error);
    r.readAsText(f);
  });
}

function toBlocklist(handles, prev, source) {
  const byHandle = new Map((prev || []).map(b => [b.handle, b]));
  const out = [];
  for (const raw of handles) {
    const handle = SGDetect.normalizeHandle(raw);
    if (!handle || out.some(b => b.handle === handle)) continue;
    out.push(byHandle.get(handle) || { handle, source, added: Date.now() });
  }
  return out;
}

// ---------- events ----------

$('strictness').addEventListener('input', showStrictness);
for (const id of ['enabled', 'debug', 'strictness']) $(id).addEventListener('change', saveSettings);

$('saveRules').addEventListener('click', () => saveRules(readRulesForm()));
$('resetRules').addEventListener('click', async () => {
  await api.runtime.sendMessage({ type: 'resetRules' });
  await load();
  status('rulesStatus', 'Defaults restored.');
});
$('exportRules').addEventListener('click', () => download('rules.json', readRulesForm()));
$('importRules').addEventListener('change', async e => {
  try {
    const j = JSON.parse(await readFile(e.target));
    const rules = { version: 1 };
    for (const k of RULE_LISTS) rules[k] = Array.isArray(j[k]) ? j[k].map(String) : [];
    for (const k of RULE_LISTS) $(k).value = rules[k].join('\n');
    await saveRules(rules);
  } catch (err) {
    status('rulesStatus', 'Import failed: ' + err.message, true);
  }
});

$('saveBlocklist').addEventListener('click', async () => {
  const { blocklist: prev = [] } = await api.storage.local.get('blocklist');
  await api.storage.local.set({ blocklist: toBlocklist(lines($('blocklist').value), prev, 'user') });
  await api.runtime.sendMessage({ type: 'configChanged' });
  await load();
  status('blocklistStatus', 'Saved.');
});
$('exportBlocklist').addEventListener('click', async () => {
  const { blocklist = [] } = await api.storage.local.get('blocklist');
  download('shortsguard-blocklist.json', { format: 'shortsguard-blocklist', version: 1, channels: blocklist });
});
$('importBlocklist').addEventListener('change', async e => {
  try {
    const j = JSON.parse(await readFile(e.target));
    // Accept {channels:[{handle}|"@x"]} or a bare array.
    const items = Array.isArray(j) ? j : (j.channels || []);
    const handles = items.map(x => (typeof x === 'string' ? x : x && x.handle)).filter(Boolean);
    const { blocklist: prev = [] } = await api.storage.local.get('blocklist');
    const merged = toBlocklist(prev.map(b => b.handle).concat(handles), prev, 'import');
    await api.storage.local.set({ blocklist: merged });
    await api.runtime.sendMessage({ type: 'configChanged' });
    await load();
    status('blocklistStatus', 'Imported ' + handles.length + ' (' + merged.length + ' total).');
  } catch (err) {
    status('blocklistStatus', 'Import failed: ' + err.message, true);
  }
});

$('saveAllow').addEventListener('click', async () => {
  const allow = {
    channels: Array.from(new Set(lines($('allowChannels').value).map(SGDetect.normalizeHandle).filter(Boolean))),
    videos: Array.from(new Set(lines($('allowVideos').value)))
  };
  await api.storage.local.set({ allow });
  await api.runtime.sendMessage({ type: 'configChanged' });
  status('allowStatus', 'Saved.');
});

$('clearCache').addEventListener('click', async () => {
  await api.runtime.sendMessage({ type: 'clearCache' });
  status('dataStatus', 'Cache cleared.');
});
$('resetStats').addEventListener('click', async () => {
  const d = new Date();
  await api.storage.local.set({
    stats: { total: 0, day: d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(), today: 0 },
    recent: [],
    channelFlags: {}
  });
  status('dataStatus', 'Stats and history reset.');
});

load();
