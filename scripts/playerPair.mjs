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
// The monotonic clock is fractional. Subtracting a minute from the deadline
// can move the opening instant in either direction, admitting an earlier
// arrival or rejecting one at the grant. Preserve the original timestamp.
const grantedArrival = (seat, arrived, now) =>
  Number.isFinite(arrived) && arrived >= seat.grantedAt && arrived <= now;
const aligned = (a, b) => Math.abs((a.position - b.position) * 1000 - (a.at - b.at)) <= 85;
const other = role => role === 'primary' ? 'backup' : 'primary';

// A joined but silent standby cannot retain stop rights indefinitely. Only
// the primary can admit the separately ticketed replacement. The backup role
// and its pinned TLS identity stay fixed, the active ticket never rolls back.
export class BackupSeat {
  first = { role:'backup' };
  spare = { role:'backup' };
  current = this.first;
  grantedAt = Infinity;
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
    this.grantedAt = now;
    this.until = now + replacementWindow;
    return true;
  }

  join(client, arbiter, now, arrived = now) {
    if (client.used || arbiter.stopped || arbiter.owner !== 'primary' ||
        !arbiter.primary || now - arbiter.primary.at > freshness) return false;
    if (client !== this.current && (client !== this.spare || this.status(now) !== 'open' ||
        !grantedArrival(this, arrived, now))) return false;
    this.current = client;
    client.used = true;
    client.issued = now;
    this.until = 0;
    return true;
  }
}

// Recovery never revives the old primary ticket. A replacement must have its
// own ticket, the pinned primary identity, a new operator grant and a new
// series of synchronized samples. It may not take over automatically.
export class PrimarySeat {
  first = { role:'primary' };
  recovery = { role:'primary' };
  grantedAt = Infinity;
  until = 0;

  current(gate) {
    if (gate.epoch === 1) return this.first;
    if (gate.recovering || gate.epoch === 3) return this.recovery;
  }

  status(gate, now) {
    if (gate.epoch === 1) return 'original';
    if (gate.epoch === 3) return 'returned';
    if (gate.recovering) return 'aligning';
    if (this.recovery.used || gate.epoch !== 2) return 'spent';
    return now < this.until ? 'open' : 'available';
  }

  authorize(gate, now) {
    if (this.status(gate, now) !== 'available' || gate.stopped || gate.awaitingBackup ||
        gate.owner !== 'backup' || !gate.backup || now - gate.backup.at > freshness) return false;
    this.grantedAt = now;
    this.until = now + replacementWindow;
    return true;
  }

  join(client, gate, now, arrived = now) {
    if (client !== this.recovery || this.status(gate, now) !== 'open' ||
        !grantedArrival(this, arrived, now) || gate.stopped || gate.awaitingBackup ||
        gate.owner !== 'backup' || now - gate.backup.at > freshness) return false;
    this.until = 0;
    client.used = true;
    client.issued = now;
    gate.primary = undefined;
    gate.recovering = true;
    gate.matches = 0;
    return true;
  }

  expire(gate, now) {
    if (!gate.recovering || gate.stopped || now - this.recovery.issued < expiry) return false;
    this.recovery.nonce = undefined;
    gate.recovering = false;
    gate.primary = undefined;
    gate.matches = 0;
    return true;
  }
}

// Ticket-bearing requests must never travel through an environment proxy.
function requireDirectLoopback() {
  if (process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy') ||
    /(?:^|\s)--use-env-proxy(?:\s|$)/.test(process.env.NODE_OPTIONS ?? ''))
    throw Error('Disable Node environment proxying before using paired chase.');
}

export function pairReview(digest, mode, duration, value, routing, takeover = '250') {
  if (!['125', '250'].includes(takeover)) throw Error('Expected --takeover-ms 125 or 250.');
  const { timecode } = reviewClock(digest, mode, duration, value, routing, true);
  // Each host can bind a different local interface. All other fields must agree.
  const clock = { ...timecode, bind: undefined };
  const reviewSha256 = routing.reviewSha256 && createHash('sha256')
    .update('Open Ambilight paired chase v3\n' + takeover + '\n' + routing.reviewSha256 + '\n' + JSON.stringify(clock))
    .digest('hex');
  return { timecode, reviewSha256, pair: true, takeoverMs: Number(takeover) };
}

