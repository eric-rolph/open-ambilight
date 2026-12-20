/** node scripts/nightfall_recovery.mjs <full nightfall_return folder>
 * One machine, three player processes over their lifetime. No lease, socket
 * or device. Pre-roll is accelerated. From primary loss onward the clock is
 * monotonic, including while the new process starts and rebuilds its history.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { PairArbiter, PrimarySeat } from './playerPair.mjs';
import { authority, batchSize, checkApprovalHash, desk, interval, label, load, matchFrame, watchdogs } from './nightfall_processes.mjs';

const cues = [7, 12];
const maxRecoveryMs = 60_000;
const hash = row => createHash('sha256').update(row.packet).digest('hex');

// First motor sample whose last complete ArtTimeCode label starts this cue.
// Compare the label itself. Math.ceil(1.12 * 25) would skip label 28.
export function firstTick(time) {
  const frame = Math.floor(time * 25);
  const first = frame / 25 < time ? frame + 1 : frame;
  return Math.ceil(first * 40 / interval);
}

// Never pass replay batches or a backed-up dispatch to the arbiter as fresh.
// Include time spent in the renderer, IPC and coordinator in the label age.
export function vote(row, now) {
  const delay = now - row.tick * interval;
  assert(delay >= 0, 'Future sample');
  if (delay >= interval) return;
  return { ...label(row), labelAgeMs:row.labelAgeMs + delay };
}

// Only hashes survive from pre-roll. No renderer receives another player's
// packets or motor state. Every catch-up batch compares to a growing history.
export async function catchUp(fresh, ref, history, show, now, cancelled, inFlight = () => undefined) {
  await fresh.next(0, ref);
  const ready = now();
  const atReady = history.length;
  let cursor = 0;
  while (true) {
    if (cancelled()) throw Error('Recovery cancelled or timed out');
    // A final replay callback can race a pending backup batch. Only
    // synchronize in this direction. The backup never waits for replay.
    if (cursor === history.length) {
      const pending = inFlight();
      if (!pending) return { ready, caught:now(), atReady, replayed:cursor };
      await pending;
      continue;
    }
    const rows = await fresh.next(Math.min(batchSize, history.length - cursor), ref);
    for (const row of rows) {
      matchFrame(show, cursor, row, row, true);
      assert.equal(hash(row), history[cursor], 'Wrong replay packet at tick ' + cursor);
      cursor++;
    }
  }
}

export function stats(last, samples) {
  let previous = last, sent = last * interval, maxGapMs = 0;
  const missing = [], late = [], owners = { primary:0, backup:0 };
  let phase = 'backup';
  for (const { tick, role, completed } of samples) {
    assert(tick > previous && completed >= tick * interval && completed >= sent,
      'Duplicate or stale publication');
    assert(role === 'primary' || (role === 'backup' && phase === 'backup'), 'Wrong owner');
    phase = role;
    for (let i = previous + 1; i < tick; i++) missing.push(i);
    if (completed - tick * interval > interval) late.push(tick);
    maxGapMs = Math.max(maxGapMs, completed - sent);
    owners[role]++;
    sent = completed;
    previous = tick;
  }
  assert.equal(samples.length + missing.length, previous - last);
  return { maxGapMs, missing, late, owners, duplicates:0, throughTick:previous,
    everyDeadlineMet:!missing.length && !late.length };
}

// Count every miss. A watchdog only explains the ticks strictly before its
// deadline. Handback drains one frame and waits for an advancing 25 fps
// label. A later vote or a stalled renderer cannot extend either allowance.
export function classifyGaps(missing, last, watchdogMs, handback) {
  const gaps = { watchdog:[], handback:[], other:[] };
  const firstDue = last + watchdogMs / interval;
  const nextLabel = Math.floor(handback * interval / 40) + 1;
  const returnDue = Math.ceil(nextLabel * 40 / interval);
  for (const tick of missing) {
    if (tick < firstDue) gaps.watchdog.push(tick);
    else if (tick >= handback && tick < returnDue) gaps.handback.push(tick);
    else gaps.other.push(tick);
  }
  return gaps;
}

export function verifyApproval(local, show, keptAt) {
  assert.equal(keptAt, show.cues[11].time);
  assert.deepEqual(show.cues[11], local.cues[11], 'Protected cue 12 changed');
  assert.notDeepEqual(show.cues[6].layers, local.cues[6].layers, 'Expected rescored drop');
  assert.equal(show.fixtures[0].enabled, false);
  assert.deepEqual(show.cues[0].focus[show.fixtures[0].id], { pan:12, tilt:6 });
  assert.equal(show.cues[1].fade, 1.25);
  assert.equal(show.cues[1].program.fields.fade, 'operator');
}

async function trial(folder, show, ref, active, cue, watchdogMs) {
  const output = authority(show, true);
  const gate = new PairArbiter(show, watchdogMs), seat = new PrimarySeat();
  const primary = desk(folder, 'primary', active, true), backup = desk(folder, 'backup', active, true);
  const last = firstTick(show.cues[cue-1].time) - 5;
  const history = [];
  // Prime real motor history and qualify the backup before starting the
  // measured clock. Check both independent players and the authority.
  for (let cursor = 0; cursor <= last; cursor += batchSize) {
    const count = Math.min(batchSize, last - cursor + 1);
    const [left, right] = await Promise.all([primary.next(count, ref), backup.next(count, ref)]);
    for (let i = 0; i < count; i++) {
      const tick = cursor+i;
      matchFrame(show, tick, left[i], right[i], true);
      history.push(hash(right[i]));
      assert(gate.accept('primary', label(left[i]), tick * interval));
      assert(!gate.accept('backup', label(right[i]), tick * interval));
      output.observe(left[i], true);
    }
  }
  const loss = last * interval;
  assert(gate.eligible(loss));
  const samples = [], discarded = [], checks = [];
  const origin = performance.now();
  const now = () => loss + (performance.now() - origin);
  const expired = () => now() - loss >= maxRecoveryMs;
  const terminated = primary.stop().then(result => ({ ...result, at:now() }));
  let fresh, recovery, failure, replay, pending, stopped = false;
  let launch, grant, joined, handback, returned, qualified, status = 'awaiting takeover';
  let cursor = last + 1, dispatch, stage;
  try {
    // The pre-roll ends at the last published primary tick. From this
    // point no wait changes the epoch. A late wake-up can lose samples.
    while (!expired()) {
      if (failure) throw failure;
      stage = 'waiting for tick';
      dispatch = undefined;
      let delay = cursor * interval - now();
      while (delay > 0) {
        await sleep(Math.max(1, delay));
        delay = cursor * interval - now();
      }
      const start = now();
      gate.check(start);
      assert(!seat.expire(gate, start), 'Silent recovering primary');
      stage = 'rendering batch';
      dispatch = start;
      const count = Math.min(batchSize, Math.floor(start / interval) - cursor + 1);
      // A callback can finish replay while the next backup batch is in
      // flight. Only require a live match after both cursors coincide.
      const together = recovery !== undefined;
      pending = Promise.all([backup.next(count, ref), together && fresh.next(count, ref)]);
      const [right, left] = await pending;
      pending = undefined;
      for (let i = 0; i < count; i++) {
        const b = right[i];
        matchFrame(show, cursor+i, left ? left[i] : b, b, true);
        history.push(hash(b));
      }
      cursor += count;
      const row = right.at(-1);
      const at = now();
      gate.check(at);
      assert(!seat.expire(gate, at), 'Returning primary expired in flight');
      const sample = vote(row, at);
      const older = count - (sample ? 1 : 0);
      for (let i = 0; i < older; i++) discarded.push(right[i].tick);
      if (!sample) continue;
      stage = 'voting';

      // Only the current generation may vote. Admission follows a fresh
      // backup frame. No delayed replay packet can consume the ticket.
      let owner;
      if (handback !== undefined) {
        assert(!gate.accept('backup', sample, at));
        if (!gate.accept('primary', { ...vote(left.at(-1), at), generation:2 }, at)) {
          assert(gate.awaitingPrimary && row.position === gate.transferFrom.position);
          continue;
        }
        owner = 'primary';
        returned ??= row.tick;
        if (gate.eligible(at)) {
          qualified ??= row.tick;
          status = 'checking requalified standby';
        } else {
          qualified = undefined;
          status = 'requalifying standby';
        }
      } else {
        const requestReturn = gate.canReturn(at);
        if (joined !== undefined) {
          assert(together && seat.current(gate) === seat.recovery);
          assert(!gate.accept('primary', { ...vote(left.at(-1), at), generation:2 }, at));
          seat.recovery.issued = at;
        }
        if (!gate.accept('backup', sample, at)) continue;
        if (requestReturn && gate.handover(at, at, true)) {
          handback = row.tick;
          status = 'awaiting first primary publication';
          continue;
        }
        owner = 'backup';
      }
      assert.equal(gate.owner, owner);
      stage = 'rendering authority';
      const check = output.capture(owner === 'primary' ? left.at(-1) : row, at);
      const completed = now();
      assert(completed - at <= 125, 'Authority render expired');
      checks.push(check);
      samples.push({ tick:row.tick, role:owner, cue:row.cue, at, completed });

      if (!fresh) {
        assert.equal(owner, 'backup');
        assert.equal(row.cue, cue);
        assert(!seat.join(seat.recovery, gate, at));
        status = 'rebuilding primary';
        launch = now();
        fresh = desk(folder, 'primary', active, true);
        replay = catchUp(fresh, ref, history, show, now, () => stopped || expired(), () => pending)
          .then(result => { recovery = result; })
          .catch(e => { failure = e; });
      } else if (together && grant === undefined) {
        // Simulate a confirmed output and an explicit operator admit.
        // The replacement stays entirely outside the lease during rebuild.
        grant = now();
        assert(seat.authorize(gate, grant));
        status = 'awaiting admission';
      } else if (grant !== undefined && joined === undefined) {
        assert(seat.join(seat.recovery, gate, now()));
        joined = row.tick;
        status = 'requalifying';
      }
      if (qualified !== undefined && row.tick >= qualified + 16 && gate.eligible(completed)) break;
    }
    assert(!expired() && qualified !== undefined, 'No requalified standby within the recovery window');
    const exit = await terminated;
    assert.equal(exit.signal, 'SIGTERM');
    assert.equal(gate.epoch, 3);
    const coverage = stats(last, samples);
    const first = samples[0], resumed = samples.find(s => s.role === 'primary');
    const gaps = classifyGaps(coverage.missing, last, watchdogMs, handback);
    const timeline = samples.filter(s => s.role === 'backup');
    status = 'verifying authority history';
    for (const check of checks) check(false);
    const observed = output.summary();
    assert.equal(observed.frames, last+1 + samples.length);
    const startupFrames = timeline.filter(s => s.completed >= launch && s.completed < recovery.ready).length;
    const replayFrames = timeline.filter(s => s.completed >= recovery.ready && s.completed < recovery.caught).length;
    assert(startupFrames && replayFrames, 'No evidence that the authority advanced through recovery');
    assert(recovery.replayed > recovery.atReady && recovery.atReady > first.tick);
    assert(joined >= recovery.replayed && returned > handback && qualified > returned);
    return { cue, watchdogMs, primaryPid:primary.pid, backupPid:backup.pid, recoveryPid:fresh.pid,
      lossTick:last, terminatedAfterMs:exit.at-loss, firstBackupTick:first.tick, firstBackupCue:first.cue,
      firstVoteMs:first.at-loss, firstOutputMs:first.completed-loss, forkAfterMs:launch-loss,
      startupMs:recovery.ready-launch, replayMs:recovery.caught-recovery.ready, checkedHistory:recovery.replayed,
      startupFrames, replayFrames, grantAfterMs:grant-loss, joinedTick:joined, handbackTick:handback,
      returnedTick:returned, returnAfterMs:resumed.completed-loss, qualifiedTick:qualified,
      handbackGapMs:resumed.completed-timeline.at(-1).completed,
      discarded, gaps, coverage, authority:observed };
  } catch (error) {
    const elapsed = now();
    // Preserve the evidence from a failed run without declaring the
    // partial history qualified. Include both the last vote and its age.
    return { cue, watchdogMs, lossTick:last, error:error.message, status, stage,
      nextTick:cursor, dispatchAgeMs:dispatch === undefined ? null : elapsed-dispatch,
      firstVoteMs:samples.length ? samples[0].at-loss : null,
      firstOutputMs:samples.length ? samples[0].completed-loss : null,
      startupMs:recovery ? recovery.ready-launch : null,
      replayMs:recovery ? recovery.caught-recovery.ready : null,
      checkedHistory:recovery?.replayed ?? null,
      elapsedMs:elapsed-loss, owner:gate.owner, stopped:gate.stopped, matches:gate.matches,
      lastBackupVoteMs:gate.backup?.at-loss, backupAgeMs:elapsed-gate.backup?.at,
      grantAfterMs:grant === undefined ? null : grant-loss, discarded, publications:samples.length,
      lastPublication:samples.at(-1) ?? null };
  } finally {
    stopped = true;
    await Promise.all([...active].map(child => child.stop()));
    await replay;
  }
}

export async function advancing(folder, cuesToTest = cues, timeouts = watchdogs) {
  const { show, sha256 } = load(folder);
  const evidence = JSON.parse(readFileSync(join(folder, 'rehearsal.json')));
  // A fault window is only a partial replay. Unlike the full pair run,
  // it cannot verify identity against all 7,309 uninterrupted packets.
  checkApprovalHash(evidence, sha256);
  const { fixtures, universes, channels, keptAt } = evidence;
  assert.deepEqual([fixtures, universes, channels], [399, 101, 40393]);
  verifyApproval(JSON.parse(readFileSync(join(folder, 'local.show.json'))), show, keptAt);
  assert.equal(evidence.playback.frames, Math.ceil(show.duration * 40), 'Use a full Nightfall rehearsal');
  const ref = { fixtures, universes, channels, sha256 };
  const cases = [];
  for (const cue of cuesToTest) for (const ms of timeouts) {
    const active = new Set();
    try {
      cases.push(await trial(folder, show, ref, active, cue, ms));
    } catch (error) {
      cases.push({ cue, watchdogMs:ms, error:error.message });
    } finally {
      await Promise.all([...active].map(child => child.stop()));
    }
  }
  return { scope:'Single-host process recovery. 25 fps in-memory ArtTimeCode, accelerated pre-roll, paced fault window. No bridge or physical output.',
    node:process.version, approvedSha256:sha256, cases };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { positionals, values } = parseArgs({ allowPositionals:true, options:{
    cue:{ type:'string' }, 'watchdog-ms':{ type:'string' }, 'strict-timing':{ type:'boolean' },
  } });
  assert(positionals.length === 1, 'Expected a full Nightfall drawing rehearsal directory');
  const select = (value, allowed) => {
    if (value === undefined) return allowed;
    assert(allowed.includes(Number(value)), 'Expected one of ' + allowed.join(', '));
    return [Number(value)];
  };
  const result = await advancing(resolve(positionals[0]), select(values.cue, cues), select(values['watchdog-ms'], watchdogs));
  console.log(JSON.stringify(result, null, 2));
  if (result.cases.some(r => r.error || (values['strict-timing'] && !r.coverage.everyDeadlineMet))) process.exitCode = 1;
}
