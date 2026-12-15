import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { join } from 'node:path';
import { PlayerBridge } from './playerBridge.mjs';
import { reviewClock } from './playerTimecode.mjs';
import { readPairTls, pairServer, peerMatches, pairTransport } from './playerTls.mjs';
import { PlayerRenderer, unpackPlayer, buildPatch, cueAt } from './playerRuntime.mjs';

const secret = () => randomBytes(32).toString('hex');
const roles = ['primary', 'backup'];
const expiry = 250;
const freshness = 125;
const replacementWindow = 60000;
const aligned = (a, b) => Math.abs((a.position - b.position) * 1000 - (a.at - b.at)) <= 85;

// A joined but silent standby cannot retain stop rights indefinitely. Only
// the primary can admit the separately ticketed replacement. The backup role
// and its pinned TLS identity stay fixed, the active ticket never rolls back.
export class BackupSeat {
  first = { role:'backup' };
  spare = { role:'backup' };
  current = this.first;
  until = 0;

  expire(arbiter, now) {
    const client = this.current;
    // Once fenced in as owner, loss of this player ends playback under the
    // normal watchdog. A replacement cannot become a new primary.
    if (arbiter.stopped || arbiter.owner !== 'primary' || !client?.used ||
        now - client.issued < expiry) return false;
    this.current = undefined;
    client.nonce = undefined;
    arbiter.backup = undefined;
    arbiter.matches = 0;
    return true;
  }

  status(now) {
    if (this.current === this.first) return 'original';
    if (this.current === this.spare) return 'replaced';
    if (this.spare.used) return 'spent';
    return now < this.until ? 'open' : 'lost';
  }

  authorize(arbiter, now) {
    if (this.status(now) !== 'lost' || arbiter.stopped || arbiter.owner !== 'primary' ||
        !arbiter.primary || now - arbiter.primary.at > freshness) return false;
    this.until = now + replacementWindow;
    return true;
  }

  join(client, arbiter, now, arrived = now) {
    if (client.used || arbiter.stopped || arbiter.owner !== 'primary' ||
        !arbiter.primary || now - arbiter.primary.at > freshness) return false;
    if (client !== this.current && (client !== this.spare || this.status(now) !== 'open' ||
        arrived < this.until - replacementWindow)) return false;
    this.current = client;
    client.used = true;
    client.issued = now;
    this.until = 0;
    return true;
  }
}

// Ticket-bearing requests must never travel through an environment proxy.
function requireDirectLoopback() {
  if (process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy') ||
    /(?:^|\s)--use-env-proxy(?:\s|$)/.test(process.env.NODE_OPTIONS ?? ''))
    throw Error('Disable Node environment proxying before using paired chase.');
}

export function pairReview(digest, mode, duration, value, routing) {
  const { timecode } = reviewClock(digest, mode, duration, value, routing, true);
  // Each host can bind a different local interface. All other fields must agree.
  const clock = { ...timecode, bind: undefined };
  const reviewSha256 = routing.reviewSha256 && createHash('sha256')
    .update('Open Ambilight paired chase v1\n' + routing.reviewSha256 + '\n' + JSON.stringify(clock))
    .digest('hex');
  return { timecode, reviewSha256, pair: true };
}

// One writer owns the bridge lease throughout. Evaluate deadlines before
// accepting a request, even if a delayed timer hasn't fired yet.
export class PairArbiter {
  owner = 'primary';
  epoch = 1;
  matches = 0;
  stopped = false;
  awaitingBackup = false;

  constructor(show) {
    this.show = show;
  }

  eligible(now) {
    return !this.stopped && this.owner === 'primary' && this.matches >= 5 &&
      now - this.backup.at <= freshness &&
      aligned(this.primary, this.backup);
  }

