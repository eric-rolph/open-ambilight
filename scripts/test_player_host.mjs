// node --test scripts/test_player_host.mjs
// All sinks are in-memory. Only the final tests start real render workers,
// in rehearsal with no bridge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { finished } from 'node:stream/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createJiti } from 'jiti';
import { PlayerHost, reviewRoutes } from './playerHost.mjs';
import { reviewClock } from './playerTimecode.mjs';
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

test('paired release failure keeps the blackout warning and the original fault', async (t) => {
  const { h, writes } = rig(t);
  h.info.pair = 'primary';
  h.bridge.active = false;
  h.bridge.close = async () => {
    h.bridge.token = undefined;
    throw Error('Paired authority refused stop (409).');
  };
  const cause = 'Bridge failure. Paired authority refused frame (409).';
  await h.stop(cause);
  const status = h.status();
  assert.equal(status.initialFault, cause);
  assert.match(status.fault, /^Blackout unconfirmed\. Paired authority refused stop \(409\)\./);
  assert.ok(status.fault.endsWith(cause));
  assert.equal(status.state, 'stopped');
  assert.equal(status.outputActive, false);
  assert.equal(status.blackout, true);
  assert.deepEqual(writes, []);
  assert.ok(status.log.at(-1).includes(status.fault));
});

test('paired render may skip a superseded label without publishing or refreshing the lease', (t) => {
  const {h,respond,writes}=rig(t);
  h.info.pair='backup';
  h.bridge.skipped=0;
  const label={locked:true,generation:1,position:1,ageMs:38};
  h.clock={sample:()=>({...label}),close(){}};
  h.dispatch();
  h.results.get(h.seq).t-=96;
  label.position=1.12;
  label.ageMs=12;
  respond(0);respond(1);
  assert.equal(h.bridge.skipped,1);
  assert.deepEqual(writes,[]);
  assert.equal(h.fault,null);
  h.dispatch();respond(0);respond(1);
  assert.equal(writes.length,1);
  assert.equal(h.superseded(label),false);
  for (const change of [{generation:2},{locked:false},{ageMs:126},{position:10}]) {
    h.clock.sample=()=>({...label,...change});
    assert.equal(h.superseded({...label,position:1}),false);
  }
});

function standbyRig(t) {
  const desk = rig(t);
  const { h } = desk;
  const clock = { locked: true, generation: 1, position: 0, ageMs: 0 };
  h.standby = true;
  h.bridge.sent = 0;
  h.bridge.token = undefined;
  h.bridge.open = async () => {
    h.bridge.token = 'acquired';
  };
  h.clock = { sample: () => ({ ...clock }), close() {} };
  const cmd = (action) => h.command({ action, revision: h.revision, cue: h.current.cue, generation: 1, sampledAt: h.status().sampledAt });
  const frame = (status = state()) => {
    h.dispatch();
    for (const [index, w] of desk.workers.entries()) if (h.workers.has(w)) desk.respond(index, { status });
  };
  return { ...desk, clock, cmd, frame };
}

test('standby review is distinct and requires synchronized sACN routes', () => {
  const plan = {
    version: 2,
    transport: { sourceIp: '192.0.2.1', artSyncPrefix: 0, sacnSync: 63888, sacnPriority: 95 },
    routes: [{ protocol: 'sacn', ip: '192.0.2.2', first: 1, last: 1, start: 1 }],
  };
  const review = (routes, standby = true) =>
    reviewClock('digest', 'timeline', 10, clockConfig, routes, standby).reviewSha256;
  const r = reviewRoutes('digest', [1], plan);
  assert.notEqual(review(r), review(r, false));
  assert.throws(() => review(), /sACN/);
  plan.transport.sacnSync = 0;
  assert.throws(() => review(reviewRoutes('digest', [1], plan)), /sACN/);
});

