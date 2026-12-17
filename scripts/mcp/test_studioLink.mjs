import assert from 'node:assert/strict';
import { request } from 'node:http';
import { connect } from 'node:net';
import { once } from 'node:events';
import { test } from 'node:test';
import { createStudioLink } from './studioLink.mjs';

const studio = 'http://127.0.0.1:5191';
const pages = 'https://eric-rolph.github.io';
const selection = { cue: 1, layer: 1, fixture: null, time: .5 };
const snapshot = { show: { name: '🌠' }, selection, portable: 'a'.repeat(64) };
const packet = '{"versions":["🌠"]}';

async function prepare(t, open = async () => ({ revision: 'A' })) {
  let time = 0;
  const link = await createStudioLink({ open, now: () => time });
  t.after(link.close);
  const { code } = link.status();
  assert.match(code, /^\d+-[0-9a-f]{32}$/);
  const [port, token] = code.split('-');
  async function call(action, data, { headers = {}, raw, method = 'POST', origin = studio, status = 200 } = {}) {
    const body = raw ?? (data === undefined ? '' : JSON.stringify(data));
    const response = await new Promise((resolve, reject) => {
      const req = request({
        host: '127.0.0.1', port, path: '/studio/' + action, method,
        headers: {
          ...(origin !== null && { Origin: origin }),
          ...(method === 'POST' && {
            'X-Studio-Link': '1', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
          }), ...headers,
        },
      }, response => {
        const parts = [];
        response.on('data', chunk => parts.push(chunk));
        response.on('error', reject);
        response.on('end', () => resolve({
          code: response.statusCode, headers: response.headers, body: Buffer.concat(parts).toString('utf8'),
        }));
      });
      req.once('error', reject);
      req.end(body);
    });
    if (status !== null) assert.equal(response.code, status);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['access-control-allow-credentials'], undefined);
    assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
    const json = response.body && JSON.parse(response.body);
    if (response.code >= 400) {
      assert.deepEqual(Object.keys(json), ['error']);
      for (const secret of [token, data?.key, data?.token, 'confidential', '🌠']) {
        if (secret?.length >= 4) assert.ok(!response.body.includes(secret));
      }
    }
    return { ...response, json };
  }
  async function pair(code = token) {
    const { json: { key } } = await call('pair', { token: code });
    assert.match(key, /^[a-f0-9]{64}$/);
    return key;
  }
  return { call, pair, link, token, advance(ms) { time += ms; } };
}

test('preflight and POST require pinned address, origin, path, JSON and link header', async t => {
  const { call, token, link } = await prepare(t);
  const preflight = {
    'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'Content-Type, X-Studio-Link',
    'Access-Control-Request-Private-Network': 'true',
  };
  const result = await call('pair', undefined, { method: 'OPTIONS', origin: pages, headers: preflight, status: 204 });
  assert.equal(result.headers['access-control-allow-origin'], pages);
  assert.equal(result.headers['access-control-allow-methods'], 'POST');
  assert.equal(result.headers['access-control-allow-headers'], 'content-type, x-studio-link');
  assert.equal(result.headers['access-control-allow-private-network'], 'true');
  for (const fields of [
    { 'Access-Control-Request-Method': 'GET' }, { 'Access-Control-Request-Headers': 'authorization' },
    { 'Access-Control-Request-Private-Network': 'false' },
  ]) await call('pair', undefined, { method: 'OPTIONS', headers: { ...preflight, ...fields }, status: 403 });
  for (const origin of [null, 'null', 'http://localhost:5191', 'https://example.org', pages + '.example.org', 'http://127.0.0.1:5192']) {
    const denied = await call('pair', { token }, { origin, status: 403 });
    assert.equal(denied.headers['access-control-allow-origin'], undefined);
  }
  for (const headers of [
    { Host: 'localhost' }, { Host: '127.0.0.1:5191' }, { 'Content-Type': 'text/plain' },
    { 'Content-Encoding': 'gzip' }, { 'X-Studio-Link': '0' },
    { 'Content-Type': ['application/json', 'application/json'] },
  ]) await call('pair', { token }, { headers, status: 403 });
  await call('pair', undefined, { method: 'GET', status: 403 });
  await call('pair?code=' + token, { token }, { status: 403 });
  await call('pair', { token }, { headers: { 'X-Studio-Link': ['1','1'] }, status: 403 });
  await call('other', { token }, { status: 403 });
  await call('pair', undefined, { raw: 'invalid', status: 400 });
  await call('pair', undefined, { raw: Buffer.from([0xff]), status: 400 });
  await call('pair', { token: '0'.repeat(2000) }, { status: 413 });
  await call('pair', { token, extra: true }, { status: 403 });
  await call('pair', { token: 'bad' }, { status: 403 });
  assert.equal(link.status().state, 'waiting');
  const { json: { key } } = await call('pair', { token }, { origin: pages });
  assert.equal(link.status().code, undefined);
  assert.equal(link.status().state, 'paired');
  await call('pair', { token }, { origin: pages, status: 403 });
  await call('share', { key, snapshot }, { status: 403 });
  await call('share', { key, snapshot }, { origin: pages });
  assert.equal(link.status().state, 'linked');
  await call('disconnect', { key }, { status: 403 });
  await call('poll', { key }, { origin: pages });
  await call('disconnect', { key }, { origin: pages });
  assert.equal(link.status().state, 'waiting');
});