  // Called only after a validated primary frame. A planned change needs the
  // same synchronized standby as a failure, plus a healthy output path.
  handover(now, acceptedAt = now) {
    // Reserve two 40 ms clock intervals for the first advancing backup label.
    // A nearly expired last observation must never retire a healthy primary.
    if (!this.eligible(now) || this.primary.at !== acceptedAt || now - acceptedAt > 90 ||
        now - this.backup.at > freshness - 80 || this.backup.position < this.primary.position ||
        this.primary.position < 0 || this.backup.position < 0) return false;
    this.owner = 'backup';
    this.awaitingBackup = true;
    this.epoch++;
    this.planned = true;
    return true;
  }

  check(now) {
    if (this.stopped) throw Error('Pair stopped.');
    const last = this[this.owner];
    if (this.awaitingBackup && now - last.at > freshness) {
      this.stopped = true;
      throw Error('Backup went stale before its first publication.');
    }
    if (!last || now - last.at < expiry) return;
    if (this.eligible(now) && this.backup.position > last.position) {
      this.owner = 'backup';
      this.awaitingBackup = true;
      this.epoch++;
      return;
    }
    this.stopped = true;
    throw Error('Owner lost without a synchronized backup.');
  }

  accept(role, sample, now) {
    this.check(now);
    if (!roles.includes(role) || (role === 'primary' && this.epoch > 1)) return false;
    const prev = this[role];
    const { position, generation, cue } = sample;
    if (!Number.isFinite(position) || !Number.isSafeInteger(generation) || generation < 0 ||
      !Number.isSafeInteger(cue) || cue <= 0 ||
      (prev && (prev.generation !== generation || position < prev.position ||
        Math.abs((position - prev.origin) * 1000 - (now - prev.start)) > freshness))) {
      this.stopped = true;
      throw Error('Clock discontinuity on ' + role + '.');
    }
    // Either desk may be one frame across a cue boundary. Compare each with the
    // reviewed timeline at its own position, including the player's pre-roll clamp.
    if (position >= this.show.duration || cue !== cueAt(this.show.cues, Math.max(0, position)) + 1) {
      this.stopped = true;
      throw Error('Timeline cue mismatch on ' + role + '.');
    }
    const current = { at: now, position, generation, origin: prev?.origin ?? position, start: prev?.start ?? now };
    // check() fences the primary based on the previous backup observation.
    // Recheck the actual first frame, even if a timer already changed owner.
    if (this.awaitingBackup) {
      if (!aligned(this.primary, current)) {
        this.stopped = true;
        throw Error('Backup lost alignment before its first publication.');
      }
      // Never render a duplicate or earlier label after a planned transfer.
      // Do not refresh the deadline while the backup catches up.
      if (this.planned && position <= this.primary.position) return false;
      this.awaitingBackup = false;
    }
    this[role] = current;
    if (this.owner === 'primary' && this.primary && this.backup) {
      const a = this.primary, b = this.backup;
      if (!aligned(a, b) || now - b.at > freshness || (prev && now - prev.at > freshness))
        this.matches = 0;
      else if (role === 'backup' && now - a.at <= freshness && prev && position > prev.position)
        this.matches++;
    }
    return role === this.owner;
  }
}

// A player supplies fresh playback positions only. It cannot supply DMX bytes,
// change routing, or acquire a Studio lease if the authority disappears.
export class PairLink {
  sent = 0;
  skipped = 0;
  static async create(address, file, review, patch, routePlan, identity) {
    requireDirectLoopback();
    const url = new URL(address);
    if (!identity && (url.origin !== address || url.hostname !== '127.0.0.1' || url.protocol !== 'http:' || !url.port))
      throw Error('Use the loopback port of the authenticated tunnel to the authority.');
    // Apply the same patch validation as a direct connection.
    new PlayerBridge(identity ? 'http://127.0.0.1:8091' : address, patch, routePlan);
    let credentials;
    try { credentials = JSON.parse(await readFile(file, 'utf8')); }
    catch { throw Error('Cannot read the pair ticket.'); }
    const { ticket, role, reviewSha256 } = credentials ?? {};
    if (!roles.includes(role) || typeof ticket !== 'string' || !/^[a-f0-9]{64}$/.test(ticket) ||
        review !== reviewSha256) throw Error('Invalid ticket for this review.');
    const tls = await readPairTls(identity, role, address);
    if (credentials.authority !== tls?.pins.authority || credentials.client !== tls?.fingerprint)
      throw Error('Ticket requires matching pair identities. No transport fallback.');
    return Object.assign(new PairLink(), {
      transport: tls ? pairTransport(tls) : undefined,
      address, ticket, role, review, routePlan, outputs: (tls ? 'Paired TLS · ' : 'Paired chase · ') + role, pair: { role },
    });
  }

