// node --test scripts/test_player_host.mjs
// All sinks are in-memory. Only the final tests start real render workers,
// with a synthetic show in rehearsal and no bridge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { finished } from 'node:stream/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createJiti } from 'jiti';
import { PlayerHost } from './playerHost.mjs';
import { PlayerBridge } from './playerBridge.mjs';

const jiti = createJiti(import.meta.url);
const { createShow } = await jiti.import('../src/studio/presets.ts');
const { packPlayer } = await jiti.import('../src/studio/playerPackage.ts');

const state = (status = 'playing') => ({
  state: status,
  cue: 1,
  next: 2,
  time: 0,
  mode: 'timeline',
  duration: 10,
  blackout: status !== 'playing',
  manualBlackout: false,
});
const request = (h, action, value) => h.command({ action, value, revision: h.revision, cue: h.current.cue });

// Drive the exact host state machine, varying worker response order and deadlines
// without depending on the timing of a particular machine or a network connection.
function rig(t) {
  const h = new PlayerHost();
  h.current = state('ready');
  h.info = { cues: [{ time: 0 }, { time: 5 }] };
  const writes = [];
  h.bridge = {
    token: 'test-only',
    send(packet, dark) {
      writes.push({ byte: packet[0], dark });
    },
    async close() {
      this.token = undefined;
    },
  };
  const workers = [1, 2].map((id) => ({
    id,
    last: 0,
    ready: true,
    worker: { postMessage() {}, terminate() {} },
  }));
  for (const w of workers) h.workers.add(w);
  const respond = (index, overrides = {}) =>
    h.receive(workers[index], {
      seq: h.seq,
      status: state(),
      packet: Uint8Array.of(31),
      elapsed: 2,
      ...overrides,
    });
  t.after(async () => {
    await h.stop();
  });
  return { h, workers, writes, respond };
}

test('waits for matching worker state and bytes, then publishes once', (t) => {
  const { h, writes, respond } = rig(t);
  h.dispatch();
  respond(1);
  assert.equal(h.frames, 0);
  assert.deepEqual(writes, []);
  respond(0, { elapsed: 7 });
  assert.deepEqual(writes, [{ byte: 31, dark: false }]);
  assert.equal(h.frames, 1);
  assert.equal(h.status().p95, 7);
  assert.equal(h.results.size, 0);
});

for (const [label, override] of [
  ['packet', { packet: Uint8Array.of(32) }],
  ['status', { status: { ...state(), cue: 2 } }],
  ['command outcome', { error: 'rejected' }],
])
  test('rejects divergent ' + label + ' before publication', async (t) => {
    const { h, writes, respond } = rig(t);
    h.dispatch();
    respond(0);
    respond(1, override);
    assert.match(h.fault, /disagree/i);
    await h.stop();
    assert.equal(h.status().blackout, true);
    assert.deepEqual(writes, []);
  });

test('rejects an expired candidate even if the timeout callback has not run', async (t) => {
  const { h, writes, respond } = rig(t);
  h.dispatch();
  respond(0);
  h.results.get(h.seq).expiresAt = performance.now() - 1;
  respond(1);
  assert.match(h.fault, /expired|deadline/i);
  assert.deepEqual(writes, []);
});

test('commits a surviving candidate on loss of its peer and stops on loss of both', (t) => {
  const { h, workers, writes, respond } = rig(t);
  h.dispatch();
  respond(1);
  h.drop(workers[0], 'simulated worker exit');
  assert.equal(h.status().renderers, 1);
  assert.deepEqual(writes, [{ byte: 31, dark: false }]);
  h.drop(workers[1], 'simulated worker exit');
  assert.equal(h.status().state, 'stopped');
  assert.match(h.fault, /renderer/i);
});

test('a missed mirror deadline evicts only the unresponsive worker', { timeout: 3000 }, async (t) => {
  const { h, writes, respond } = rig(t);
  const first = request(h, 'go');
  respond(0);
  // Age the pending dispatch, leaving ample time before the actual expiry.
  h.results.get(h.seq).t -= 125;
  await first;
  assert.equal(h.status().renderers, 1);
  assert.equal(h.status().fault, null);
  assert.deepEqual(writes, [{ byte: 31, dark: false }]);
});

test(
  'a queued blackout suppresses a lit candidate and clears the pending bridge frame',
  { timeout: 3000 },
  async (t) => {
    const { h, workers, writes, respond } = rig(t);
    const next = Promise.withResolvers();
    workers[0].worker.postMessage = ({ seq }) => {
      if (seq === 2) next.resolve();
    };
    h.bridge.pending = { dark: false, packet: Uint8Array.of(17) };
    const go = request(h, 'go');
    const blackout = request(h, 'blackout');
    assert.equal(h.bridge.pending, undefined);
    respond(0);
    respond(1);
    await go;
    assert.deepEqual(writes, []);
    await next.promise;
    const dark = { status: { ...state(), blackout: true, manualBlackout: true }, packet: Uint8Array.of(0) };
    respond(0, dark);
    respond(1, dark);
    assert.equal((await blackout).manualBlackout, true);
    assert.deepEqual(writes, [{ byte: 0, dark: true }]);
  },
);