test('one browser wins, one proposal remains in flight until preview, rejection or dismissal', async t => {
  const { call, token, link } = await prepare(t);
  assert.throws(link.current);
  assert.throws(() => link.send(packet));
  const replies = await Promise.all([1, 2].map(() => call('pair', { token }, { status: null })));
  assert.deepEqual(replies.map(r => r.code).sort(), [200,403]);
  const { key } = replies.find(r => r.code === 200).json;
  await call('poll', { key }, { status: 409 });
  await call('share', { key: token, snapshot }, { status: 403 });
  await call('share', { key, snapshot });
  assert.equal(link.current().revision, 'A');
  assert.deepEqual(link.status(), { state: 'linked', revision: 'A', selection, pending: false, expiresInSeconds: 75 });
  assert.deepEqual((await call('poll', { key })).json, {});
  assert.throws(() => link.send(''));
  assert.throws(() => link.send('🌠'.repeat(524289)));
  const { id, state } = link.send(packet);
  assert.equal(state, 'queued');
  assert.equal(link.status().pending, true);
  assert.throws(() => link.send(packet));
  assert.equal(JSON.stringify(link.status()).includes(key), false);
  assert.equal(JSON.stringify(link.status()).includes('🌠'), false);
  for (let i = 0; i < 2; i++) assert.deepEqual((await call('poll', { key })).json.delivery, { id, packet });
  await call('ack', { key, id: 'invalid', state: 'received' }, { status: 409 });
  await call('ack', { key, id, state: 'applied' }, { status: 409 });
  for (let i = 0; i < 2; i++) await call('ack', { key, id, state: 'received' });
  assert.throws(() => link.send(packet));
  assert.deepEqual((await call('poll', { key })).json, {});
  assert.deepEqual(link.status().lastDelivery, { id, state: 'received' });
  await call('ack', { key, id, state: 'previewed' });
  await call('ack', { key, id, state: 'previewed' });
  assert.equal(link.status().pending, false);
  await call('ack', { key, id, state: 'received' }, { status: 409 });
  assert.deepEqual(link.status().lastDelivery, { id, state: 'previewed' });
  for (const state of ['rejected', 'dismissed']) {
    const item = link.send(packet);
    assert.notEqual(id, item.id);
    await call('ack', { key, id, state: 'previewed' }, { status: 409 });
    await call('ack', { key, id: item.id, state });
    assert.deepEqual(link.status().lastDelivery, { id: item.id, state });
  }
  link.disconnect();
  await call('poll', { key }, { status: 403 });
  assert.equal(link.status().state, 'waiting');
  assert.throws(link.current);
});

test('reject invalid envelopes, never echo parser details, fail atomic replacement', async t => {
  let opens = 0;
  const { call, link, pair } = await prepare(t, async data => {
    opens++;
    if (data.show.name === 'bad') throw Error('confidential');
    return { revision: String(opens), data };
  });
  const key = await pair();
  for (const fields of [
    { analysis: {} }, { analysis: [] }, { analysis: null }, { analysis: { moments: [], study: [] } },
    { analysis: { moments: [], hits: [] } }, { analysis: { moments: ['🌠'.repeat(262145)] } },
    { artistOrder: { cues: [1], fields: ['motion'], replacePixels: false } },
    ...[null, {}, [], { cues:[1], fields:['level'], replacePixels:false, name:'private' },
      { cues:[1], fields:['🌠'.repeat(250)], replacePixels:false },
    ].map(artistOrder => ({ artist: { format: 'open-ambilight/artist/1', samples: [] }, artistOrder })),
    { show: null }, { show: [] }, { extra: 'no' }, { portable: 'invalid' }, { versions: [] }, { versions: '' },
    ...[{ cue: 0 }, { layer: 3.4 }, { fixture: 0 }, { time: -1 }, { path: '.' }].map(f => ({ selection: { ...selection, ...f } })),
    { versions: '🌠'.repeat(524289) }, { show: { data: 'a'.repeat(16 * 1024 * 1024) } },
  ]) await call('share', { key, snapshot: { ...snapshot, ...fields } }, { status: 400 });
  assert.equal(opens, 0);
  await call('share', { key, snapshot });
  const first = link.current(), item = link.send(packet);
  await call('share', { key, snapshot: { ...snapshot, show: { name: 'bad' } } }, { status: 400 });
  assert.equal(link.current(), first);
  assert.deepEqual(link.status().lastDelivery, item);
  const analysis = { moments: [{ time: 0 }], profile: { bpm: 123 } };
  await call('share', { key, snapshot: { ...snapshot, versions: packet, analysis } });
  assert.deepEqual(link.current().data.analysis, analysis);
  assert.equal(link.status().analysis, undefined);
  await call('share', { key, snapshot: { ...snapshot, analysis: { moments: [] } } });
  assert.deepEqual(link.current().data.analysis, { moments: [] });
  assert.notEqual(link.current(), first);
  assert.equal(link.status().lastDelivery, undefined);
  await call('ack', { key, id: item.id, state: 'received' }, { status: 409 });
});