  async post(path, body) {
    if (this.transport) return this.transport.post(path, body, this.ticket);
    const response = await fetch(this.address + '/pair/' + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(900),
      headers: { Authorization: 'Bearer ' + this.ticket, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error('Authority refused ' + path + '. Check the active role at the authority.');
    return response.json();
  }

  async open() {
    const { nonce } = await this.post('join', { review: this.review });
    if (!nonce) throw Error('Invalid authority response.');
    this.token = nonce;
  }

  get active() {
    return !!this.token && this.pair.owner === this.role && this.pair.active &&
      performance.now() - this.lastAck < expiry;
  }

  send(_packet, _dark, failed, expiresAt, sample) {
    if (!sample.healthy || performance.now() >= expiresAt)
      return failed(Error('Paired playback requires two renderers and fresh locked timecode.'));
    if (this.inFlight) {
      this.skipped++;
      return;
    }
    const nonce = this.token;
    const requested = performance.now();
    this.inFlight = true;
    const request = this.pairRequest;
    this.pairRequest = undefined;
    const confirmed = request && request.cue === sample.cue && request.generation === sample.generation &&
      requested - request.queued < freshness && this.role === 'primary';
    const transfer = confirmed && request.action === 'handover';
    const replace = confirmed && request.action === 'replace';
    if (request && !confirmed) request.finish(false);
    void this.post('frame', { nonce, ...sample, ...(transfer ? { transfer:true } : replace ? {replace:true} : {}) }).then((data) => {
      if (this.token !== nonce) return;
      if (!data.nonce) throw Error('Lost authority.');
      this.inFlight = false;
      this.token = data.nonce;
      this.lastAck = requested;
      this.pair = { ...data.state, role: this.role };
      this.sent = data.sent;
      if (transfer) {
        const relinquished = this.pair.planned === true && this.pair.owner === 'backup' && this.pair.epoch === 2;
        if (relinquished) {
          this.token = undefined;
          this.transport?.destroy();
        }
        request.finish(relinquished);
      } else if (replace) {
        request.finish(data.authorized === true && this.pair.replacement === 'open' && this.pair.epoch === 1);
      }
    }).catch((e) => {
      if (this.token !== nonce) return;
      this.inFlight = false;
      // A reset during the frame response is not an operator stop. Do not
      // reconnect to issue /stop on a new connection: the other desk may
      // still be healthy. Only the authority can decide transfer vs expiry.
      // Keep explicit refusals, invalid replies and clock faults fail-closed.
      const code = e?.cause?.code ?? e?.code;
      if (['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','ENETUNREACH','EHOSTUNREACH','UND_ERR_SOCKET'].includes(code) ||
          e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError') {
        this.token = undefined;
        this.pair = {role:this.role, active:false, eligible:false};
        this.transport?.destroy();
        return failed(Error('Frame link lost. Check the active owner at the authority. Output state unconfirmed.'));
      }
      failed(e);
    });
  }

  async close() {
    if (!this.token) return;
    this.token = undefined;
    try { await this.post('stop', {}); } finally { this.transport?.destroy(); }
  }
}

export async function servePair(bytes, options, reviewRoutes) {
  requireDirectLoopback();
  const { plan, bins, digest } = await unpackPlayer(bytes);
  const patch = buildPatch(plan.show.fixtures);
  const routing = reviewRoutes(digest, patch.universes, options.routePlan);
  const { reviewSha256 } = pairReview(digest, plan.mode, plan.show.duration, options.timecode, routing);
  if (!reviewSha256 || options.review !== reviewSha256)
    throw Error('Check the paired review and route coverage.');
  const renderer = new PlayerRenderer(plan, bins);
  const bridge = new PlayerBridge(options.bridge, patch, routing.routePlan);
  const arbiter = new PairArbiter(plan.show);
  const seat = new BackupSeat();
  const clients = new Map();
  const tls = await readPairTls(options['pair-tls'], 'authority', options.port);
  const bind = tls?.host ?? '127.0.0.1';
  await mkdir(options.tickets, { mode: 0o700 });
  for (const [filename, client] of [['primary',{role:'primary'}], ['backup-spare',seat.spare], ['backup',seat.first]]) {
    const {role} = client;
    const ticket = secret();
    await writeFile(join(options.tickets, filename + '.json'), JSON.stringify({ role, ticket, reviewSha256,
      authority: tls?.fingerprint, client: tls?.pins[role] }),
      { flag: 'wx', mode: 0o600 });
    clients.set('Bearer ' + ticket, client);
  }
  let opening, armedAt, closed, active = false, baseline = 0, acknowledged = 0, lastAck;
  function stop(reason) {
    if (closed) return closed;
    arbiter.stopped = true;
    console.log('Pair stopped · ' + reason);
    closed = (async () => {
      if (opening) await opening.catch(() => {});
      await bridge.close();
    })();
    closed.catch(() => console.error('Check the bridge. Release unconfirmed.'));
    return closed;
  }

  function watch(now) {
    if (arbiter.stopped) throw Error('Pair stopped.');
    if (bridge.sent !== acknowledged) {
      acknowledged = bridge.sent;
      lastAck = now;
    }
    const epoch = arbiter.epoch;
    try {
      if (armedAt !== undefined && !active && now - armedAt >= expiry)
        throw Error('First sample expired.');
      if (bridge.inFlight && now - lastAck >= expiry)
        throw Error('Bridge acknowledgement expired.');
      arbiter.check(now);
      if (seat.expire(arbiter, now))
        console.log('Silent standby fenced. Primary remains the sole output owner.');
      if (epoch !== arbiter.epoch) {
        if (bridge.inFlight || !bridge.sent) throw Error('Unconfirmed output at transfer.');
        baseline = bridge.sent;
        console.log('Backup owns playback · primary fenced for this run.');
      }
    } catch (error) {
      void stop(error.message);
      throw error;
    }
  }

  const config = { requestTimeout: 2000, headersTimeout: 1500, maxHeaderSize: 4096 };
  const handle = async (req, res) => {
    const arrived = performance.now();
    const reply = (code, data = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    const client = clients.get(req.headers.authorization);
    const size = Number(req.headers['content-length']);
    if (!client || req.headers.origin !== undefined || req.method !== 'POST' ||
      (tls ? !peerMatches(tls, req.socket, client.role) : req.socket.remoteAddress !== '127.0.0.1') ||
      !Number.isInteger(size) || size <= 0 || size > 2048 || req.headers['transfer-encoding'])
      return reply(403);
    const { role } = client;
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk.toString();
      const body = JSON.parse(raw);
      if (!body || typeof body !== 'object') return reply(409);
      const now = performance.now();
      watch(now);
      let authorized = false;
      if (role === 'primary' && arbiter.owner !== role) return reply(409);
      if (req.url === '/pair/join' && !client.used && body.review === reviewSha256) {
        if (role === 'backup' && (!active || !bridge.sent || !seat.join(client, arbiter, now, arrived))) return reply(409);
        if (client === seat.spare) console.log('Replacement standby joined. Awaiting fresh alignment.');
        if (role === 'primary') {
          client.used = true;
          opening = bridge.open();
          await opening;
          if (arbiter.stopped) return reply(409);
          armedAt = performance.now();
        }
      } else if (role === 'backup' && client !== seat.current) {
        // Check after receiving the whole request. An older connection may
        // finish its body after the standby timed out or was replaced.
        return reply(409);
      } else if (req.url === '/pair/stop' && client.used) {
        await stop('Requested by ' + role);
        return reply(200);
      } else if (req.url === '/pair/frame' && client.nonce && client.nonce === body.nonce) {
        client.nonce = undefined;
        if (now - client.issued >= expiry || body.healthy !== true) {
          void stop('Expired ' + role + ' sample.');
          return reply(409);
        }
        try {
          if (arbiter.accept(role, body, now)) {
            if (body.replace === true && !body.transfer && role === 'primary' && bridge.sent &&
                body.position >= 0 && now - lastAck < freshness)
              authorized = seat.authorize(arbiter, now);
            const planned = body.transfer === true && role === 'primary' && arbiter.eligible(now);
            // Let the previous primary write drain, without racing it or
            // queueing an additional primary frame behind the transfer.
            if (planned) {
              // The backup keeps reporting while primary publication pauses.
              // Require a matching or later label before retiring the primary.
              while (!arbiter.stopped && performance.now() - now < 80 &&
                     (bridge.inFlight || !arbiter.backup || arbiter.backup.position < body.position ||
                      performance.now() - arbiter.backup.at > 45)) await pause(2);
              watch(performance.now());
              if (arbiter.owner !== role || !bridge.token) return reply(409);
            }
            if (planned && bridge.sent && !bridge.inFlight && arbiter.handover(performance.now(), now)) {
              baseline = bridge.sent;
              console.log('Planned handover · primary fenced, waiting for advancing backup.');
            } else {
              // Keep one motor clock and the reviewed patch across the handover.
              const frame = renderer.sample(now, active ? undefined : { action: 'go' },
                { locked: true, position: body.position, generation: 0 });
              if (frame.error || frame.status.state !== 'playing' || body.cue !== frame.status.cue ||
                performance.now() - now > freshness) throw Error('Authority render diverged.');
              if (!bridge.inFlight) lastAck = now;
              bridge.send(frame.packet, frame.status.blackout, (e) => void stop(e.message), now + freshness);
              active = true;
            }
          }
        } catch (error) {
          void stop(error.message);
          throw error;
        }
      } else return reply(409);
      client.issued = performance.now();
      client.nonce = secret();
      reply(200, { nonce: client.nonce, sent: bridge.sent, authorized, state: {
        owner: arbiter.owner, epoch: arbiter.epoch, eligible: arbiter.eligible(client.issued), active: bridge.sent > baseline,
        replacement: seat.status(client.issued), joinMs: Math.max(0, Math.floor(seat.until - client.issued)),
        planned: !!arbiter.planned, matches: arbiter.matches,
        peerAgeMs: arbiter[role === 'primary' ? 'backup' : 'primary']
          ? Math.round(client.issued - arbiter[role === 'primary' ? 'backup' : 'primary'].at) : null,
        skewMs: arbiter.primary && arbiter.backup ?
          Math.round((arbiter.backup.position - arbiter.primary.position) * 1000 - (arbiter.backup.at - arbiter.primary.at)) : null,
      } });
    } catch {
      if (req.url === '/pair/join' && role === 'primary' && opening && armedAt === undefined) void stop('Bridge unavailable.');
      reply(409);
    }
  };
  const server = tls ? pairServer(tls, config, handle) : createServer(config, handle);
  server.maxConnections = 16;
  server.listen(Number(options.port), bind, () =>
    console.log('Paired chase authority · ' + (tls ? 'mTLS ' : '') + bind + ':' + options.port + ' · review ' + reviewSha256));
  const timer = setInterval(() => {
    if (!arbiter.stopped) {
      try { watch(performance.now()); } catch { /* watch closes the lease */ }
    }
  }, 20);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.once(signal, () => {
    clearInterval(timer);
    server.close();
    server.closeAllConnections();
    void stop('Authority shut down.');
  });
}
