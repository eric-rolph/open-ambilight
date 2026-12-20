import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { catchUp, classifyGaps, firstTick, stats, verifyApproval, vote } from './nightfall_recovery.mjs';

const show = { duration:180, cues:[{ time:0 }] };
function sample(tick) {
  const packet = Buffer.alloc(8 + 101 * (514 + 64));
  packet.write('OAD2');
  packet.writeUInt16BE(101, 4);
  packet.writeUInt16BE(1, 8);
  packet.writeUInt16BE(tick, 1024);
  const ms = tick * 25;
  return { tick, position:Math.floor(ms / 40) / 25, labelAgeMs:ms % 40, generation:0, cue:1, packet };
}
const reference = tick => createHash('sha256').update(sample(tick).packet).digest('hex');

test('requires an unchanged protected cue and a separately rescored drop', () => {
  const original = { fixtures:[{ id:'a', enabled:false }],
    cues:Array.from({ length:12 }, (_, time) => ({ time, layers:['blue'] })) };
  original.cues[0].focus = { a:{ pan:12, tilt:6 } };
  original.cues[1].fade = 1.25;
  original.cues[1].program = { fields:{ fade:'operator' }};
  const result = structuredClone(original);
  assert.throws(() => verifyApproval(original, result, 11), /rescored drop/);
  result.cues[6].layers = ['chrome'];
  verifyApproval(original, result, 11);
  result.cues[11].layers = ['orange'];
  assert.throws(() => verifyApproval(original, result, 11), /Protected cue/);
});

test('uses held ArtTimeCode positions, not the nearest 40 Hz tick, for both loss points', () => {
  for (const [time, tick] of [[30.205045, 1210], [60.201365, 2410]]) {
    assert.equal(firstTick(time), tick);
    assert(sample(tick-1).position < time && sample(tick).position > time);
  }
  assert.equal(firstTick(1.04), 42);
  assert.equal(firstTick(1.12), 45);
  assert.equal(firstTick(1.120001), 47);
});

test('a delayed vote includes dispatch and IPC latency and never backdates a missed tick', () => {
  const row = sample(1210);
  assert.equal(vote(row, 30250 + 21).labelAgeMs, 31);
  assert.equal(vote(row, 30275), undefined);
  assert.equal(vote(row, 30500), undefined);
  assert.throws(() => vote(row, 30249), /Future/);
});

test('the replacement checks the advancing history including ticks added inside its last batch', async () => {
  let time = 0, cursor = 0;
  const history = [reference(0)];
  const fresh = {
    async next(count) {
      if (count === 0) { time = 380; return []; }
      if (cursor === 0) history.push(reference(1), reference(2));
      time += count * 8;
      return Array.from({length:count}, () => sample(cursor++));
    }
  };
  const r = await catchUp(fresh, {}, history, show, () => time, () => false);
  assert.equal(r.atReady, 1);
  assert.equal(r.replayed, 3);
  assert.equal(r.ready, 380);
  assert.equal(r.caught, 404);
  assert.equal(r.caught-r.ready, 24);
});

test('replay cannot become a live vote on a mismatched history or after cancellation', async () => {
  const fresh = { async next(count) { return count ? [sample(0)] : []; } };
  await assert.rejects(catchUp(fresh, {}, [reference(1)], show, () => 0, () => false), /Wrong replay/);
  await assert.rejects(catchUp(fresh, {}, [reference(0)], show, () => 0, () => true), /cancelled/);
});

test('a backup batch already in flight must be checked before joining', async () => {
  const history = [reference(0)];
  let pending, cursor = 0;
  const fresh = { async next(count) {
    if (!count) return [];
    if (!cursor) pending = new Promise(resolve => setImmediate(() => {
      history.push(reference(1), reference(2));
      pending = undefined;
      resolve();
    }));
    return Array.from({length:count}, () => sample(cursor++));
  } };
  const result = await catchUp(fresh, {}, history, show, () => 0, () => false, () => pending);
  assert.equal(result.replayed, 3);
});

test('a late standby and a delayed return cannot inflate mandatory gaps', () => {
  // Tick 20 is at 500 ms. The next label is at 520 ms, tick 21.
  assert.deepEqual(classifyGaps([11,12,13,14,15,16,20,21,22], 10, 125, 20), {
    watchdog:[11,12,13,14], handback:[20], other:[15,16,21,22],
  });
  // Tick 24 is at 600 ms. Tick 25 repeats the same 25 fps label.
  assert.deepEqual(classifyGaps([19,20,21,24,25,26,27], 10, 250, 24), {
    watchdog:[19], handback:[24,25], other:[20,21,26,27],
  });
});

test('measures missed publications, completion overruns and actual gaps separately', () => {
  const samples = [
    { tick:15, completed:390, role:'backup' },
    { tick:16, completed:430, role:'backup' },
    { tick:18, completed:456, role:'primary' },
  ];
  const r = stats(10, samples);
  assert.deepEqual(r.missing, [11,12,13,14,17]);
  assert.deepEqual(r.late, [16]);
  assert.deepEqual(r.owners, { primary:1, backup:2 });
  assert.equal(r.maxGapMs, 140);
  assert(!r.everyDeadlineMet);
  assert.throws(() => stats(10, [...samples, samples[2]]), /Duplicate/);
  assert.throws(() => stats(10, [...samples, {tick:19,completed:490,role:'backup'}]), /Wrong owner/);
});