// One writer owns the bridge lease throughout. Evaluate deadlines before
// accepting a request, even if a delayed timer hasn't fired yet.
export class PairArbiter {
  owner = 'primary';
  epoch = 1;
  matches = 0;
  stopped = false;
  awaitingBackup = false;
  awaitingPrimary = false;
  recovering = false;

  constructor(show, takeoverMs = expiry) {
    if (![125, 250].includes(takeoverMs)) throw Error('Invalid primary watchdog.');
    this.takeoverMs = takeoverMs;
    this.peerLimitMs = takeoverMs === 125 ? 75 : freshness;
    this.show = show;
  }

  eligible(now) {
    return !this.stopped && this.owner === 'primary' && !this.awaitingPrimary && this.matches >= 5 &&
      now - this.backup.at <= this.peerLimitMs &&
      aligned(this.primary, this.backup);
  }

  canReturn(now) {
    return !this.stopped && this.owner === 'backup' && this.recovering && this.matches >= 5 &&
      now - this.primary.at <= freshness && now - this.backup.at <= freshness &&
      aligned(this.primary, this.backup);
  }

  // Called only after a validated owner frame. A planned change needs the
  // same synchronized standby as a failure, plus a healthy output path.
  handover(now, acceptedAt = now, returning = false) {
    // Reserve two 40 ms clock intervals for the first advancing peer label.
    // A nearly expired last observation must never retire a healthy owner.
    const from = this[this.owner], to = this[other(this.owner)];
    if (!(returning ? this.canReturn(now) : this.eligible(now)) ||
        from.at !== acceptedAt || now - acceptedAt > 90 ||
        now - to.at > freshness - 80 || to.position < from.position ||
        from.position < 0 || to.position < 0) return false;
    this.owner = other(this.owner);
    this.awaitingBackup = !returning;
    this.awaitingPrimary = returning;
    this.recovering = false;
    this.transferFrom = from;
    this.matches = 0;
    this.epoch++;
    this.planned = true;
    return true;
  }

  check(now) {
    if (this.stopped) throw Error('Pair stopped.');
    const last = this[this.owner];
    if ((this.awaitingBackup || this.awaitingPrimary) && now - last.at > freshness) {
      this.stopped = true;
      throw Error((this.awaitingPrimary ? 'Primary' : 'Backup') + ' went stale before its first publication.');
    }
    if (!last || now - last.at < (this.owner === 'primary' ? this.takeoverMs : expiry)) return;
    if (this.eligible(now) && this.backup.position > last.position) {
      this.owner = 'backup';
      this.awaitingBackup = true;
      this.transferFrom = last;
      this.matches = 0;
      this.planned = false;
      this.epoch++;
      return;
    }
    this.stopped = true;
    throw Error('Owner lost without a synchronized backup.');
  }

