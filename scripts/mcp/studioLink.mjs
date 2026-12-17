// One opt-in, memory-only Studio tab per stdio server. Never accept a path,
// URL, command or live output request from the browser. Keep the one-time
// invitation and tab credentials out of URLs, logs and diagnostic messages.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const local = '127.0.0.1';
const origins = new Set(['http://127.0.0.1:5191', 'https://eric-rolph.github.io']);
const actions = new Set(['pair', 'share', 'poll', 'ack', 'disconnect']);
const showLimit = 16 * 1024 * 1024;
const packetLimit = 2 * 1024 * 1024;
const analysisLimit = 1024 * 1024;
// Up to 16 MiB of frequency bins in canonical base64 (src/studio/linkMusic.ts).
const spectrumLimit = 4 * Math.ceil(16 * 1024 * 1024 / 3);
// The packet is already JSON text. Escaping quotes and backslashes for
// transport can double its length. Enforce individual sizes after decoding.
const artistLimit = 65536;
const orderLimit = 1024;
const requestLimit = artistLimit + orderLimit + showLimit + 2 * packetLimit + analysisLimit + spectrumLimit + 1024;
const pending = d => d?.state === 'queued' || d?.state === 'received';
const exact = (x, keys) => x && typeof x === 'object' && !Array.isArray(x) &&
  Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const positive = n => Number.isSafeInteger(n) && n > 0;
function matches(value, secret) {
  return typeof value === 'string' && value.length === secret.length && /^[0-9a-f]+$/.test(value) &&
    timingSafeEqual(Buffer.from(value), Buffer.from(secret));
}
function checkSnapshot(snapshot) {
  const fields = ['show', 'portable', 'selection'];
  if (snapshot && Object.hasOwn(snapshot, 'versions')) fields.push('versions');
  if (snapshot && Object.hasOwn(snapshot, 'analysis')) fields.push('analysis');
  if (snapshot && Object.hasOwn(snapshot, 'music')) fields.push('music');
  if (snapshot && Object.hasOwn(snapshot, 'artist')) {
    if (!exact(snapshot.artist, ['format', 'samples']) || Buffer.byteLength(JSON.stringify(snapshot.artist)) > artistLimit) return false;
    fields.push('artist');
  }
  if (snapshot && Object.hasOwn(snapshot, 'artistOrder')) {
    const order = snapshot.artistOrder;
    const keys = ['cues', 'fields', 'replacePixels'];
    if (order && Object.hasOwn(order, 'surface')) keys.push('surface');
    // The session checks cue numbers against the working draft after replay.
    if (!Object.hasOwn(snapshot, 'artist') || !exact(order, keys) ||
        Buffer.byteLength(JSON.stringify(order)) > orderLimit) return false;
    fields.push('artistOrder');
  }
  if (!exact(snapshot, fields)) return false;
  const { show, portable, versions, selection, analysis, music } = snapshot;
  // open() validates the decoded frame count against the verified show.
  if (music !== undefined) {
    const recording = music?.audio === 'recording';
    if (!exact(music, recording ? ['audio', 'sensitivity', 'bins'] : ['audio', 'sensitivity']) ||
        !['clock', 'nightfall', 'measured', 'recording'].includes(music.audio) ||
        !Number.isFinite(music.sensitivity) || music.sensitivity < .2 || music.sensitivity > 3 ||
        (recording && (typeof music.bins !== 'string' || !music.bins.length ||
          music.bins.length > spectrumLimit || music.bins.length % 4))) return false;
  }
  if (analysis !== undefined) {
    const keys = ['moments'];
    for (const field of ['profile', 'clock', 'scoring', 'score'])
      if (analysis && Object.hasOwn(analysis, field)) keys.push(field);
    if (!exact(analysis, keys) || Buffer.byteLength(JSON.stringify(analysis)) > analysisLimit) return false;
  }
  return show && typeof show === 'object' && !Array.isArray(show) &&
    typeof portable === 'string' && /^[a-f0-9]{64}$/.test(portable) &&
    exact(selection, ['cue', 'layer', 'fixture', 'time']) && positive(selection.cue) && positive(selection.layer) &&
    (selection.fixture === null || positive(selection.fixture)) && Number.isFinite(selection.time) && selection.time >= 0 &&
    (versions === undefined || (typeof versions === 'string' && versions.length > 0 && Buffer.byteLength(versions) <= packetLimit)) &&
    Buffer.byteLength(JSON.stringify(show)) <= showLimit;
}