test('timecode GO is silent until explicit takeover and a new pair of agreed frames', async (t) => {
  const { h, cmd, respond, frame, writes } = standbyRig(t);
  const go = cmd('go');
  clearTimeout(h.timer);
  respond(0);
  respond(1);
  await go;
  assert.equal(h.bridge.token, undefined);
  h.dispatch();
  const take = cmd('take');
  await nextTurn();
  assert.equal(h.status().outputActive, false);
  respond(0);
  respond(1);
  assert.deepEqual(writes, []);
  frame();
  const result=await take;
  assert.equal(result.outputActive, false);
  assert.equal(result.awaitingFirstFrame,true);
  h.bridge.sent=1;
  assert.equal(h.status().awaitingFirstFrame, false);
  assert.equal(h.status().outputActive, true);
  assert.deepEqual(writes, [{ byte: 31, dark: false }]);
  frame(state('ended'));
  await nextTurn();
  assert.equal(h.status().standby, true);
  assert.equal(h.bridge.token, undefined);
});

for (const fault of ['clock', 'cue', 'renderer', 'blackout', 'stop', 'late clock', 'divergence']) {
  test('standby cancels takeover on ' + fault, async (t) => {
    const { h, clock, cmd, frame, writes, workers, respond } = standbyRig(t);
    frame();
    const rejected = assert.rejects(cmd('take'));
    if (fault === 'clock') clock.locked = false;
    await nextTurn();
    if (fault === 'renderer') h.drop(workers[1], 'simulated loss');
    if (fault === 'late clock') clock.generation++;
    if (fault === 'blackout' || fault === 'stop') await cmd(fault);
    else if (fault === 'divergence') {
      h.dispatch();
      respond(0);
      respond(1, { packet: Uint8Array.of(55) });
    } else if (!h.closing) frame({ ...state(), cue: fault === 'cue' ? 2 : 1 });
    await rejected;
    await h.stop();
    assert.equal(h.bridge.token, undefined);
    assert.deepEqual(writes, []);
  });
}

test('standby checks label age and the age of the confirmed state even within one cue', async t => {
  const { h, cmd, frame, clock, writes, respond } = standbyRig(t);
  frame();
  for(const age of [null,undefined,NaN,-1,126,225]){
    clock.ageMs=age;
    await assert.rejects(cmd('take'),/Standby/);
  }
  clock.ageMs=1;
  const sample=h.status().sampledAt;
  for(const sampledAt of [undefined, null, -1, sample-751, sample+1000]){
    await assert.rejects(h.command({action:'take',cue:1,revision:h.revision,generation:1,sampledAt}), /Standby/);
  }
  assert.equal(h.bridge.token,undefined);
  const result=assert.rejects(cmd('take'),/Clock changed/);
  assert.equal(h.status().taking,true);
  await nextTurn();
  clock.ageMs=225;
  h.dispatch();
  clock.ageMs=1;
  respond(0); respond(1);
  await result;
  await h.stop();
  assert.equal(h.bridge.token,undefined);
  assert.deepEqual(writes,[]);
});

test('standby blocks promotion while stale, paused, dark, out of sync or in pre-roll', async (t) => {
  const { h, cmd, frame, clock, writes } = standbyRig(t);
  await assert.rejects(cmd('take'), /Standby/);
  frame();
  h.frameTime -= 150;
  await assert.rejects(cmd('take'), /Standby/);
  frame({ ...state(), blackout: true });
  await assert.rejects(cmd('take'), /Standby/);
  frame();
  clock.position = 1;
  await assert.rejects(cmd('take'), /Standby/);
  clock.position = -0.02;
  await assert.rejects(cmd('take'), /Standby/);
  assert.equal(h.bridge.token, undefined);
  assert.deepEqual(writes, []);
});