test('spectrum data is private to one explicitly shared revision and omitted by default on refresh', async t => {
  let opens = 0;
  const { call, link, pair, advance } = await prepare(t, async data => ({ revision: String(++opens), data }));
  const key = await pair();
  const music = { audio: 'recording', sensitivity: 1.25, bins: Buffer.alloc(40 * 256, 123).toString('base64') };
  const base = { ...snapshot, show: { ...snapshot.show, duration: 1 } };
  const send = (music, status = 200) => call('share', { key, snapshot: { ...base, music } }, { status });
  for (const value of [null, [], {}, { ...music, audio: 'clock' }, { ...music, bins: undefined },
    { ...music, bins: [1] }, { ...music, bins: '' }, { ...music, file: 'confidential' },
    { ...music, sensitivity: 4 }, { audio: 'unknown', sensitivity: 1 }]) await send(value, 400);
  assert.equal(opens, 0);
  assert.deepEqual((await send(music)).json, { revision: '1' });
  assert.deepEqual(link.current().data.music, music);
  assert.equal(JSON.stringify(link.status()).includes(music.bins), false);
  assert.deepEqual((await call('poll', { key })).json, {});
  await send(undefined);
  assert.equal(link.current().data.music, undefined);
  await send({ audio: 'clock', sensitivity: 1.5 });
  assert.deepEqual(link.current().data.music, { audio: 'clock', sensitivity: 1.5 });
  await send(music);
  advance(75_000);
  assert.throws(link.current);
  await send(music, 403);
  const fresh = await pair(link.status().code.split('-')[1]);
  await call('share', { key: fresh, snapshot: base });
  assert.equal(link.current().data.music, undefined);
});

test('only an authenticated browser renews its lease, and old codes cannot pair', async t => {
  const { call, token, link, pair, advance } = await prepare(t);
  assert.ok(link.status().code.endsWith(token));
  advance(300_000);
  await call('pair', { token }, { status: 403 });
  const key = await pair(link.status().code.split('-')[1]);
  advance(70_000);
  await call('share', { key, snapshot });
  advance(70_000);
  await call('poll', { key });
  advance(74_000);
  await call('poll', { key: '0'.repeat(64) }, { status: 403 });
  await call('poll', { key, extra: 'a' }, { status: 400 });
  link.send(packet);
  assert.equal(link.status().expiresInSeconds, 1);
  advance(1000);
  assert.throws(link.current);
  await call('poll', { key }, { status: 403 });
  assert.equal(link.status().state, 'waiting');
  assert.equal(link.status().lastDelivery, undefined);
  assert.notEqual(link.status().code.split('-')[1], token);
});

test('a revoked, expired or competing upload cannot restore a stale snapshot', async t => {
  for (const revoke of ['timeout', 'disconnect', 'host']) {
    const entered = Promise.withResolvers(), finish = Promise.withResolvers();
    const { call, link, pair, advance } = await prepare(t, async data => {
      if (data.versions) {
        entered.resolve();
        await finish.promise;
      }
      return { revision: data.versions ?? 'source' };
    });
    const key = await pair();
    await call('share', { key, snapshot });
    const late = call('share', { key, snapshot: { ...snapshot, versions: 'stale' } }, { status: 403 });
    await entered.promise;
    assert.throws(link.current);
    assert.throws(() => link.send(packet));
    await call('share', { key, snapshot }, { status: 409 });
    await call('poll', { key }, { status: 409 });
    if (revoke === 'timeout') advance(75_000);
    else if (revoke === 'disconnect') await call('disconnect', { key });
    else link.disconnect();
    const next = await pair(link.status().code.split('-')[1]);
    await call('share', { key: next, snapshot });
    finish.resolve();
    await late;
    assert.equal(link.current().revision, 'source');
    await call('poll', { key }, { status: 403 });
  }
});

test('host shutdown releases pending packets and closes idle and half-open sockets', async t => {
  const { call, link, pair } = await prepare(t);
  const port = Number(link.status().code.split('-')[0]);
  const key = await pair();
  await call('share', { key, snapshot });
  link.send(packet);
  const socket = connect(port, '127.0.0.1');
  t.after(() => socket.destroy());
  await once(socket, 'connect');
  socket.write('POST /studio/share HTTP/1.1\r\n');
  const closing = new Promise(resolve => {
    socket.on('error', () => {});
    socket.once('close', resolve);
  });
  await link.close();
  await closing;
  assert.throws(link.current);
  assert.throws(link.status);
  assert.throws(() => link.send(packet));
  await assert.rejects(call('poll', { key }), /ECONNREFUSED|ECONNRESET|socket hang up/);
});
