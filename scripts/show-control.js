'use strict';

const byId = (id) => document.getElementById(id);
const presets = {
  custom: [
    '/open-ambilight/preview/cue',
    's',
    '["Verse"]',
    'Use a concrete address. Received events stay in this monitor.',
  ],
  level: [
    '/open-ambilight/preview/level',
    'f',
    '[0.5]',
    'OSCQuery exposes this floating-point preview level under /open-ambilight/preview/level.',
  ],
  eos: [
    '/eos/ping',
    's',
    '["Open Ambilight"]',
    'Set Eos OSC TX to this receiver and watch for /eos/out/ping. Match the configured RX and TX ports.',
  ],
  ma: [
    '/Page1/Fader201',
    'i',
    '[50]',
    'This sends a real fader change. Use the configured prefix, address names and fader range. Check the assignment in an offline show first.',
  ],
  psn: [
    'Lead',
    '1',
    '[1.25,1.8,-2]',
    'Send one PSN info packet and one position packet. The preview illustrates the current timestamp and frame ID.',
  ],
};
const isPsn = () => byId('preset').value === 'psn';
const formatAge = (n) => (n == null ? '—' : n < 1000 ? n + ' ms' : (n / 1000).toFixed(1) + ' s');
let current,
  reviewed,
  busy = false;
const peer = () => (isPsn() ? current?.allowedPsn : current?.allowedTarget);
const route = () => peer()?.join(':');

function notify(text, error = false) {
  const node = byId('notice');
  node.textContent = text;
  node.classList.toggle('error', error);
}

async function request(payload) {
  const response = await (payload
    ? fetch('/api/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Ambilight': 'operator' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(4000),
      })
    : fetch('/api/status', { signal: AbortSignal.timeout(2500) }));
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Request failed');
  return body;
}

function refreshTarget() {
  byId('target').textContent = route() || 'Preview only';
  byId('send').disabled = busy || !reviewed || !peer() || reviewed.to !== route();
  byId('policy').textContent = peer()
    ? 'Review the address and data before sending.'
    : 'Enable a destination at launch with --allow-' + (isPsn() ? 'psn' : 'osc') + ' IP PORT';
}

function resetPreview() {
  reviewed = undefined;
  byId('bytes').hidden = true;
  byId('bytes').textContent = '';
  refreshTarget();
}

function loadPreset() {
  const [path, tags, args, note] = presets[byId('preset').value];
  for (const [id, value] of Object.entries({ path, tags, args })) byId(id).value = value;
  byId('hint').textContent = note;
  const labels = isPsn()
    ? ['Tracker name', 'Tracker ID', 'XYZ in metres']
    : ['OSC address', 'Type tags', 'JSON arguments'];
  ['path', 'types', 'args'].forEach(
    (id, i) => (byId(id + '-label').firstElementChild.textContent = labels[i]),
  );
  resetPreview();
}

function rows(id, items, fields, empty) {
  const table = byId(id);
  const fragment = new DocumentFragment();
  for (const item of items) {
    const row = document.createElement('tr');
    if (item.stale) row.className = 'stale';
    for (const value of fields(item)) {
      const cell = document.createElement('td');
      cell.textContent = String(value).length <= 160 ? value : String(value).slice(0, 159) + '…';
      row.append(cell);
    }
    fragment.append(row);
  }
  if (items.length === 0) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = table.parentElement.tHead.rows[0].cells.length;
    cell.textContent = empty;
    row.append(cell);
    fragment.append(row);
  }
  table.replaceChildren(fragment);
}

