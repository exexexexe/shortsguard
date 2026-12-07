'use strict';
const api = globalThis.browser || globalThis.chrome;
const ORIGINS = ['*://www.youtube.com/*'];
const MODES = ['Low: metadata only', 'Medium: + description', 'High: + transcript'];
const $ = id => document.getElementById(id);

async function render() {
  const got = await api.storage.local.get(['settings', 'stats', 'recent', 'blocklist', 'allow']);
  const settings = got.settings || { enabled: true, strictness: 2 };
  const stats = got.stats || { total: 0, today: 0 };
  const d = new Date();
  const todayKey = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();

  $('enabled').checked = settings.enabled !== false;
  $('today').textContent = stats.day === todayKey ? stats.today : 0;
  $('total').textContent = stats.total || 0;
  $('mode').textContent = 'Strictness ' + MODES[settings.strictness == null ? 2 : settings.strictness];

  const blocked = new Set((got.blocklist || []).map(b => b.handle));
  const allowed = new Set(((got.allow || {}).channels) || []);
  const list = $('recent');
  list.textContent = '';
  const recent = got.recent || [];
  $('empty').hidden = recent.length > 0;

  for (const item of recent) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.className = 't';
    a.href = 'https://www.youtube.com/shorts/' + encodeURIComponent(item.videoId);
    a.target = '_blank';
    a.textContent = item.title || item.videoId;
    a.title = item.title || '';
    const c = document.createElement('div');
    c.className = 'c';
    c.textContent = [item.channel, item.handle].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i).join(' · ') + ' · ' + timeAgo(item.at);
    const r = document.createElement('div');
    r.className = 'r';
    r.textContent = item.reason;
    const row = document.createElement('div');
    row.className = 'row';
    if (item.handle) {
      row.append(
        button(allowed.has(item.handle) ? 'Channel allowed' : 'Allow this channel', allowed.has(item.handle), () => setChannel(item.handle, 'allow')),
        button(blocked.has(item.handle) ? 'Channel blocked' : 'Block this channel', blocked.has(item.handle), () => setChannel(item.handle, 'block'))
      );
    }
    li.append(a, c, r, row);
    list.append(li);
  }
}

function button(label, disabled, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
}

async function setChannel(handle, action) {
  await api.runtime.sendMessage({ type: 'setChannel', handle, action });
  render();
}

function timeAgo(t) {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}

async function checkPermission() {
  const has = await api.permissions.contains({ origins: ORIGINS });
  $('perm').hidden = has;
}

$('enabled').addEventListener('change', async e => {
  const { settings = {} } = await api.storage.local.get('settings');
  settings.enabled = e.target.checked;
  await api.storage.local.set({ settings });
});

$('grant').addEventListener('click', async () => {
  // Must run straight from the click (user gesture), before any other await.
  await api.permissions.request({ origins: ORIGINS });
  checkPermission();
});

$('options').addEventListener('click', e => {
  e.preventDefault();
  api.runtime.openOptionsPage();
  window.close();
});

render();
checkPermission();