  accept(role, sample, now) {
    this.check(now);
    if (!roles.includes(role) || (role === 'primary' && this.owner === 'backup' && !this.recovering)) return false;
    const prev = this[role];
    const { position, generation, cue, labelAgeMs = 0 } = sample;
    // Timecode labels are discrete. Their age includes both the wait for
    // the desk tick and agreement between its two renderers. Compare the
    // label cadence without interpreting variable render time as clock drift.
    // All lease, alignment and handover checks still use actual arrival time.
    const observed = now - labelAgeMs;
    const drift = prev ? (position - prev.origin) * 1000 - (observed - prev.start) : 0;
    if (!Number.isFinite(position) || !Number.isSafeInteger(generation) || generation < 0 ||
      !Number.isSafeInteger(cue) || cue <= 0 || !Number.isFinite(labelAgeMs) ||
      labelAgeMs < 0 || labelAgeMs > freshness ||
      (prev && (prev.generation !== generation || position < prev.position ||
        (position === prev.position && now - prev.advanced > freshness) ||
        Math.abs(drift) > freshness))) {
      this.stopped = true;
      throw Error(`Clock discontinuity on ${role}. Age ${Math.round(labelAgeMs)} ms, drift ${Math.round(drift)} ms.`);
    }
    // Either desk may be one frame across a cue boundary. Compare each with the
    // reviewed timeline at its own position, including the player's pre-roll clamp.
    if (position >= this.show.duration || cue !== cueAt(this.show.cues, Math.max(0, position)) + 1) {
      this.stopped = true;
      throw Error('Timeline cue mismatch on ' + role + '.');
    }
    const current = { at: now, position, generation, origin: prev?.origin ?? position, start: prev?.start ?? observed,
      advanced: prev && position === prev.position ? prev.advanced : now };
    // Compare the first publication against the previous owner's last sample,
    // even while the outgoing backup continues chasing as a silent standby.
    if (role === this.owner && (this.awaitingBackup || this.awaitingPrimary)) {
      if (!aligned(this.transferFrom, current)) {
        this.stopped = true;
        throw Error((this.awaitingPrimary ? 'Primary' : 'Backup') + ' lost alignment before its first publication.');
      }
      // Never render a duplicate or earlier label after a planned transfer.
      // Do not refresh the deadline while the backup catches up.
      if (position <= this.transferFrom.position) return false;
      this.awaitingBackup = false;
      this.awaitingPrimary = false;
    }
    this[role] = current;
    if ((this.owner === 'primary' || this.recovering) && !this.awaitingPrimary && this.primary && this.backup) {
      const a = this[this.owner], b = this[other(this.owner)];
      if (!aligned(a, b) || now - b.at > freshness || (prev && now - prev.at > freshness))
        this.matches = 0;
      else if (role !== this.owner && now - a.at <= freshness && prev && position > prev.position)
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
      address, ticket, role, review, routePlan, outputs: (tls ? 'Paired TLS · ' : 'Paired chase · ') + role,
      pair: { role, returning: credentials.recovery === true },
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
    return !!this.token && this.pair.owner === this.role && this.pair.active === true &&
      performance.now() - this.lastAck < (this.pair.takeoverMs ?? expiry);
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
      requested - request.queued < freshness && Number.isSafeInteger(request.epoch) && request.epoch === this.pair?.epoch &&
      this.role === (['recover','failback'].includes(request.action) ? 'backup' : 'primary');
    const transfer = confirmed && request.action === 'handover';
    const replace = confirmed && request.action === 'replace';
    const recover = confirmed && request.action === 'recover';
    const failback = confirmed && request.action === 'failback';
    if (request && !confirmed) request.finish(false);
    const action = transfer ? {transfer:true} : replace ? {replace:true} : recover ? {recover:true} :
      failback ? {failback:true} : {};
    void this.post('frame', { nonce, ...sample, ...action }).then((data) => {
      if (this.token !== nonce) return;
      if (!data.nonce) throw Error('Lost authority.');
      this.inFlight = false;
      this.token = data.nonce;
      this.lastAck = requested;
      this.pair = { ...data.state, role: this.role };
      this.sent = data.sent;
      if (transfer) {
        const relinquished = this.pair.planned === true && this.pair.owner === 'backup' &&
          this.pair.epoch === request.epoch + 1;
        if (relinquished) {
          this.token = undefined;
          this.transport?.destroy();
        }
        request.finish(relinquished);
      } else if (replace) {
        request.finish(data.authorized === true && this.pair.replacement === 'open' && this.pair.owner === 'primary');
      } else if (recover) {
        request.finish(data.authorized === true && this.pair.recovery === 'open' && this.pair.epoch === 2);
      } else if (failback) {
        // Stay joined. The outgoing backup now chases silently and must
        // demonstrate five fresh matches before a second automatic takeover.
        request.finish(this.pair.planned === true && this.pair.owner === 'primary' && this.pair.epoch === 3);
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
  const { reviewSha256, takeoverMs } = pairReview(digest, plan.mode, plan.show.duration, options.timecode, routing, options['takeover-ms']);
  if (!reviewSha256 || options.review !== reviewSha256)
    throw Error('Check the paired review and route coverage.');
  const renderer = PlayerRenderer.preparedChase(plan, bins);
  const bridge = new PlayerBridge(options.bridge, patch, routing.routePlan);
  const arbiter = new PairArbiter(plan.show, takeoverMs);
  const seat = new BackupSeat();
  const primarySeat = new PrimarySeat();
  const clients = new Map();
  const tls = await readPairTls(options['pair-tls'], 'authority', options.port);
  const bind = tls?.host ?? '127.0.0.1';
  await mkdir(options.tickets, { mode: 0o700 });
  for (const [filename, client] of [['primary',primarySeat.first], ['primary-return',primarySeat.recovery],
      ['backup-spare',seat.spare], ['backup',seat.first]]) {
    const {role} = client;
    const ticket = secret();
    await writeFile(join(options.tickets, filename + '.json'), JSON.stringify({ role, ticket, reviewSha256,
      recovery: client === primarySeat.recovery || undefined,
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
      if (primarySeat.expire(arbiter, now))
        console.log('Returning primary went silent. Backup retains output.');
      if (epoch !== arbiter.epoch) {
        if (bridge.inFlight || !bridge.sent) throw Error('Unconfirmed output at transfer.');
        baseline = bridge.sent;
        console.log('Backup selected · previous primary ticket fenced. Awaiting fresh backup output.');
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
      if (req.url === '/pair/join' && !client.used && body.review === reviewSha256) {
        if (role === 'backup' && (!active || !bridge.sent || !seat.join(client, arbiter, now, arrived))) return reply(409);
        if (client === seat.spare) console.log('Replacement standby joined. Awaiting fresh alignment.');
        if (client === primarySeat.recovery) {
          if (!active || bridge.sent <= baseline || !primarySeat.join(client, arbiter, now, arrived)) return reply(409);
          console.log('Returning primary joined silently. Operator handback required.');
        } else if (client === primarySeat.first) {
          if (arbiter.epoch !== 1) return reply(409);
          client.used = true;
          opening = bridge.open();
          await opening;
          if (arbiter.stopped) return reply(409);
          armedAt = performance.now();
        }
      } else if (client !== (role === 'backup' ? seat.current : primarySeat.current(arbiter))) {
        // Check after receiving the whole request. An older connection may
        // finish its body after the standby timed out or was replaced.
        return reply(409);
      } else if (req.url === '/pair/stop' && client.used) {
        await stop('Requested by ' + role);
        return reply(200);
      } else if (req.url === '/pair/frame' && client.nonce && client.nonce === body.nonce) {
        client.nonce = undefined;
        if (now - client.issued >= expiry || body.healthy !== true ||
            !Number.isFinite(body.labelAgeMs) || body.labelAgeMs < 0 || body.labelAgeMs + now - arrived > freshness) {
          void stop('Expired ' + role + ' sample.');
          return reply(409);
        }
        try {
          if (arbiter.accept(role, { ...body, labelAgeMs: body.labelAgeMs + (now - arrived) }, now)) {
            const actions = [body.replace, body.recover, body.transfer, body.failback].filter(Boolean).length;
            if (actions === 1 && bridge.sent > baseline && body.position >= 0 && now - lastAck < freshness) {
              if (body.replace === true && role === 'primary') authorized = seat.authorize(arbiter, now);
              if (body.recover === true && role === 'backup') authorized = primarySeat.authorize(arbiter, now);
            }
            const returning = body.failback === true && role === 'backup' && arbiter.canReturn(now);
            const planned = actions === 1 && (returning ||
              (body.transfer === true && role === 'primary' && arbiter.eligible(now)));
            // Drain the outgoing owner's write without queuing another one.
            if (planned) {
              const peer = other(role);
              while (!arbiter.stopped && performance.now() - now < 80 &&
                     (bridge.inFlight || !arbiter[peer] || arbiter[peer].position < body.position ||
                      performance.now() - arbiter[peer].at > 45)) await pause(2);
              watch(performance.now());
              if (arbiter.owner !== role || !bridge.token) return reply(409);
            }
            if (planned && bridge.sent > baseline && !bridge.inFlight &&
                arbiter.handover(performance.now(), now, returning)) {
              baseline = bridge.sent;
              console.log(returning ? 'Planned return · awaiting advancing primary. Backup remains silent.' :
                'Planned handover · primary fenced, waiting for advancing backup.');
            } else {
              // Keep one motor clock and the reviewed patch across the handover.
              const frame = renderer.sample(now, active ? undefined : { action: 'go' },
                { locked: true, generation: 0, position: body.position });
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
        takeoverMs, peerLimitMs: arbiter.peerLimitMs, replacement: seat.status(client.issued),
        recovery: primarySeat.status(arbiter, client.issued),
        canReturn: arbiter.canReturn(client.issued),
        joinMs: Math.max(0, Math.floor((arbiter.owner === 'primary' ? seat.until : primarySeat.until) - client.issued)),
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
