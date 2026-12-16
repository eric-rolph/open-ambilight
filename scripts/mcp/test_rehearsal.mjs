import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createJiti } from 'jiti';
import { runRehearsal } from './rehearsal.mjs';

const studio = createJiti(import.meta.url);
const { createShow, fixture, makeLayer } = studio('../../src/studio/presets.ts');
function setup(duration = 2) {
  const before = createShow('blank');
  before.fixtures = [0, 1].map(index => fixture('strip', 'center', .5, .5, .5, {
    ledCount: 2, dmxUniverse: 1 + index, name: 'Private@example.com', id: 'private-id-' + index,
  }));
  before.duration = duration;
  before.master = before.levels.center = 1;
  before.cues = [{ id: 'private-cue', time: 0, name: 'C:/Private.wav', notes: 'private notes', fade: 0, focus: {},
    layers: [makeLayer({ effect: 'solid', target: 'all', movement: 'hold', signal: 'off', level: 1,
      colors: ['#ff0000', '#ff0000', '#ff0000'] })] }];
  const after = structuredClone(before);
  after.master = .25;
  // Host sessions contain functions that cannot cross the worker boundary.
  return { kind: 'compare', before, after, at: 0, scope: 'show', count: 1, cacheKey: { view() {} },
    music: { audio: 'clock', sensitivity: 1 } };
}

test('worker reports monotonic progress, pages immutable evidence and verifies the recorded byte privately', async () => {
  const q = setup();
  const events = [];
  const page = await runRehearsal(q, undefined, x => events.push(x));
  assert.deepEqual(events.at(-1), { done: 80, total: 80 });
  assert.ok(events.every((x, i) => x.total === 80 && x.done > (events[i - 1]?.done ?? 0)));
  assert.equal(page.nextStart, 2);
  assert.equal(page.rows.length, 1);
  assert.doesNotMatch(JSON.stringify(page), /private|bins|trace/i);
  const cached = [];
  const next = await runRehearsal({ ...q, start: 2 }, undefined, x => cached.push(x));
  assert.deepEqual(cached, [{ done: 80, total: 80 }]);
  assert.equal(next.nextStart, null);
  assert.equal(next.rows[0].after, 2);
  const { time, replayFrom, after, universe, channel, to } = next.rows[0].peak;
  const result = await runRehearsal({ kind: 'explain', show: q.after, query: { time, ...after }, replayFrom,
    music: q.music, expected: { universe, channel, value: to } });
  assert.equal(result.verified, true);
  assert.equal(result.observed, to);
  assert.doesNotMatch(JSON.stringify(result), /private/i);
  const updated = await runRehearsal({ ...q, after: q.before });
  assert.equal(updated.outcome, 'unchanged');
  assert.deepEqual(updated.rows, []);
});

test('worker honours cancellation before launch and during a long trace, rejects contention and releases its lock', async () => {
  const q = setup(86400);
  await assert.rejects(runRehearsal(q, AbortSignal.abort()), { name: 'AbortError' });
  const stop = new AbortController();
  const events = [];
  const job = runRehearsal(q, stop.signal, event => { events.push(event); stop.abort(); });
  await assert.rejects(runRehearsal(q), /already running/);
  await assert.rejects(job, { name: 'AbortError' });
  assert.ok(events.length && events[0].done < events[0].total);
  const frame = await runRehearsal({ ...q, scope: 'frame', at: 2 });
  assert.equal(frame.history.frames, 1);
  assert.equal(frame.replayFrom, 2);
  await assert.rejects(runRehearsal({ ...q, scope: 'frame', at: 2 }, AbortSignal.abort()), { name: 'AbortError' });
});

test('incomplete analysis, invalid time and a patch collision never return partial results or raw engine errors', async () => {
  const q = setup();
  await assert.rejects(runRehearsal({ ...q, music: { audio: 'recording', sensitivity: 1 } }), /analysis/i);
  await assert.rejects(runRehearsal({ kind: 'explain', show: q.before, music: q.music, replayFrom: 0,
    query: { time: 1e14, fixture: 1, attr: 'color' } }), /sampled frame/i);
  q.after.fixtures[1].dmxUniverse = 1;
  await assert.rejects(runRehearsal(q), error => {
    assert.match(error.message, /patch/i);
    assert.doesNotMatch(error.message, /private|@|wav/i);
    return true;
  });
});