test('rejects stale or malformed commands before acquiring a bridge lease', async (t) => {
  const { h } = rig(t);
  let openings = 0;
  h.bridge.token = undefined;
  h.bridge.open = async () => {
    openings++;
    throw Error('unexpected open');
  };
  await assert.rejects(h.command({ action: 'go', cue: 2, revision: 0 }), /changed/);
  await assert.rejects(h.command({ action: 'go', cue: 1, revision: 1 }), /changed/);
  for (const [action, value] of [
    ['go', 0],
    ['go', null],
    ['load', 0],
    ['load', 3],
    ['seek', NaN],
    ['seek', 11],
    ['unknown', undefined],
  ]) {
    await assert.rejects(request(h, action, value), /invalid|unknown/i);
  }
  assert.equal(openings, 0);
  assert.equal(h.seq, 0);
});

test('urgent stop during a connection releases the late lease without dispatching', async (t) => {
  const { h, writes } = rig(t);
  const connecting = Promise.withResolvers();
  h.bridge.token = undefined;
  let releases = 0;
  h.bridge.open = async () => {
    await connecting.promise;
    h.bridge.token = 'late';
  };
  h.bridge.close = async () => {
    h.bridge.token = undefined;
    releases++;
  };
  const go = assert.rejects(request(h, 'go'), /cancel/i);
  const stop = request(h, 'stop');
  connecting.resolve();
  await Promise.all([go, stop]);
  assert.equal(releases, 1);
  assert.equal(h.seq, 0);
  assert.deepEqual(writes, []);
});

test('the pending bridge frame has its own deadline while awaiting an acknowledgement', async () => {
  // Replace post before any operation. No HTTP request leaves this test.
  const bridge = new PlayerBridge('http://127.0.0.1:8091', { valid: true, rows: [], universes: [1] });
  const ack = Promise.withResolvers();
  let requests = 0;
  bridge.post = () => {
    requests++;
    return ack.promise;
  };
  bridge.token = 'test-only';
  const errors = [];
  const fail = (e) => errors.push(e.message);
  const expires = performance.now() + 1000;
  bridge.send(Uint8Array.of(1), false, fail, expires);
  bridge.send(Uint8Array.of(2), false, fail, expires);
  bridge.pending.expiresAt = performance.now() - 1;
  ack.resolve({ universes: 1 });
  await nextTurn();
  assert.equal(requests, 1);
  assert.equal(bridge.sent, 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /expired/i);
});

for (const mode of ['timeline', 'stack'])
  test(
    'real ' + mode + ' rehearsal survives a worker exit after simultaneous standby and blackout',
    { timeout: 45000 },
    async (t) => {
      const show = createShow('strip120');
      const { bytes, digest } = await packPlayer({ show, mode, audio: 'clock', sensitivity: 1 });
      const folder = await mkdtemp(join(tmpdir(), 'studio-player-test-'));
      const journal = join(folder, 'rehearsal.jsonl');
      let h;
      t.after(async () => {
        if (h) {
          await h.stop();
          await finished(h.out);
        }
        await rm(journal, { force: true });
        await rmdir(folder);
      });
      h = await PlayerHost.create(bytes, { journal });
      assert.equal(h.bridge, undefined);
      assert.equal(h.status().renderers, 2);
      // Both requests enter before the first worker can reply. Staging returns
      // to Ready, which stops the frame timer. The queued blackout must still settle.
      const standby = mode === 'timeline' ? request(h, 'seek', 1) : request(h, 'load', 2);
      const [ready, blackout] = await Promise.all([standby, request(h, 'blackout')]);
      assert.equal(ready.state, 'ready');
      assert.equal(blackout.manualBlackout, true);
      if (mode === 'timeline') assert.equal(blackout.time, 1);
      else assert.equal(blackout.next, 2);
      await request(h, 'restore');
      const playing = await request(h, 'go');
      assert.equal(playing.state, 'playing');
      const [first, second] = [...h.workers];
      await first.worker.terminate();
      const now = h.status();
      assert.equal(now.renderers, 1);
      await once(second.worker, 'message');
      await once(second.worker, 'message');
      const later = h.status();
      assert.equal(later.fault, null);
      assert.ok(later.frames > now.frames && later.time > now.time);
      assert.equal(later.outputActive, false);
      await second.worker.terminate();
      await h.stop();
      assert.equal(h.status().state, 'stopped');
      assert.equal(h.status().blackout, true);
      assert.match(h.fault, /renderer/i);
      await finished(h.out);
      const log = (await readFile(journal, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      assert.equal(log[0].digest, digest);
      assert.equal(log[0].output, null);
      assert.ok(log.some((row) => row.command?.action === 'blackout'));
    },
  );
