import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PairArbiter, PairLink, pairReview } from './playerPair.mjs';
import { reviewClock } from './playerTimecode.mjs';
import { reviewRoutes } from './playerHost.mjs';

const data = (ms) => ({ position: 1 + ms / 1000, cue: 1, generation: 2 });

function synchronized() {
  const gate = new PairArbiter();
  for (let ms = 0; ms <= 200; ms += 40) {
    assert.equal(gate.accept('primary', data(ms), ms), true);
    assert.equal(gate.accept('backup', data(ms), ms), false);
    assert.equal(gate.eligible(ms), ms === 200);
  }
  return gate;
}

test('late primary is fenced before accepting the first backup publication, with no failback', () => {
  const gate = synchronized();
  for (let ms = 240; ms <= 440; ms += 40) assert.equal(gate.accept('backup', data(ms), ms), false);
  assert.equal(gate.accept('primary', data(450), 450), false);
  assert.equal(gate.owner, 'backup');
  assert.equal(gate.epoch, 2);
  assert.equal(gate.accept('backup', data(480), 480), true);
  assert.equal(gate.accept('primary', data(500), 500), false);
  assert.throws(() => gate.accept('primary', data(730), 730), /Owner lost/);
  assert.throws(() => gate.accept('backup', data(730), 730), /Pair stopped/);
});

test('no output on delayed watchdog, stale backup, cold start or divergence', () => {
  const delayed = synchronized();
  assert.throws(() => delayed.accept('backup', data(450), 450), /Owner lost/);
  const cold = new PairArbiter();
  cold.accept('primary', data(0), 0);
  cold.accept('backup', data(220), 220);
  assert.throws(() => cold.check(250), /Owner lost/);
  const diverged = synchronized();
  for (let ms = 240; ms <= 440; ms += 40) diverged.accept('backup', data(ms + 95), ms);
  assert.equal(diverged.eligible(440), false);
  assert.throws(() => diverged.check(450), /Owner lost/);
});

test('changed generation, stalled or jumped position and malformed samples terminate the run', () => {
  for (const sample of [data(150), data(380), { ...data(220), cue: 0 },
    { ...data(220), position: Infinity }, { ...data(220), generation: 3 }]) {
    const gate = synchronized();
    assert.throws(() => gate.accept('primary', sample, 220), /Clock discontinuity/);
    assert.throws(() => gate.check(230), /Pair stopped/);
  }
  const stalled = synchronized();
  assert.throws(() => stalled.accept('backup', data(200), 330), /Clock discontinuity/);
});

test('pair review is distinct, binds all but the local interface and requires sACN sync', () => {
  const clock = { version: 1, protocol: 'artnet', bind: '127.0.0.2', source: '127.0.0.2',
    stream: 7, rate: '25', start: '01:00:00:00' };
  const plan = {
    version: 2,
    transport: { sourceIp: '192.0.2.1', artSyncPrefix: 0, sacnSync: 63000, sacnPriority: 95 },
    routes: [{ protocol: 'sacn', ip: '192.0.2.2', first: 1, last: 1, start: 1 }],
  };
  const routing = reviewRoutes('digest', [1], plan);
  const review = (config) => pairReview('digest', 'timeline', 10, config, routing).reviewSha256;
  assert.equal(review(clock), review({ ...clock, bind: '127.0.0.3' }));
  assert.notEqual(review(clock), review({ ...clock, stream: 8 }));
  assert.notEqual(review(clock), reviewClock('digest', 'timeline', 10, clock, routing, true).reviewSha256);
  assert.throws(() => pairReview('digest', 'stack', 10, clock, routing), /timeline/);
  assert.throws(() => pairReview('digest', 'timeline', 10, clock), /sACN/);
});

test('peer does not claim ownership on missed acknowledgements or send degraded playback', async () => {
  const peer = Object.assign(new PairLink(), {
    token: 'test', role: 'primary', pair: { owner: 'primary', active: true },
    lastAck: performance.now() - 251, post() { throw Error('must not send'); },
  });
  assert.equal(peer.active, false);
  let failure;
  peer.send(null, false, (e) => { failure = e; }, performance.now() + 200, { healthy: false });
  assert.match(failure.message, /two renderers/);
  await assert.rejects(PairLink.create('http://192.0.2.1:5195'), /loopback/);
});