function show(data) {
  const prior = route();
  current = data;
  if (prior !== route()) resetPreview();
  byId('service').textContent = 'Adapter online';
  byId('service').className = 'online';
  byId('route').textContent = 'Source ' + data.source + ' → ' + data.interface;
  byId('save').disabled = false;
  byId('group').textContent = data.psn.group || 'Unicast';
  byId('query').hidden = !data.osc.listening;
  byId('system').textContent =
    (data.psn.system || 'Tracking') +
    ' · ' +
    data.psn.frames +
    ' data frames · ' +
    data.psn.incomplete +
    ' incomplete · Orange rows are stale or awaiting data.';
  for (const id of ['osc', 'psn']) {
    const state = data[id];
    const button = byId(id + '-toggle');
    const indicator = byId(id + '-state');
    indicator.classList.toggle('online', state.listening);
    indicator.textContent = state.error ? 'Stopped' : state.listening ? 'Listening' : 'Off';
    button.textContent = state.listening ? 'Stop' : 'Listen';
    button.classList.toggle('primary', !state.listening);
    const field = byId(id + '-port');
    if (state.listening) field.value = state.port;
    field.disabled = state.listening || busy;
    byId(id + '-metrics').textContent =
      state.error ||
      [state.received + ' packets', state.rejected + ' rejected', state.filtered + ' filtered'].join(' · ');
  }
  const feedback = data.osc.desks || [];
  byId('feedback').hidden = !feedback.length;
  rows(
    'desk-values',
    feedback.map((r) => ({ ...r, stale: r.ageMs > 2000 })),
    (r) => [r.kind, r.address, r.value, formatAge(r.ageMs)],
    'No feedback',
  );
  rows(
    'events',
    data.osc.events,
    (e) => [e.path, ',' + e.tags, JSON.stringify(e.args), formatAge(e.ageMs)],
    data.osc.listening ? 'Waiting for OSC messages' : 'Start listening to inspect OSC messages',
  );
  rows(
    'trackers',
    data.psn.trackers,
    (t) => [
      t.id,
      t.name,
      ...(t.position ? t.position.map((n) => n.toFixed(3)) : ['—', '—', '—']),
      formatAge(t.ageMs),
    ],
    data.psn.listening ? 'Waiting for PSN frames' : 'Start listening to inspect tracker positions',
  );
  refreshTarget();
}

let generation = 0;
async function poll() {
  const previous = generation;
  if (!busy) {
    try {
      const data = await request();
      if (previous === generation) show(data);
    } catch {
      if (previous === generation) {
        current = undefined;
        resetPreview();
        byId('service').textContent = 'Adapter disconnected';
        byId('service').className = '';
        byId('save').disabled = true;
        for (const id of ['osc', 'psn']) {
          byId(id + '-state').className = 'pill';
          byId(id + '-state').textContent = 'Offline';
        }
        byId('feedback').hidden = true;
        rows('events', [], null, 'Disconnected');
        rows('trackers', [], null, 'Disconnected');
      }
    }
  }
  setTimeout(poll, document.hidden ? 1500 : 250);
}

function register(id, handler) {
  byId(id).onclick = async () => {
    if (busy) return;
    busy = true;
    generation++;
    notify('');
    for (const node of document.querySelectorAll('button,input,select')) node.disabled = true;
    try {
      await handler();
    } catch (error) {
      notify(error.message, true);
    } finally {
      busy = false;
      for (const node of document.querySelectorAll('button,input,select')) node.disabled = false;
      for (const name of ['osc', 'psn']) byId(name + '-port').disabled = current?.[name].listening || false;
      byId('save').disabled = !current;
      refreshTarget();
    }
  };
}

for (const protocol of ['osc', 'psn']) {
  register(protocol + '-toggle', async () => {
    const op = current?.[protocol].listening
      ? { action: 'stop' }
      : { action: 'listen', port: Number(byId(protocol + '-port').value) };
    show(await request({ protocol, ...op }));
  });
}

register('check', async () => {
  const result = await request({ action: 'check' });
  notify(
    'Loopback passed · OSC level and OSCQuery value agree. PSN name and XYZ matched on ' +
      result.address +
      '.',
  );
});
register('save', async () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(current, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Open-Ambilight-monitor.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});

function message() {
  const path = byId('path').value,
    tags = byId('tags').value;
  const args = JSON.parse(byId('args').value);
  if (isPsn()) {
    if (!/^\d+$/.test(tags)) throw new Error('Enter a tracker ID between 0 and 65535.');
    return { protocol: 'psn', id: Number(tags), name: path, position: args };
  }
  return { protocol: 'osc', path, tags, args };
}

register('preview', async () => {
  resetPreview();
  const data = message();
  const result = await request({ ...data, action: 'preview' });
  byId('bytes').hidden = false;
  byId('bytes').textContent = result.hex.join('\n\n');
  reviewed = { data, to: route() };
});

register('send', async () => {
  if (
    !reviewed ||
    !peer() ||
    reviewed.to !== route() ||
    JSON.stringify(reviewed.data) !== JSON.stringify(message())
  )
    throw new Error('Preview this message first.');
  const payload = reviewed.data;
  if (!confirm('Send once to ' + reviewed.to + '?\n\n' + JSON.stringify(payload))) return;
  const destination = peer();
  resetPreview();
  const data = await request({ ...payload, action: 'send', destination });
  notify(
    'Submitted ' + data.submitted + ' UDP packet(s) to ' + data.target.join(':') + '. Delivery unconfirmed.',
  );
});

for (const id of ['path', 'tags', 'args']) byId(id).oninput = resetPreview;
byId('preset').onchange = loadPreset;
loadPreset();
poll();