test('standby never publishes or hangs when an older render ends the timeline during a lease request', async (t) => {
  const { h, cmd, frame, writes, respond } = standbyRig(t);
  frame();
  h.dispatch();
  const rejected = assert.rejects(cmd('take'), /changed/);
  await nextTurn();
  respond(0, { status: state('ended') });
  respond(1, { status: state('ended') });
  await rejected;
  await h.stop();
  assert.equal(h.bridge.token, undefined);
  assert.deepEqual(writes, []);
});

test('a frozen standby cannot keep an unused lease open', async (t) => {
  const { h, cmd, frame, writes } = standbyRig(t);
  frame();
  await assert.rejects(cmd('take'), /Timed out/);
  await h.stop();
  assert.equal(h.bridge.token, undefined);
  assert.deepEqual(writes, []);
});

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

const clockConfig = {
  version: 1,
  protocol: 'artnet',
  bind: '127.0.0.1',
  source: '127.0.0.1',
  stream: 1,
  rate: '25',
  start: '01:00:00:00',
};

test('clock review binds the show, optional routes, source and clock offset without a listener', async (t) => {
  const show = createShow('strip120');
  const { bytes, digest } = await packPlayer({ show, mode: 'timeline', audio: 'clock', sensitivity: 1 });
  const config = clockConfig;
  const base = reviewClock(digest, 'timeline', show.duration, config);
  assert.notEqual(base.reviewSha256, digest);
  const opts = { timecode: config, bridge: 'http://127.0.0.1:8091', review: digest };
  await assert.rejects(PlayerHost.create(bytes, opts), /reviewSha256/);
  const routePlan = {
    version: 1,
    routes: [{ protocol: 'artnet', ip: '192.0.2.2', first: 1, last: 1, start: 0 }],
  };
  const routing = reviewRoutes(digest, [1], routePlan);
  const combined = reviewClock(digest, 'timeline', show.duration, config, routing);
  assert.notEqual(base.reviewSha256, combined.reviewSha256);
  assert.notEqual(routing.reviewSha256, combined.reviewSha256);
  assert.equal(
    reviewClock(digest, 'timeline', show.duration, config, reviewRoutes(digest, [2], routePlan)).reviewSha256,
    undefined,
  );
  for (const override of [
    { source: '127.0.0.2' },
    { bind: '127.0.0.2' },
    { stream: 0 },
    { rate: '24' },
    { start: '02:00:00:00' },
  ]) {
    await assert.rejects(
      PlayerHost.create(bytes, {
        ...opts,
        routePlan,
        timecode: { ...config, ...override },
        review: combined.reviewSha256,
      }),
      /reviewSha256/,
    );
  }
  assert.throws(() => reviewClock(digest, 'stack', show.duration, config), /timeline/);
  const folder = await mkdtemp(join(tmpdir(), 'oa-clock-test-'));
  const file = join(folder, 'timecode.json'),
    routesFile = join(folder, 'routes.json'),
    snapshot = join(folder, 'show.oap');
  t.after(async () => {
    for (const f of [file, routesFile, snapshot]) await rm(f, { force: true });
    await rmdir(folder);
  });
  await writeFile(snapshot, bytes);
  await writeFile(routesFile, JSON.stringify(routePlan));
  await writeFile(file, JSON.stringify(config));
  const inspect = () =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('./player.mjs', import.meta.url)),
        snapshot,
        '--inspect',
        '--routes',
        routesFile,
        '--timecode',
        file,
      ],
      { encoding: 'utf8', timeout: 15000, windowsHide: true },
    );
  const run = inspect();
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.reviewSha256, combined.reviewSha256);
  assert.deepEqual(report.timecode, config);
  await writeFile(file, JSON.stringify({ ...config, stream: 300 }));
  assert.notEqual(inspect().status, 0);
});

