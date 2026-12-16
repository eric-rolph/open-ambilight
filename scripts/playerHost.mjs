import { Worker } from 'node:worker_threads';
import { createWriteStream, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { once } from 'node:events';
import { unpackPlayer, PLAYER_RATE, buildPatch, routeCoverage, validateRoutePlan } from './playerRuntime.mjs';
import { PairLink, pairReview } from './playerPair.mjs';
import { PlayerBridge } from './playerBridge.mjs';
import { listenClock, reviewClock } from './playerTimecode.mjs';

const period = 1000 / PLAYER_RATE;
const recentLabel = (sample, delay = 0) =>
  sample?.locked && Number.isFinite(sample.ageMs) && sample.ageMs >= 0 && sample.ageMs + delay <= 125;
const audioLabel = { recording: 'Recording analysis', clock: 'Show clock', nightfall: 'Nightfall analysis' };
const message = (e) => String(e?.message || e).slice(0, 300);

// The show remains portable. Only the local review binds its digest to a venue's
// resolved destinations. Whitespace and JSON key order do not change that review.
export function reviewRoutes(digest, universes, value) {
  const routePlan = validateRoutePlan(value);
  const coverage = routeCoverage(routePlan, universes);
  const reviewSha256 = coverage.missing.length
    ? undefined
    : createHash('sha256')
        .update('Open Ambilight player routes v1\n' + digest + '\n' + JSON.stringify(routePlan))
        .digest('hex');
  return { routePlan, universes, coverage, reviewSha256 };
}

export class PlayerHost {
  workers = new Set();
  results = new Map();
  seq = 0;
  revision = 0;
  frames = 0;
  missed = 0;
  fps = 0;
  times = [];
  log = [];
  cutoff = 0;
  lastCount = 0;
  fault = null;
  active = false;
  closing = false;
  closed = false;

  static async create(input, options = {}) {
    const { plan, bins, digest } = await unpackPlayer(input);
    const { show } = plan,
      patch = buildPatch(show.fixtures);
    const host = new PlayerHost();
    host.info = {
      digest,
      name: show.name,
      audio: audioLabel[plan.audio],
      recording:
        plan.audio === 'recording' && !options.bridge && !options.timecode ? show.beatSha256 : undefined,
      rate: PLAYER_RATE,
      fixtures: show.fixtures.length,
      universes: patch.universes,
      review: patch.requiresReview,
      cues: show.cues.map(({ name, time, fade }) => ({ name, time, fade })),
    };
    let routing;
    if (options.routePlan !== undefined) {
      routing = reviewRoutes(digest, patch.universes, options.routePlan);
      if (routing.coverage.missing.length)
        throw Error('Missing route for U' + routing.coverage.missing[0] + '. Check --inspect --routes.');
    }
    if (options.standby && (!options.bridge || !options.timecode || options.single))
      throw Error('Standby needs a reviewed bridge, two renderers and external timecode.');
    if (options.pair && (options.standby || options.single || !options.bridge || !options.timecode))
      throw Error('Paired chase needs two renderers, an authority and timecode.');
    const clockReview =
      options.timecode === undefined
        ? undefined
        : options.pair
          ? pairReview(digest, plan.mode, show.duration, options.timecode, routing, options['takeover-ms'])
          : reviewClock(digest, plan.mode, show.duration, options.timecode, routing, options.standby);
    host.standby = !!options.standby;
    if (host.standby) host.info.standby = true;
    if (clockReview) host.info.timecode = clockReview.timecode;
    if (options.bridge) {
      const review = clockReview ?? routing;
      if (review) {
        if (options.review !== review.reviewSha256)
          throw Error(
            'Review the show with its clock and route options. Supply reviewSha256 from --inspect.',
          );
        host.info.reviewSha256 = review.reviewSha256;
      } else if (options.review !== digest)
        throw Error('Review this exact snapshot first. Supply its complete SHA-256 with --review.');
      host.bridge = options.pair
        ? await PairLink.create(options.bridge, options.pair, options.review, patch, routing.routePlan, options['pair-tls'])
        : new PlayerBridge(options.bridge, patch, routing?.routePlan);
      if (options.pair) host.info.pair = host.bridge.role;
    }
    host.reload = !!options.reload;
    host.redundant = !options.single;
    host.journal = options.journal;
    try {
      if (!host.journal) {
        const folder = join(homedir(), '.open-ambilight', 'player');
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        host.journal = join(
          folder,
          new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.jsonl',
        );
      }
      host.out = createWriteStream(host.journal, { flags: 'wx', mode: 0o600 });
      await once(host.out, 'open');
      host.out.on('error', (e) => void host.stop('Journal failure. ' + message(e)));
      host.note('Snapshot verified', {
        version: 1,
        digest,
        mode: plan.mode,
        rate: PLAYER_RATE,
        output: options.bridge || null,
        standby: host.standby,
        pair: host.info.pair,
        reviewSha256: host.info.reviewSha256,
        timecode: host.info.timecode,
      });
      if (host.info.timecode) {
        host.clock = await listenClock(
          host.info.timecode,
          show.duration,
          (error) => void host.stop('ArtTimeCode input failed. ' + message(error)),
        );
        if (host.closing) {
          host.clock.close();
          throw Error(host.fault || 'Player closed during clock setup.');
        }
      }
      // Never transfer the same backing store to both workers. Each owns a
      // separate parsed show, analyzer, executor rack and motion state.
      const ready = Array.from({ length: host.redundant ? 2 : 1 }, (_, i) => host.spawn(i + 1, plan, bins));
      await Promise.all(ready);
      if (host.closing) throw Error(host.fault || 'Player closed while loading.');
      await new Promise((resolve, reject) => {
        host.initial = { resolve, reject };
        host.dispatch();
      });
      if (host.closing) throw Error(host.fault || 'Player closed on initial render.');
      host.note('Ready for GO');
      return host;
    } catch (e) {
      await host.stop(message(e));
      throw e;
    }
  }

  note(text, fields = {}) {
    const now = new Date().toISOString();
    const entry = {
      at: now,
      event: text,
      seq: this.seq,
      revision: this.revision,
      cue: this.current?.cue,
      time: this.current?.time,
      state: this.current?.state,
      ...fields,
    };
    if (this.out && !this.out.destroyed && !this.out.writableEnded)
      this.out.write(JSON.stringify(entry) + '\n');
    if (text !== 'Clock') {
      this.log.push(now.slice(11, 19) + ' UTC  ' + text);
      if (this.log.length > 12) this.log.shift();
    }
  }

  spawn(id, plan, bins) {
    const worker = new Worker(new URL('./playerWorker.mjs', import.meta.url), {
      workerData: { plan, bins, paired: !!this.info.pair },
    });
    const renderer = { id, worker, last: 0 };
    this.workers.add(renderer);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Renderer start timed out.')), 30000);
      const lost = (reason) => {
        clearTimeout(timer);
        if (!renderer.ready) reject(Error(reason));
        this.drop(renderer, reason);
      };
      worker.once('error', (e) => lost(message(e)));
      worker.once('exit', (code) => lost('Renderer exited (' + code + ').'));
      worker.on('message', (response) => {
        if (response.ready) {
          clearTimeout(timer);
          renderer.ready = true;
          resolve();
        } else if (!this.closing && this.workers.has(renderer)) {
          try {
            this.receive(renderer, response);
          } catch (e) {
            void this.stop(message(e));
          }
        }
      });
    });
  }

  drop(w, reason) {
    if (!this.workers.delete(w)) return;
    void w.worker.terminate();
    if (this.closing) return;
    this.note('Renderer ' + w.id + ' lost. ' + reason);
    if (!this.workers.size) void this.stop('No renderer available.');
    else
      for (const [seq, row] of this.results) {
        if (!row.completed && row.candidate && [...this.workers].every((x) => x.last >= seq))
          this.commit(seq, row);
      }
  }

  status() {
    const sorted = this.times.slice().sort((a, b) => a - b);
    const routes = this.bridge?.routePlan?.routes.length;
    return {
      ...this.current,
      external: this.clock?.sample(performance.now()),
      sampleAge: this.frameTime === undefined ? 0 : (performance.now() - this.frameTime) / 1000,
      ...(this.closing
        ? {
            state: 'stopped',
            blackout: true,
            manualBlackout: false,
            next: 0,
            automatic: false,
            lit: 0,
            monitor: Array(60).fill('#000000'),
          }
        : {}),
      revision: this.revision,
      frames: this.frames,
      missed: this.missed,
      fps: this.active ? this.fps : 0,
      p95: +(sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] || 0).toFixed(2),
      renderers: this.workers.size,
      redundant: this.redundant,
      bridge: this.bridge
        ? (this.bridge.outputs || 'Bridge selected') +
          (routes ? ' · ' + routes + (routes === 1 ? ' route' : ' routes') : '')
        : null,
      sent: this.bridge?.sent || 0,
      skipped: this.bridge?.skipped || 0,
      pair: this.bridge?.pair && { ...this.bridge.pair,
        active: this.bridge.pair.active === true &&
          performance.now() - this.bridge.lastAck < (this.bridge.pair.takeoverMs ?? 250),
        joinMs: Math.max(0,Math.floor((this.bridge.pair.joinMs || 0) - (performance.now() - this.bridge.lastAck))) || 0,
        peerAgeMs: this.bridge.pair.peerAgeMs == null ? null :
          Math.round(this.bridge.pair.peerAgeMs + Math.max(0,performance.now()-this.bridge.lastAck)),
        eligible: !!this.bridge.pair.eligible &&
          (this.bridge.pair.peerAgeMs ?? 0) + performance.now() - this.bridge.lastAck < (this.bridge.pair.peerLimitMs ?? 125),
        canReturn: !!this.bridge.pair.canReturn &&
          (this.bridge.pair.peerAgeMs ?? 0) + performance.now() - this.bridge.lastAck < 125 },
      outputActive: this.info.pair ? this.bridge.active : !!this.bridge?.token && (!this.standby || (!!this.taken && this.bridge.sent > this.takeBaseline)),
      standby: !!this.standby && !this.taken,
      taking: !!this.standby && !!this.opening && !this.taken,
      sampledAt: performance.now(),
      awaitingFirstFrame: !!this.taken && !!this.bridge?.token && this.bridge.sent === this.takeBaseline,
      releasePending: !!this.releasing,
      reload: this.reload && this.closed,
      fault: this.fault,
      ...(this.initialFault ? { initialFault: this.initialFault } : {}),
      log: this.log,
    };
  }

  // Absolute clock. Never run a catch-up burst after a missed deadline.
  schedule() {
    if (this.closing || !this.active) return;
    const wake = () => {
      if (this.closing || !this.active) return;
      const late = performance.now() - this.deadline;
      if (late < -0.25) {
        this.timer = setTimeout(wake, Math.max(1, late * -1));
        return;
      }
      const skipped = Math.max(0, Math.floor(late / period));
      this.deadline += period * (skipped + 1);
      this.missed += skipped;
      if (late > 500) return void this.stop('Supervisor stalled. Check playback timing.');
      const pending = this.results.get(this.seq);
      if (pending && !pending.completed && pending.candidate && performance.now() - pending.t >= 100) {
        for (const w of this.workers) if (w.last < this.seq) this.drop(w, 'No response within 100 ms.');
        if (this.closing || !this.active) return;
      }
      if (this.results.get(this.seq)?.completed === false) this.missed++;
      else this.dispatch();
      this.schedule();
    };
    this.timer = setTimeout(wake, Math.max(1, this.deadline - performance.now()));
  }

  // Recheck after any async bridge connection and again on the dispatch frame.
  // A new lock may point to a different section even when the held cue is unchanged.
  joinIssue(action, generation, external) {
    if (!external) return;
    if (action === 'seek') return 'Locate on the external clock.';
    if (action !== 'go' && action !== 'resume' && !(action === 'restore' && this.current.state === 'playing'))
      return;
    if (!external.locked || generation !== external.generation || external.position === null)
      return 'Check ArtTimeCode lock and confirm the incoming position again.';
    if (action !== 'restore' && external.position >= this.current.duration)
      return 'Move timecode before the end of the show.';
  }

  dispatch() {
    const seq = ++this.seq;
    const job = this.waiting;
    this.waiting = undefined;
    const t = performance.now();
    const external = this.clock?.sample(t);
    const issue = job && this.joinIssue(job.command.action, job.generation, external);
    if (job && !job.urgent && (issue || job.revision !== this.revision || job.cue !== this.current.cue)) {
      job.reject(Error(issue || 'Cue changed. Check the current cue and try again.'));
    } else if (job) this.executing = job;
    const command = this.executing?.command;
    const row = { completed: false, t, command, external, expiresAt: t + (this.initial ? 5000 : 250) };
    this.results.set(seq, row);
    row.guard = setTimeout(
      () => {
        if (!row.completed) void this.stop('No renderer delivered a frame within the deadline.');
      },
      this.initial ? 5000 : 250,
    );
    for (const w of this.workers) w.worker.postMessage({ seq, t, command, external });
  }

  receive(w, { seq, status, packet, error, elapsed }) {
    const row = this.results.get(seq);
    if (!row || w.last + 1 !== seq) throw Error('Renderer sequence error.');
    w.last = seq;
    if (!row.candidate) {
      row.candidate = { status, packet, error, elapsed };
      row.state = JSON.stringify([status, error]);
    } else {
      const primary = row.candidate.packet;
      if (
        row.state !== JSON.stringify([status, error]) ||
        !Buffer.from(primary.buffer, primary.byteOffset, primary.length).equals(packet)
      )
        return void this.stop('Renderers disagree on frame ' + seq + '. Check the show before restarting.');
      row.candidate.elapsed = Math.max(elapsed, row.candidate.elapsed);
    }
    if ([...this.workers].every((x) => x.last >= seq)) this.commit(seq, row);
  }

  commit(seq, row) {
    if (this.closing || row.completed) return;
    if (performance.now() >= row.expiresAt)
      return void this.stop('Expired renderer result. Playback stopped.');
    clearTimeout(row.guard);
    row.completed = true;
    this.results.delete(seq);
    const { status, packet, error, elapsed } = row.candidate;
    const changed = this.current?.cue !== status.cue;
    const syncHold = status.syncHold && !this.current?.syncHold;
    this.current = status;
    this.frameTime = row.t;
    if (this.initial) {
      this.initial.resolve();
      this.initial = undefined;
    } else {
      this.frames++;
      this.times.push(elapsed);
      if (this.times.length > 200) this.times.shift();
      const job = this.executing;
      this.executing = undefined;
      if (job && !error) {
        this.revision++;
        this.note(
          'Operator · ' +
            row.command.action +
            (row.command.value === undefined ? '' : ' ' + row.command.value),
          { command: row.command, clock: row.t, external: row.external },
        );
      } else if (syncHold) {
        this.revision++;
        this.note('Timecode held · confirm position before resuming', {
          clock: row.t,
          external: row.external,
        });
      } else if (changed) {
        this.revision++;
        this.note('Cue ' + status.cue + ' · ' + status.name, { clock: row.t });
      }
      // An open lease alone must never publish a standby frame. Also exclude
      // renders already in flight when the bridge returned its handshake.
      if (this.takeRequest && (status.state !== 'playing' || !this.bridge?.token))
        return void this.stop('Playback or output changed while taking control.');
      if (this.takeRequest && row.t >= this.takeRequest.after) {
        const problem = this.takeIssue(this.takeRequest);
        if (problem || !recentLabel(row.external, performance.now() - row.t) || row.external.generation !== this.takeRequest.generation)
          return void this.stop(problem || 'Clock changed during takeover.');
        this.takeBaseline = this.bridge.sent;
        this.taken = true;
        this.revision++;
        this.note('Operator took output', {
          external: row.external,
          frameSha256: createHash('sha256').update(packet).digest('hex'),
        });
        clearTimeout(this.takeRequest.deadline);
        this.takeRequest.resolve();
        this.takeRequest = undefined;
      }
      if (status.state === 'ended' || status.state === 'ready') {
        this.taken = false;
        this.active = false;
        clearTimeout(this.timer);
        if (this.bridge?.token) void this.release();
        if (status.state === 'ended') this.note('End of timeline');
      } else if (
        (!this.standby || this.taken) &&
        this.bridge?.token &&
        (status.blackout || !this.waiting?.urgent)
      ) {
        if (this.bridge.pair?.epoch && this.bridge.pair.epoch !== this.pairEpoch) {
          this.pairEpoch = this.bridge.pair.epoch;
          this.note('Paired playback owner · ' + this.bridge.pair.owner, { epoch: this.pairEpoch });
        }
        if (this.bridge.pair?.owner === 'primary' && this.bridge.pair.replacement !== this.pairSeat) {
          this.pairSeat = this.bridge.pair.replacement;
          const event = {
            lost: 'Standby fenced. No qualified backup.',
            replaced: 'Replacement standby joined. Verify fresh alignment.',
            spent: 'Replacement fenced. No spare remains.',
          }[this.pairSeat];
          if (event) this.note(event, { standby: this.pairSeat });
        }
        if (this.bridge.pair?.owner === 'backup' && this.bridge.pair.recovery !== this.recoverySeat) {
          this.recoverySeat = this.bridge.pair.recovery;
          this.note('Primary recovery · ' + this.recoverySeat, { recovery: this.recoverySeat });
        }
        const delay = performance.now() - row.t;
        // A slow render may have been superseded by an advancing, locked
        // label. Withhold the old packet entirely. No heartbeat, renewal,
        // queued operator action or catch-up frame is allowed on its behalf.
        const skipped = this.info.pair && !error && this.workers.size === 2 &&
          status.state === 'playing' && !status.syncHold && !status.manualBlackout &&
          !this.pairPending && !this.bridge.pairRequest && recentLabel(row.external) && !recentLabel(row.external, delay) &&
          this.superseded(row.external);
        if (skipped) {
          this.bridge.skipped++;
          this.note('Late render discarded before paired publication', { elapsed, delay, age: row.external.ageMs });
        } else this.bridge.send(
          packet,
          status.blackout,
          (e) => void this.stop('Bridge failure. ' + message(e) + (this.info.pair
            ? ` Workers ${this.workers.size}/2, state ${status.state}, lock ${!!row.external?.locked}, label age ${Math.round(row.external?.ageMs)} ms, dispatch ${Math.round(delay)} ms, render ${Math.round(elapsed)} ms.`
            : '')),
          row.expiresAt,
          this.info.pair ? {
            generation: row.external.generation,
            labelAgeMs: row.external.ageMs + delay,
            position: row.external.position,
            cue: status.cue,
            healthy: this.workers.size === 2 && !error && status.state === 'playing' &&
              !status.syncHold && !status.manualBlackout && recentLabel(row.external, performance.now() - row.t),
          } : undefined,
        );
      }
      if (row.t >= this.cutoff) {
        this.fps = +((1000 * (this.frames - this.lastCount)) / (row.t - this.cutoff + 1000)).toFixed(1);
        this.lastCount = this.frames;
        this.cutoff = row.t + 1000;
        this.note('Clock', {
          clock: row.t,
          frames: this.frames,
          missed: this.missed,
          external: row.external,
          frameSha256: createHash('sha256').update(packet).digest('hex'),
          sent: this.bridge?.sent || 0,
          skipped: this.bridge?.skipped || 0,
        });
      }
      if (job) {
        if (error) job.reject(Error(error));
        else job.resolve(this.status());
      }
    }
    // A transition to Ready or Ended can coincide with an urgent command.
    // Neither the transport clock nor the monitor poll should be needed to complete it.
    if (!this.active && this.waiting && !this.closing) this.dispatch();
  }

  superseded(external) {
    const latest = this.clock?.sample(performance.now());
    return recentLabel(latest) && latest.generation === external.generation &&
      Number.isFinite(latest.position) && Number.isFinite(external.position) &&
      latest.position > external.position && latest.position < this.current.duration;
  }

  takeIssue({ revision, cue, generation, sampledAt }, paired = false) {
    const clock = this.clock?.sample(performance.now());
    if (
      (paired ? !this.info.pair || this.info.pair !== this.bridge?.pair?.owner : !this.standby) ||
      this.taken ||
      this.closing ||
      this.workers.size !== 2 ||
      this.current.state !== 'playing' ||
      this.current.blackout ||
      this.current.syncHold ||
      !recentLabel(clock) ||
      !Number.isFinite(sampledAt) || sampledAt < 0 || sampledAt > performance.now() ||
      performance.now() - sampledAt > 750 ||
      clock.generation !== generation ||
      !Number.isFinite(clock.position) ||
      clock.position < 0 ||
      clock.position >= this.current.duration ||
      Math.abs(this.current.time - clock.position) > 0.125 ||
      performance.now() - this.frameTime > 125 ||
      !Number.isFinite(this.frameTime) ||
      revision !== this.revision ||
      cue !== this.current.cue
    )
      return 'Standby needs two renderers chasing the confirmed cue with a current timecode lock.';
  }

  async pairedCommand(input) {
    const link = this.bridge;
    const replace = input.action === 'replace';
    const recover = input.action === 'recover';
    const returning = input.action === 'failback';
    const role = recover || returning ? 'backup' : 'primary';
    const allowed = replace ? link?.pair?.replacement === 'lost' :
      recover ? link?.pair?.recovery === 'available' :
      returning ? link?.pair?.canReturn : link?.pair?.eligible;
    if (this.pairPending || !link?.active || link.role !== role || !allowed ||
        performance.now() - link.lastAck >= 125 || this.takeIssue(input, true))
      throw Error(recover || returning ? 'Check active backup output, synchronized returning primary and timecode.' :
        replace ? 'Check primary output, timecode, lost standby and spare availability.' :
        'Check the active primary, current cue, timecode and synchronized standby.');
    // The normal single-use owner frame carries the request. No independent
    // output connection and no retry on a missing acknowledgement.
    return new Promise((resolve, reject) => {
      const finish = async (accepted) => {
        if (this.pairPending !== finish) return;
        clearTimeout(timer);
        this.pairPending = link.pairRequest = undefined;
        if (!accepted) return reject(Error(recover ? 'Primary admission unconfirmed. Check the backup desk.' :
          replace ? 'Backup admission unconfirmed. Check the primary desk.' :
          'Transfer unconfirmed. Check the active desk and authority.'));
        if (recover || returning) {
          this.note(recover ? 'Primary admission opened for 60 s. Keep the backup running.' :
            'Operator returned playback to the recovered primary. Backup chasing silently.');
          return resolve(this.status());
        }
        if (replace) {
          this.note('Replacement standby admission opened for 60 s. Keep the primary running.');
          return resolve(this.status());
        }
        this.note('Operator handed playback to backup. Verify output there.');
        await this.stop();
        resolve(this.status());
      };
      const timer = setTimeout(() => finish(false), 1200);
      this.pairPending = finish;
      link.pairRequest = { action:input.action, cue:input.cue, generation:input.generation,
        epoch:link.pair.epoch, queued:performance.now(), finish };
    });
  }

  async takeOutput(input) {
    const problem = this.takeIssue(input);
    if (problem) throw Error(problem);
    try {
      this.opening = this.bridge.open();
      await this.opening;
      const changed = this.takeIssue(input);
      if (changed) throw Error(changed);
      await new Promise((resolve, reject) => {
        const deadline = setTimeout(
          () => void this.stop('Timed out waiting for a fresh standby frame.'),
          250,
        );
        this.takeRequest = { ...input, resolve, reject, after: performance.now(), deadline };
      });
      return this.status();
    } catch (error) {
      if (!this.closing) await this.stop('Takeover canceled. ' + message(error));
      throw error;
    } finally {
      this.opening = undefined;
    }
  }

  async command(input) {
    if (!input || typeof input.action !== 'string') throw Error('Choose a player command.');
    const { action, value, revision, cue, generation } = input;
    if (
      ![
        'go',
        'back',
        'load',
        'hold',
        'seek',
        'pause',
        'resume',
        'stop',
        'blackout',
        'restore',
        'take',
        'handover',
        'replace',
        'recover',
        'failback',
      ].includes(action)
    )
      throw Error('Unknown player command.');
    if (
      action === 'load'
        ? !Number.isInteger(value) || value < 1 || value > this.info.cues.length
        : action === 'seek'
          ? !Number.isFinite(value) || value < 0 || value > this.current.duration
          : value !== undefined
    )
      throw Error('Invalid player command value.');
    const urgent = action === 'blackout' || action === 'stop';
    if (['handover','replace','recover','failback'].includes(action)) return this.pairedCommand(input);
    if (this.info.pair && !urgent && (action !== 'go' || this.bridge.token))
      throw Error('Paired chase allows GO once. Blackout and Stop end the run.');
    if (action === 'stop' || (this.info.pair && action === 'blackout')) {
      await this.stop();
      return this.status();
    }
    if (this.closing) throw Error('Player stopped.');
    if (!urgent && (revision !== this.revision || cue !== this.current.cue))
      throw Error('Cue changed. Check the current cue and try again.');
    const issue = this.joinIssue(action, generation, this.clock?.sample(performance.now()));
    if (issue) throw Error(issue);
    if (urgent && this.bridge) this.bridge.pending = undefined;
    if (this.waiting || this.executing || this.opening || this.releasing) {
      if (!urgent) throw Error('Another player command is pending.');
      if (this.opening) {
        await this.stop('Blackout during connection.');
        return this.status();
      }
      if (this.waiting) this.waiting.reject(Error('Canceled by blackout.'));
    }
    if (action === 'take') return this.takeOutput(input);
    if (!this.standby && this.bridge && action === 'go' && !this.bridge.token) {
      if (
        this.current.manualBlackout ||
        (!this.clock && this.current.mode === 'timeline' && this.current.time >= this.current.duration)
      )
        throw Error('Restore the player and seek before the end before GO.');
      this.opening = this.bridge.open();
      try {
        await this.opening;
        if (this.closing) throw Error('Canceled during connection.');
        this.note('Connected to ' + this.bridge.outputs);
      } catch (e) {
        this.opening = undefined;
        if (!this.closing) await this.stop('Connection failed. ' + message(e));
        throw e;
      } finally {
        this.opening = undefined;
      }
    }
    return new Promise((resolve, reject) => {
      this.waiting = { command: { action, value }, revision, cue, generation, urgent, resolve, reject };
      if (!this.active && !this.executing) {
        this.active = true;
        const now = performance.now();
        this.deadline = now + period;
        this.cutoff = now + 1000;
        this.lastCount = this.frames + 1;
        this.fps = 0;
        this.dispatch();
        this.schedule();
      }
    });
  }

  async release() {
    if (!this.bridge) return;
    if (this.releasing) return this.releasing;
    this.releasing = this.bridge.close().then(
      () => {
        this.note('Bridge released');
      },
      (e) => {
        // A failed release must stay prominent, even if it is a secondary
        // failure after the authority has already stopped accepting frames.
        this.initialFault = this.fault;
        this.fault = 'Blackout unconfirmed. ' + message(e);
        if (this.initialFault) this.fault += ' Initial fault: ' + this.initialFault;
        this.note(this.fault);
      },
    );
    await this.releasing;
    this.releasing = undefined;
    if (this.fault && !this.closing) void this.stop(this.fault);
  }

  stop(fault = null) {
    if (this.closing) return this.done;
    this.closing = true;
    this.pairPending?.(false);
    this.clock?.close();
    this.active = false;
    clearTimeout(this.timer);
    this.fault = fault;
    this.revision++;
    clearTimeout(this.takeRequest?.deadline);
    for (const action of [this.initial, this.waiting, this.executing, this.takeRequest])
      action?.reject(Error(fault || 'Player stopped.'));
    this.initial = this.waiting = this.executing = this.takeRequest = undefined;
    for (const r of this.results.values()) clearTimeout(r.guard);
    this.results.clear();
    for (const w of this.workers) this.drop(w, 'Stopped');
    this.done = (async () => {
      if (this.opening) await this.opening.catch(() => {});
      if (this.bridge?.token || this.releasing) await this.release();
      this.note(this.fault || 'Stopped', {
        frames: this.frames,
        missed: this.missed,
        sent: this.bridge?.sent || 0,
      });
      this.closed = true;
      this.out?.end();
    })();
    return this.done;
  }
}
