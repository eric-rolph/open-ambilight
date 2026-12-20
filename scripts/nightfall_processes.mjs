/** node scripts/nightfall_processes.mjs <nightfall_return output directory>
 * One host, no sockets, gateway, live timecode or output. The parent advances
 * virtual time only after each renderer has finished its work. No timing claim.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { PairArbiter, PrimarySeat } from './playerPair.mjs';
import { PlayerBridge } from './playerBridge.mjs';
import { ArtClock } from './playerRuntime.mjs';

const file = fileURLToPath(import.meta.url);
const jiti = createJiti(import.meta.url);
const { validateShow, cueAt } = jiti('../src/studio/model.ts');
const { playbackCore, outputFrame, checkPlaybackOutput } = jiti('../src/studio/playbackClock.ts');
const { packPlayer, unpackPlayer } = jiti('../src/studio/playerPackage.ts');
const { PlayerRenderer } = jiti('../src/studio/playerRenderer.ts');
const { buildPatch, encodeDmx } = jiti('../src/studio/patch.ts');
const { playerClock, timePackets } = jiti('../src/studio/clockWire.ts');
const { prepareReceiver, paintConsole } = jiti('../src/studio/consoleInput.ts');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const interval = 25;
export const batchSize = 16;
export const watchdogs = [125, 250];

// Actual in-memory ArtTimeCode datagrams, 25 fps. Acquire three consecutive
// labels before GO. The motor clock samples at 40 Hz, including repeated
// positions. Every process decodes its own copy, with no UDP socket.
export function artChase(duration) {
  const origin = 25 * 3600;
  const config = playerClock('25', origin, '127.0.0.1', '192.0.2.10', 7);
  const clock = new ArtClock(config, duration);
  let frame = -2;
  return tick => {
    const ms = tick * interval;
    while (frame * 40 <= ms) {
      const { art } = timePackets('25', origin + frame, 1, config.stream);
      clock.receive(art, config.source, 80 + frame * 40);
      frame++;
    }
    const sample = clock.sample(ms + 80);
    assert(sample.locked && !sample.rejected);
    assert.equal(sample.position, Math.floor(ms / 40) / 25);
    assert.equal(sample.ageMs, ms % 40);
    return sample;
  };
}

export function load(folder) {
  const bytes = readFileSync(join(folder, 'approved.show.json'));
  const show = validateShow(JSON.parse(bytes));
  assert.equal(show.fixtures[0].personality?.catalog, 'rivale-42');
  assert.equal(show.fixtures[0].enabled, false);
  return { show, sha256:hash(bytes) };
}

export function checkApprovalHash(evidence, sha256) {
  assert.equal(evidence.approvedSha256, sha256,
    'The approved file and rehearsal do not match. Generate a fresh Nightfall return.');
}

// Each process opens the show itself and starts its own motors, recording
// analysis and cue tracking at zero. IPC requests carry counts only, never
// the other renderer's output, a seek time or a precomputed motor state.
async function renderer(folder, role, art) {
  const { show, sha256 } = load(folder);
  const settings = { mode:'timeline', sensitivity:1, show };
  const clock = playbackCore({ ...settings, rate:40, audio:'clock', measured:true });
  assert.throws(() => checkPlaybackOutput(clock, 40, clock.patch.layoutKey), /muted moving/);
  const info = { pid:process.pid, role, sha256, fixtures:show.fixtures.length,
    channels:clock.patch.channels, universes:clock.patch.universes.length };
  let portable, wire;
  const chase = art && artChase(show.duration);
  if (role !== 'primary') {
    assert(['backup','wrongMaster'].includes(role));
    // Reproduce the approved rehearsal's recording identity lookup. Blank
    // bins satisfy the package shape and are not a recording of the song.
    const bins = new Uint8Array(256 * Math.ceil(show.duration * 40));
    const plan = { ...settings, audio:'recording' };
    if (role === 'wrongMaster') plan.show = { ...show, master:0 };
    const player = await unpackPlayer((await packPlayer(plan, bins)).bytes);
    portable = new PlayerRenderer(player.plan, player.bins);
  }
  let tick = 0;
  process.on('message', count => {
    try {
      // A zero-count handshake measures process and show startup before
      // the first GO. It produces no frame, external label or vote.
      assert(Number.isInteger(count) && (count > 0 || (!tick && count === 0)) && count <= batchSize);
      const rows = [];
      for (let i = 0; i < count; i++, tick++) {
        const ms = tick * interval;
        const external = chase ? chase(tick) : undefined;
        let status;
        if (portable) {
          const sample = portable.sample(ms, tick ? undefined : {action:'go'}, external);
          assert.equal(sample.error, undefined);
          status = sample.status;
          wire = sample.packet;
        } else {
          if (!tick) clock.command('go', 0, undefined, external);
          if (!external) wire = outputFrame(clock, ms, wire);
          else {
            const frame = clock.tick(ms, external);
            wire = encodeDmx(clock.patch, frame.rgb, clock.status().blackout, frame.aim, wire);
          }
          status = clock.status();
        }
        assert.equal(status.state, 'playing');
        assert.equal(status.blackout, false);
        rows.push({ tick, position:status.time, cue:status.cue, labelAgeMs:external?.ageMs ?? 0,
          generation:external?.generation ?? 1, packet:Buffer.from(wire) });
      }
      process.send({ info, rows });
    } catch (err) {
      process.send({ error:err.message });
    }
  });
}

// Bounded, one request in flight per child. A process error or unplanned
// exit cannot leave the opposite seat running in the background.
export function desk(folder, role, active, art = false) {
  const child = fork(file, ['--render', folder, role, art ? 'art' : 'timeline'], { execArgv:[], serialization:'advanced' });
  let pending, failure;
  const closed = new Promise(resolveExit => child.once('close', (code, signal) => {
    fail(Error(role + ' exited: ' + (signal ?? code)));
    active.delete(seat);
    resolveExit({ code, signal });
  }));
  function fail(error) {
    failure = error;
    pending?.reject(error);
    pending = undefined;
  }
  child.on('error', fail);
  child.on('message', data => {
    if (!pending) return fail(Error('Unsolicited frame batch'));
    if (data.error) return fail(Error(role + ': ' + data.error));
    pending.resolve(data);
    pending = undefined;
  });
  const seat = {
    pid:child.pid,
    async next(count, ref) {
      if (failure) throw failure;
      assert(!pending);
      // Harness deadlock guard only. Never treat this as an artistic,
      // gateway or takeover deadline.
      const timeout = setTimeout(() => fail(Error(role + ' renderer stalled')), 60_000);
      const { info, rows } = await new Promise((resolve, reject) => {
        pending = { resolve, reject };
        child.send(count, error => { if (error) fail(error); });
      }).finally(() => clearTimeout(timeout));
      assert.deepEqual(info, { ...ref, role, pid:child.pid });
      assert.equal(rows.length, count);
      return rows;
    },
    stop() {
      child.kill();
      return closed;
    },
  };
  active.add(seat);
  return seat;
}

export function matchFrame(show, tick, primary, backup, art = false) {
  const ms = tick * interval;
  const position = art ? Math.floor(ms / 40) / 25 : tick / 40;
  for (const row of [primary, backup]) {
    assert.equal(row.tick, tick, 'Duplicate, stale or missing frame at tick ' + tick);
    assert(Math.abs(row.position - position) < 1e-8, 'Stale position at tick ' + tick);
    assert.equal(row.labelAgeMs ?? 0, art ? ms % 40 : 0, 'Wrong label age');
    assert.equal(row.cue, cueAt(show.cues, position) + 1, 'Wrong cue at tick ' + tick);
    assert.equal(row.packet.length, 8 + 101 * (514 + 64), 'Truncated OAD2 frame');
    assert.equal(row.packet.readUInt32BE(0), 0x4f414432);
    assert.equal(row.packet.readUInt16BE(4), 101);
    assert.equal(row.packet.readUInt16BE(8), 1, 'Expected U1 at the muted head offset');
    assert(row.packet.subarray(10, 52).every(v => !v), 'Muted replacement emitted data');
  }
  assert(primary.packet.equals(backup.packet), 'Packet mismatch at tick ' + tick);
}

export function checkReference(evidence, actual) {
  assert.deepEqual(actual, evidence.playback, 'Approved rehearsal digest or coverage mismatch');
}

async function clean(folder, show, ref, evidence, active) {
  const first = desk(folder, 'primary', active), second = desk(folder, 'backup', active);
  assert.notEqual(first.pid, second.pid);
  const digest = createHash('sha256'), cues = new Set();
  const prefixes = {};
  const frames = evidence.playback.frames;
  const complete = frames === Math.ceil(show.duration * 40);
  assert(complete || frames === 641, 'Expected a full rehearsal or the 16 second probe');
  const gate = new PairArbiter(show);
  for (let cursor = 0; cursor < frames; cursor += batchSize) {
    const n = Math.min(batchSize, frames - cursor);
    const [a, b] = await Promise.all([first.next(n, ref), second.next(n, ref)]);
    for (let i = 0; i < n; i++) {
      const tick = cursor + i;
      matchFrame(show, tick, a[i], b[i]);
      assert(gate.accept('primary', label(a[i]), tick * interval));
      assert(!gate.accept('backup', label(b[i]), tick * interval));
      cues.add(a[i].cue);
      digest.update(a[i].packet);
      for (const ms of watchdogs)
        if (tick === lossTick(show) + ms / interval) prefixes[ms] = digest.copy().digest('hex');
    }
  }
  const result = { frames, cues:cues.size, throughSeconds:(frames - 1) / 40, sha256:digest.digest('hex') };
  if (complete) assert.equal(cues.size, show.cues.length);
  checkReference(evidence, result);
  await Promise.all([first.stop(), second.stop()]);
  return { ...result, complete, primaryPid:first.pid, backupPid:second.pid, prefixes };
}

export const label = ({position, cue, generation = 1, labelAgeMs = 0}) => ({position, cue, generation, labelAgeMs});
const lossTick = show => Math.ceil(show.cues[1].time * 40) - 5;

export function rejectedLabels(show, row, watchdogMs = 250) {
  const now = row.tick * interval, sample = label(row);
  const wrong = new PairArbiter(show, watchdogMs);
  assert.throws(() => wrong.accept('backup', { ...sample, cue:row.cue + 1 }, now), /Timeline cue mismatch/);
  assert(wrong.stopped);
  const stale = new PairArbiter(show, watchdogMs);
  assert.throws(() => stale.accept('backup', { ...sample, labelAgeMs:200 }, now), /Clock discontinuity/);
  assert(stale.stopped);
  const isolated = new PairArbiter(show, watchdogMs);
  assert(isolated.accept('primary', sample, now));
  isolated.check(now + watchdogMs - 1);
  assert(!isolated.stopped);
  assert.throws(() => isolated.check(now + isolated.takeoverMs), /without a synchronized backup/);
  assert.throws(() => isolated.accept('primary', sample, now + isolated.takeoverMs), /Pair stopped/);
  const relocked = new PairArbiter(show, watchdogMs);
  assert(relocked.accept('primary', sample, now));
  assert.throws(() => relocked.accept('primary', { ...sample, generation:sample.generation + 1 },
    now + interval), /Clock discontinuity/);
  assert.throws(() => relocked.accept('primary', sample, now + 2 * interval), /Pair stopped/);
}

// The production authority re-renders the winning clock, never the peer's
// packet. Compare its actual gapped history to an independent external-clock
// replay and to the uninterrupted desks. A gap cannot promise identical aim.
export function authority(show, art) {
  const patch = buildPatch(show.fixtures);
  assert.throws(() => new PlayerBridge('http://127.0.0.1:8091', patch), /muted fixture/);
  const plan = { show, mode:'timeline', audio:'recording', sensitivity:1 };
  const bins = new Uint8Array(256 * Math.ceil(show.duration * 40));
  const renderer = PlayerRenderer.preparedChase(plan, bins);
  const repeat = new PlayerRenderer(plan, bins);
  const ref = prepareReceiver(patch), actual = prepareReceiver(patch);
  const roles = new Map();
  for (const { custom, spans } of patch.rows) {
    if (!custom) continue;
    assert.equal(spans.length, 1);
    custom.mode.channels.forEach((channel, i) => roles.set(spans[0].offset + i, channel.role));
  }
  const decode = (frame, packet) => {
    const records = new Map();
    for (let at = 8; at < 8 + 514 * 101; at += 514) {
      records.set(packet.readUInt16BE(at), { slots:packet.subarray(at + 2, at + 514), expires:1 });
    }
    return paintConsole(frame, { records }, 0, patch, show);
  };
  const result = { frames:0, differingFrames:0, lastDifference:null, changedBytesByRole:{},
    maxDecodedDegrees:{ pan:0, tilt:0, zoom:0 }, bridgeRefusedMutedPatch:true };
  const digest = createHash('sha256');
  function capture(row, at) {
    const { tick, position, cue, packet } = row;
    function chase(player) {
      const next = player.sample(at, tick ? undefined : { action:'go' },
        { locked:true, generation:0, position });
      assert.equal(next.error, undefined);
      assert.equal(next.status.state, 'playing');
      assert.equal(next.status.blackout, false);
      assert.equal(next.status.cue, cue);
      return Buffer.from(next.packet);
    }
    const bytes = chase(renderer);
    // A paced rehearsal can run verification after its measurement window.
    // Repeat in order at the original arrival times with the original bytes.
    return function verify(contiguous) {
      matchFrame(show, tick, { ...row, packet:bytes }, { ...row, packet:chase(repeat) }, art);
      result.frames++;
      digest.update(bytes);
      if (bytes.equals(packet)) return;
      assert(!contiguous, 'Continuous authority diverged at ' + tick);
      result.differingFrames++;
      result.lastDifference = tick;
      for (let i = 0; i < bytes.length; i++) if (bytes[i] !== packet[i]) {
        const role = roles.get(i);
        assert(/^(pan|tilt|zoom)(Fine)?$/.test(role), 'Unexpected non-motion byte change at ' + i);
        result.changedBytesByRole[role] = (result.changedBytesByRole[role] ?? 0) + 1;
      }
      decode(ref, packet);
      decode(actual, bytes);
      for (const [id, aim] of ref.aim) for (const axis of ['pan','tilt','zoom']) {
        const a = aim[axis], b = actual.aim.get(id)[axis];
        if (a === undefined && b === undefined) continue;
        assert(Number.isFinite(a) && Number.isFinite(b));
        result.maxDecodedDegrees[axis] = Math.max(result.maxDecodedDegrees[axis], Math.abs(a - b));
      }
    };
  }
  return {
    capture,
    observe(row, contiguous) {
      capture(row, row.tick * interval)(contiguous);
    },
    summary: () => ({ ...result, sha256:digest.digest('hex') }),
  };
}

async function losses(folder, show, ref, active, watchdogMs, faultPrefixSha256, art) {
  const gate = new PairArbiter(show, watchdogMs), seat = new PrimarySeat();
  const output = authority(show, art);
  const primary = desk(folder, 'primary', active, art), backup = desk(folder, 'backup', active, art);
  const wrong = desk(folder, 'wrongMaster', active, art);
  const compare = (tick, a, b) => matchFrame(show, tick, a, b, art);
  // Kill the primary five ticks before cue 2. Its watchdog will cross
  // the transition, a useful test of the backup's independent motor history.
  const last = lossTick(show);
  const takeover = last + gate.takeoverMs / interval;
  const history = [];
  let handback, previous = -1;
  const missing = [], owners = {primary:0, backup:0};
  function publish(row, role) {
    const { tick } = row;
    assert.equal(gate.owner, role);
    assert(tick > previous, 'Duplicate or stale simulated publication');
    for (let i = previous + 1; i < tick; i++) missing.push(i);
    previous = tick;
    owners[role]++;
    output.observe(row, tick <= last);
  }
  for (let tick = 0; tick <= last; tick++) {
    const [[a], [b]] = await Promise.all([primary.next(1, ref), backup.next(1, ref)]);
    compare(tick, a, b);
    history.push(b);
    if (tick === 0) {
      const [mismatch] = await wrong.next(1, ref);
      assert.throws(() => compare(tick, a, mismatch), /Packet mismatch/);
      await wrong.stop();
      rejectedLabels(show, b, watchdogMs);
    }
    const now = tick * interval;
    assert(gate.accept('primary', label(a), now));
    assert(!gate.accept('backup', label(b), now));
    publish(a, 'primary');
  }
  assert(gate.eligible(last * interval));
  const termination = await primary.stop();
  assert.equal(termination.signal, 'SIGTERM');
  for (let tick = last + 1; tick <= takeover; tick++) {
    const [b] = await backup.next(1, ref);
    history.push(b);
    const granted = gate.accept('backup', label(b), tick * interval);
    assert.equal(granted, tick === takeover);
    if (granted) publish(b, 'backup');
  }
  assert.equal(gate.owner, 'backup');
  const prefix = createHash('sha256');
  for (const sample of history) prefix.update(sample.packet);
  const prefixSha256 = prefix.digest('hex');
  // The continuous 40 Hz reference cannot stand in for the 25 fps clock.
  // In both cases a clean replacement independently replays every packet.
  if (!art) assert.equal(prefixSha256, faultPrefixSha256, 'Backup diverged through primary loss');
  assert.equal(history[last].cue, 1);
  assert.equal(history[takeover].cue, 2);
  assert(!gate.accept('primary', label(history[last]), takeover * interval));
  // Model one acknowledged backup frame before the synthetic recovery
  // request. No physical bridge is opened and no acknowledgement measured.
  assert(!seat.join(seat.recovery, gate, takeover * interval));
  const [next] = await backup.next(1, ref);
  const grant = (takeover + 1) * interval;
  assert(gate.accept('backup', label(next), grant));
  publish(next, 'backup');
  history.push(next);
  assert(seat.authorize(gate, grant));
  assert(seat.join(seat.recovery, gate, grant));
  const fresh = desk(folder, 'primary', active, art);
  for (let cursor = 0; cursor < history.length; cursor += batchSize) {
    const rows = await fresh.next(Math.min(history.length - cursor, batchSize), ref);
    rows.forEach((a, i) => compare(cursor + i, a, history[cursor + i]));
  }
  // The replacement rebuilds all motor history before requesting a vote.
  // No virtual labels advance during the replay, so this cannot measure
  // recovery time, synchronization or real-world restart eligibility.
  // Repeated timecode positions cannot advance requalification. A handback
  // drains the current frame and waits for a later timecode position.
  let returned;
  for (let tick = history.length; tick <= takeover + 128; tick++) {
    const [[a], [b]] = await Promise.all([fresh.next(1, ref), backup.next(1, ref)]);
    compare(tick, a, b);
    const now = tick * interval;
    const candidate = { ...label(a), generation:2 };
    if (handback !== undefined) {
      assert(!gate.accept('backup', label(b), now));
      if (!gate.accept('primary', candidate, now)) {
        assert(!returned && candidate.position === gate.transferFrom.position);
        continue;
      }
      publish(a, 'primary');
      returned ??= tick;
      continue;
    }
    // The backup can only request handback once a previous response
    // reported that the replacement was qualified. Model the candidate
    // arriving just before the owner's next request at the same instant.
    const request = gate.canReturn(now);
    assert(!gate.accept('primary', candidate, now));
    assert(gate.accept('backup', label(b), now));
    if (!request) {
      if (!gate.canReturn(now)) assert(!gate.handover(now, now, true), 'Early handback accepted');
      publish(b, 'backup');
      continue;
    }
    // As in servePair, the committing frame drains the old owner and
    // publishes nothing. Wait for a strictly advancing primary label.
    assert(gate.handover(now, now, true));
    assert(!gate.accept('primary', candidate, now), 'Repeated handback label accepted');
    handback = tick;
  }
  assert(returned > handback && returned - handback <= (art ? 2 : 1), 'Missing planned primary return');
  assert.equal(gate.epoch, 3);
  assert.deepEqual(missing, [...Array.from({length:takeover-last-1}, (_, i) => last + i + 1),
    ...Array.from({length:returned-handback}, (_, i) => handback + i)]);
  const observed = output.summary();
  assert.equal(observed.frames, previous + 1 - missing.length);
  assert.equal(owners.primary + owners.backup, observed.frames);
  // At the end of this specific cue passage the independently resumed
  // authority must have converged, even when intermediate aims differed.
  assert(observed.lastDifference === null || observed.lastDifference < previous,
    'Authority still diverges at the end of the comparison');
  await Promise.all([fresh.stop(), backup.stop()]);
  return { clock:art ? 'ArtTimeCode 25 fps' : 'timeline 40 Hz', watchdogMs, prefixSha256,
    primaryPid:primary.pid, backupPid:backup.pid, recoveryPid:fresh.pid, termination,
    wrongMasterDetectedByComparator:true, wrongCueRejected:true, staleRejected:true, lostWithoutBackupStopped:true,
    oldOwnerFenced:true, duplicateHandbackRejected:true, relockStopped:true,
    recovery:'synthetic grant, requalification and handback',
    lastPrimaryTick:last, firstBackupTick:takeover, replayedTicks:history.length, returnedPrimaryTick:returned,
    lastPrimaryCue:history[last].cue, firstBackupCue:history[takeover].cue,
    syntheticGapMs:(takeover-last)*interval, handbackGapMs:(returned-handback+1)*interval, missingTicks:missing,
    publications:owners, throughTick:previous, authority:observed };
}

export async function rehearse(folder) {
  const { show, sha256 } = load(folder);
  const evidence = JSON.parse(readFileSync(join(folder, 'rehearsal.json')));
  // Earlier pair reports can still be checked against the full packet digest.
  if ('approvedSha256' in evidence) checkApprovalHash(evidence, sha256);
  const { fixtures, universes, channels } = evidence;
  assert.deepEqual([fixtures, universes, channels], [399, 101, 40393]);
  const ref = { fixtures, universes, channels, sha256 };
  const active = new Set();
  try {
    const playback = await clean(folder, show, ref, evidence, active);
    const faults = [];
    for (const art of [false, true]) for (const ms of watchdogs)
      faults.push(await losses(folder, show, ref, active, ms, playback.prefixes[ms], art));
    return { scope:'Separate Node processes on one host. Synthetic 25 ms ticks. No network, physical output or measured timing.',
      node:process.version, approvedSha256:sha256, fixtures, universes, channels, playback, faults };
  } finally {
    await Promise.all([...active].map(child => child.stop()));
  }
}

if (process.argv[1] && file === resolve(process.argv[1])) {
  if (process.send && process.argv[2] === '--render') await renderer(process.argv[3], process.argv[4], process.argv[5] === 'art');
  else {
    if (process.argv.length !== 3) throw Error('Expected one Nightfall drawing rehearsal directory');
    console.log(JSON.stringify(await rehearse(resolve(process.argv[2])), null, 2));
  }
}