test('requires a fresh lock before GO and again after waiting for an output lease', async (t) => {
  const { h, respond, writes, workers } = rig(t);
  const messages = [];
  workers.forEach((w) => (w.worker.postMessage = (v) => messages.push(v)));
  let sample = { locked: false, generation: 8, position: null };
  h.clock = { sample: () => ({ ...sample }), close() {} };
  let opens = 0;
  h.bridge.token = undefined;
  h.bridge.open = async () => {
    opens++;
    h.bridge.token = 'local';
    sample = { locked: true, generation: 9, position: 6 };
  };
  const go = (generation) => h.command({ action: 'go', cue: 1, revision: 0, generation });
  await assert.rejects(go(8), /lock/);
  sample = { locked: true, generation: 8, position: 0 };
  await assert.rejects(go(7), /lock/);
  await assert.rejects(request(h, 'seek', 1), /external clock/);
  assert.equal(opens, 0);
  await assert.rejects(go(8), /lock/);
  assert.equal(opens, 1);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0], messages[1]);
  assert.equal(messages[0].command, undefined);
  for (const i of [0, 1]) respond(i, { status: state('ready') });
  await nextTurn();
  assert.equal(h.status().outputActive, false);
  assert.deepEqual(writes, []);
});

test('both workers get the same complete timecode sample and a hold expires the last desk revision', async (t) => {
  const { h, respond, workers } = rig(t);
  const messages = [];
  workers.forEach((w) => (w.worker.postMessage = (v) => messages.push(v)));
  let sample = { locked: true, generation: 1, position: 4.5 };
  h.clock = { sample: () => ({ ...sample }), close() {} };
  const go = h.command({ action: 'go', cue: 1, revision: 0, generation: 1 });
  assert.deepEqual(messages[0].external, sample);
  assert.deepEqual(messages[0], messages[1]);
  for (const i of [0, 1]) respond(i, { status: { ...state(), time: 4.5 } });
  const previous = await go;
  clearTimeout(h.timer);
  sample = { locked: false, generation: 2, position: 4.5 };
  h.dispatch();
  for (const i of [0, 1])
    respond(i, { status: { ...state('paused'), time: 4.5, syncHold: true, blackout: false } });
  assert.equal(h.status().revision, previous.revision + 1);
  assert.equal(h.status().time, 4.5);
  sample = { locked: true, generation: 2, position: 1 };
  await assert.rejects(
    h.command({ action: 'resume', cue: 1, revision: previous.revision, generation: 2 }),
    /changed/,
  );
  await assert.rejects(h.command({ action: 'resume', cue: 1, revision: h.revision, generation: 1 }), /lock/);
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

const localBridge = 'http://127.0.0.1:8091';
const route = { protocol: 'artnet', ip: '192.0.2.14', first: 1, last: 1, start: 0 };
const routes = { version: 1, routes: [route, { ...route, protocol: 'sacn', start: 10 }] };
const moved = { version: 1, routes: [{ ...route, ip: '192.0.2.15' }] };
const gap = { version: 1, routes: [{ ...route, first: 2, last: 3 }] };

function simulatedBridge(expected, actual, overrides) {
  const bridge = new PlayerBridge(localBridge, { valid: true, rows: [], universes: [1] }, expected);
  const calls = [];
  bridge.post = async (path, token) => {
    calls.push([path, token]);
    if (path === '/open')
      return {
        version: actual ? 2 : 1,
        token: 'test-only',
        outputs: ['Art-Net', 'sACN'],
        routePlan: actual,
        maxUniverse: 32768,
        maxUniverses: 4096,
        ...overrides,
      };
    return { universes: 1 };
  };
  return { bridge, calls };
}

test('the player accepts only a dedicated USB Pro matching its occupied universe', async () => {
  const usb = {
    outputs: ['ENTTEC DMX USB Pro · U1'],
    maxUniverse: 1,
    maxUniverses: 1,
    usbUniverse: 1,
    holdMask: true,
  };
  const { bridge } = simulatedBridge(undefined, undefined, usb);
  await bridge.open();
  assert.equal(bridge.outputs, usb.outputs[0]);
  bridge.send(Uint8Array.of(1), false, assert.fail, performance.now() + 1000);
  await nextTurn();
  await bridge.close();
  assert.equal(bridge.sent, 1);
  for (const override of [
    { outputs: ['ENTTEC DMX USB Pro · U7'], maxUniverse: 7, usbUniverse: 7 },
    { outputs: ['Art-Net', ...usb.outputs] },
    { usbUniverse: undefined },
    { maxUniverses: 2 },
    { holdMask: false },
    { version: 2 },
  ]) {
    const rejected = simulatedBridge(undefined, undefined, { ...usb, ...override });
    await assert.rejects(rejected.bridge.open());
    assert.deepEqual(rejected.calls, [
      ['/open', 'open'],
      ['/stop', 'test-only'],
    ]);
  }
});

test('releases an incompatible lease before any lighting frames', async () => {
  for (const [expected, actual, overrides] of [
    [undefined, routes],
    [routes, undefined],
    [routes, moved],
    [routes, { version: 1, routes: [] }],
    [gap, gap],
    [routes, routes, { atmosphere: {} }],
    [routes, routes, { maxUniverses: 0 }],
    [routes, routes, { version: 1 }],
  ]) {
    const { bridge, calls } = simulatedBridge(expected, actual, overrides);
    await assert.rejects(bridge.open());
    assert.equal(bridge.token, undefined);
    assert.deepEqual(calls, [
      ['/open', 'open'],
      ['/stop', 'test-only'],
    ]);
  }
});

test('both matching routed and legacy bridges accept a single packed frame per tick', async () => {
  for (const expected of [routes, undefined]) {
    const { bridge, calls } = simulatedBridge(expected, expected);
    await bridge.open();
    bridge.send(Uint8Array.of(1), false, assert.fail, performance.now() + 1000);
    await nextTurn();
    await bridge.close();
    assert.equal(bridge.sent, 1);
    assert.deepEqual(calls, [
      ['/open', 'open'],
      ['', 'test-only'],
      ['/stop', 'test-only'],
    ]);
  }
});

test('inspection binds a separate review to the show and the normalized route plan', async (t) => {
  const show = createShow('strip120');
  const { bytes, digest } = await packPlayer({ show, mode: 'timeline', audio: 'clock', sensitivity: 1 });
  const folder = await mkdtemp(join(tmpdir(), 'studio-player-routes-'));
  const snapshot = join(folder, 'show.oap');
  const file = join(folder, 'routes.json');
  const journal = join(folder, 'journal.jsonl');
  let host;
  t.after(async () => {
    if (host) {
      await host.stop();
      await finished(host.out);
    }
    for (const f of [snapshot, file, journal]) await rm(f, { force: true });
    await rmdir(folder);
  });
  await writeFile(snapshot, bytes);
  const inspect = async (plan, status) => {
    await writeFile(file, JSON.stringify(plan));
    const cli = fileURLToPath(new URL('./player.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [cli, snapshot, '--inspect', '--routes', file], {
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
    });
    assert.equal(run.status, status, run.stderr);
    return JSON.parse(run.stdout);
  };
  const incomplete = await inspect(gap, 1);
  assert.deepEqual(incomplete.coverage.missing, [1]);
  assert.equal(incomplete.reviewSha256, undefined);
  assert.deepEqual(incomplete.ports[0].targets, []);
  const report = await inspect(routes, 0);
  assert.equal(report.sha256, digest);
  assert.deepEqual(report.universes, [1]);
  assert.deepEqual(report.routePlan, routes);
  assert.deepEqual(report.coverage, { missing: [], mirrored: [1], packets: 2, used: [1, 1] });
  assert.equal(report.ports[0].slots, 360);
  assert.deepEqual(report.ports[0].targets, [
    { number: 1, protocol: 'Art-Net', ip: route.ip, output: 0 },
    { number: 2, protocol: 'sACN', ip: route.ip, output: 10 },
  ]);
  assert.match(report.reviewSha256, /^[0-9a-f]{64}$/);
  assert.notEqual(report.reviewSha256, digest);
  const reordered = { routes: routes.routes.map(({ start, ...rest }) => ({ start, ...rest })), version: 1 };
  assert.equal(report.reviewSha256, reviewRoutes(digest, [1], reordered).reviewSha256);
  assert.notEqual(report.reviewSha256, reviewRoutes('0'.repeat(64), [1], routes).reviewSha256);
  const options = { bridge: localBridge, journal, routePlan: routes, review: report.reviewSha256 };
  await assert.rejects(PlayerHost.create(bytes, { ...options, review: digest }), /reviewSha256/);
  await assert.rejects(PlayerHost.create(bytes, { ...options, routePlan: moved }), /reviewSha256/);
  await assert.rejects(PlayerHost.create(bytes, { ...options, routePlan: gap }), /Missing route/);
  host = await PlayerHost.create(bytes, options);
  assert.equal(host.info.reviewSha256, report.reviewSha256);
  assert.equal(host.status().outputActive, false);
  assert.match(host.status().bridge, /2 routes/);
  assert.equal(host.status().sent, 0);
  // Simulate the bridge starting with another patch after the local review.
  const mismatch = simulatedBridge(routes, moved);
  host.bridge.post = mismatch.bridge.post;
  await assert.rejects(request(host, 'go'), /route/i);
  assert.equal(host.status().state, 'stopped');
  assert.equal(host.status().outputActive, false);
  assert.equal(host.status().sent, 0);
  assert.deepEqual(mismatch.calls, [
    ['/open', 'open'],
    ['/stop', 'test-only'],
  ]);
  await finished(host.out);
  const first = JSON.parse((await readFile(journal, 'utf8')).split('\n')[0]);
  assert.equal(first.digest, digest);
  assert.equal(first.reviewSha256, report.reviewSha256);
});

test('paired worker keeps warm-up private and matches a fresh 400-fixture renderer', { timeout: 45000 }, async (t) => {
  const { productionNightfall } = await jiti.import('../src/studio/nightfallRig.ts');
  const { PlayerRenderer, unpackPlayer } = await import('./playerRuntime.mjs');
  const show = productionNightfall(false, 'redrocks');
  assert.equal(show.fixtures.length, 400);
  const { bytes } = await packPlayer({ show, mode: 'timeline', audio: 'nightfall', sensitivity: 1 });
  const { plan, bins } = await unpackPlayer(bytes);
  const reference = new PlayerRenderer(plan, bins);
  const worker = new Worker(new URL('./playerWorker.mjs', import.meta.url), {
    workerData: { plan, bins, paired: true },
  });
  t.after(() => worker.terminate());
  assert.deepEqual(await once(worker, 'message'), [{ ready: true }]);
  const transition = plan.show.cues[1].time;
  const samples = [
    [null], [1.8, 'go'], [1.84], [transition], [transition + 0.04], [null], [null, 'blackout'],
  ];
  for (const [seq, [position, action]] of samples.entries()) {
    const now = 25 * seq;
    const command = action && { action };
    const external = { locked: position !== null, generation: seq === 0 ? 0 : 1, position };
    worker.postMessage({ seq, t: now, command, external });
    const [reply] = await once(worker, 'message');
    const expected = reference.sample(now, command, external);
    assert.equal(reply.seq, seq);
    assert.equal(reply.error, undefined);
    assert.deepEqual(reply.status, expected.status);
    assert.deepEqual(reply.packet, expected.packet);
    if (seq === 1) {
      assert.equal(reply.status.state, 'playing');
      assert.ok(reply.status.lit > 0);
      t.diagnostic('First paired GO render ' + reply.elapsed.toFixed(2) + ' ms');
    }
  }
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