function reply(res, code, value) {
  if (res.destroyed) return;
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers, Access-Control-Request-Private-Network',
  });
  res.end(value === undefined ? undefined : JSON.stringify(value));
}
function preflight(req, res) {
  const allowedHeaders = ['content-type', 'x-studio-link'];
  const headers = req.headers['access-control-request-headers'];
  const privateNetwork = req.headers['access-control-request-private-network'];
  if (req.headers['access-control-request-method'] !== 'POST' ||
      (headers !== undefined && headers.toLowerCase().split(',').some(k => !allowedHeaders.includes(k.trim()))) ||
      (privateNetwork !== undefined && privateNetwork !== 'true'))
    return reply(res, 403, { error: 'Unsupported Studio preflight.' });
  res.setHeader('Access-Control-Allow-Methods', 'POST');
  res.setHeader('Access-Control-Allow-Headers', allowedHeaders.join(', '));
  if (privateNetwork) res.setHeader('Access-Control-Allow-Private-Network', 'true');
  reply(res, 204);
}

export async function createStudioLink({ open, leaseMs = 75_000, invitationMs = 300_000, now = () => performance.now() }) {
  let invitation, peer, timer, address, closed = false, receiving = false;
  function revoke() {
    clearTimeout(timer);
    invitation = peer = undefined;
  }
  function expire() {
    if (peer && now() >= peer.until) revoke();
    if (invitation && now() >= invitation.until) invitation = undefined;
  }
  function scheduleExpiry() {
    // Timers can run fractionally early. Do not leave an idle session in
    // memory waiting for a further request to notice that Studio went away.
    expire();
    if (!peer) return;
    timer = setTimeout(scheduleExpiry, Math.max(1, Math.ceil(peer.until - now())));
    timer.unref();
  }
  function renew() {
    peer.until = now() + leaseMs;
    clearTimeout(timer);
    scheduleExpiry();
  }
  function current() {
    expire();
    if (!peer?.session) throw Error('Pair Studio and share a show first.');
    if (peer.refreshing) throw Error('The Studio tab is sharing a new revision. Inspect the show again.');
    return peer.session;
  }
  function status() {
    if (closed) throw Error('The Studio link is closed.');
    expire();
    const seconds = x => Math.max(0, Math.ceil((x.until - now()) / 1000));
    if (!peer) {
      invitation ??= { token: randomBytes(16).toString('hex'), until: now() + invitationMs };
      return { state: 'waiting', code: port + '-' + invitation.token, expiresInSeconds: seconds(invitation) };
    }
    const result = { state: 'paired', expiresInSeconds: seconds(peer) };
    if (!peer.session) return result;
    const d = peer.delivery;
    return {
      ...result, state: 'linked', revision: peer.session.revision, selection: { ...peer.selection },
      pending: pending(d), ...(d && { lastDelivery: { id: d.id, state: d.state } }),
      ...(peer.refreshing && { refreshing: true }),
    };
  }
  function send(packet) {
    current();
    if (pending(peer.delivery)) throw Error('Wait for Studio to preview or dismiss the previous proposal.');
    if (typeof packet !== 'string' || !packet.length || Buffer.byteLength(packet) > packetLimit)
      throw Error('Use a Studio review packet of up to 2 MiB.');
    const id = randomUUID();
    peer.delivery = { id, state: 'queued', packet };
    return { id, state: 'queued' };
  }

  async function dispatch(action, origin, data, res) {
    expire();
    const denied = () => reply(res, 403, { error: 'Invalid or expired Studio link. Request a new code.' });
    const stale = () => reply(res, 409, { error: 'Studio revision or proposal is no longer current.' });
    if (closed || res.destroyed) return;
    if (action === 'pair') {
      if (!invitation || !exact(data, ['token']) || !matches(data.token, invitation.token)) return denied();
      invitation = undefined;
      peer = { origin, key: randomBytes(32).toString('hex') };
      renew();
      return reply(res, 200, { key: peer.key });
    }
    const client = peer;
    if (!client || client.origin !== origin || !matches(data?.key, client.key)) return denied();
    const fields = action === 'share' ? ['key', 'snapshot'] : action === 'ack' ? ['key', 'id', 'state'] : ['key'];
    if (!exact(data, fields)) return reply(res, 400, { error: 'Check the Studio request.' });
    if (action === 'disconnect') {
      revoke();
      return reply(res, 200, {});
    }
    if (client.refreshing) return stale();
    if (action === 'share') {
      client.refreshing = true;
      try {
        if (!checkSnapshot(data.snapshot)) return reply(res, 400, { error: 'Check the show, versions and selection.' });
        const next = await open(data.snapshot);
        // A disconnect, closed tab, new pairing or lease timeout can occur
        // while Studio validates and computes the show fingerprint.
        expire();
        if (client !== peer || res.destroyed) return denied();
        if (!next || typeof next.revision !== 'string' || !next.revision) return stale();
        const { cue, layer, fixture, time } = next.selection ?? data.snapshot.selection;
        client.selection = { cue, layer, fixture, time };
        client.session = next;
        client.delivery = undefined;
        renew();
        return reply(res, 200, { revision: next.revision });
      } catch {
        // Never echo parser diagnostics, file contents, credentials or draft steps.
        return reply(res, 400, { error: 'Check the show and working draft before sharing this revision.' });
      } finally {
        client.refreshing = false;
      }
    }
    if (!client.session) return stale();
    const d = client.delivery;
    if (action === 'poll') {
      renew();
      return reply(res, 200, d?.state === 'queued' ? { delivery: { id: d.id, packet: d.packet } } : {});
    }
    if (!d || data.id !== d.id || !['received', 'rejected', 'previewed', 'dismissed'].includes(data.state) ||
        (!pending(d) && d.state !== data.state)) return stale();
    // Idempotent retry after a lost response. Once the tab has the packet
    // only its receipt is retained. A terminal decision releases the slot.
    client.delivery = { id: d.id, state: data.state };
    renew();
    return reply(res, 200, {});
  }

  const server = createServer({
    maxHeaderSize: 8192, headersTimeout: 5000, requestTimeout: 20_000, connectionsCheckingInterval: 1000,
  }, async (req, res) => {
    expire();
    const origin = req.headers.origin;
    const action = req.url.slice('/studio/'.length);
    if (closed || req.socket.remoteAddress !== local || req.headers.host !== address ||
        req.headersDistinct.host?.length !== 1 || !origins.has(origin) || (peer && peer.origin !== origin) ||
        !req.url.startsWith('/studio/') || !actions.has(action))
      return reply(res, 403, { error: 'Use a supported Studio tab and address.' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    if (req.method === 'OPTIONS') return preflight(req, res);
    if (req.method !== 'POST' || req.headers['x-studio-link'] !== '1' ||
        req.headersDistinct['content-type']?.length !== 1 || req.headers['content-type'] !== 'application/json' ||
        req.headers['content-encoding'] || req.headers['transfer-encoding'])
      return reply(res, 403, { error: 'Use a Studio JSON request.' });
    const length = Number(req.headers['content-length']);
    if (!positive(length) || length > (action === 'share' ? requestLimit : 1024))
      return reply(res, 413, { error: 'Studio message exceeds the size limit.' });
    // Bound memory to one large upload. Small revocation requests always run.
    const share = action === 'share';
    if (share && !peer) return reply(res, 403, { error: 'Pair Studio before sharing a snapshot.' });
    if (share && (receiving || peer?.refreshing)) return reply(res, 409, { error: 'A Studio upload is in progress.' });
    if (share) receiving = true;
    let data;
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (res.destroyed || !req.complete) return;
      data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      return reply(res, 400, { error: 'Invalid Studio request.' });
    } finally {
      if (share) receiving = false;
    }
    await dispatch(action, origin, data, res);
  });
  server.maxConnections = 16;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, local, resolve);
  });
  const { port } = server.address();
  address = local + ':' + port;
  server.unref();
  async function close() {
    if (closed) return;
    closed = true;
    revoke();
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
  return { status, current, send, disconnect: revoke, close };
}
