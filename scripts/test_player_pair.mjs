import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackupSeat, PairArbiter, PairLink, pairReview } from './playerPair.mjs';
import { reviewClock } from './playerTimecode.mjs';
import { reviewRoutes } from './playerHost.mjs';
import { peerMatches } from './playerTls.mjs';

test('TLS pins survive socket reuse but never cross roles or connections', () => {
  const tls = {pins:{primary:'aabb',backup:'ccdd'}};
  const cert = {fingerprint256:'AA:BB', validFrom:'2000-01-01', validTo:'2100-01-01'};
  let reads = 0;
  const socket = {authorized:true,getPeerX509Certificate:()=>reads++ ? undefined : cert};
  assert.equal(peerMatches(tls,socket,'primary'),true);
  assert.equal(peerMatches(tls,socket,'primary'),true);
  assert.equal(peerMatches(tls,socket,'backup'),false);
  assert.equal(peerMatches(tls,{...socket},'primary'),false);
  socket.authorized = false;
  assert.equal(peerMatches(tls,socket,'primary'),false);
  socket.authorized = true;
  cert.validTo = '2001-01-01';
  assert.equal(peerMatches(tls,socket,'primary'),false);
});

const data = (ms) => ({ position: 1 + ms / 1000, cue: 1, generation: 2 });
const timeline = { duration: 20, cues: [{ time: 0 }, { time: 2 }] };

function lostStandby() {
  const gate = new PairArbiter(timeline), seat = new BackupSeat();
  gate.accept('primary',data(0),0);
  assert.equal(seat.join(seat.spare,gate,1),false);
  assert.equal(seat.join(seat.first,gate,1),true);
  seat.first.nonce = 'retired';
  for (let t=0; t<=200; t+=40) {
    if (t) gate.accept('primary',data(t),t);
    gate.accept('backup',data(t),t);
    seat.first.issued = t;
  }
  assert.equal(gate.eligible(200),true);
  assert.equal(seat.authorize(gate,200),false);
  for(let t=240; t<=440; t+=40) gate.accept('primary',data(t),t);
  assert.equal(seat.expire(gate,449),false);
  assert.equal(seat.expire(gate,450),true);
  assert.equal(seat.first.nonce,undefined);
  assert.equal(seat.current,undefined);
  assert.equal(gate.backup,undefined);
  assert.equal(gate.matches,0);
  assert.equal(gate.eligible(450),false);
  assert.equal(seat.status(450),'lost');
  return { gate, seat };
}

test('standby expiry fences its old ticket, then replacement must qualify independently', () => {
  const { gate, seat } = lostStandby();
  assert.equal(seat.join(seat.spare,gate,451),false);
  assert.equal(seat.authorize(gate,460),true);
  assert.equal(seat.status(465),'open');
  assert.equal(seat.authorize(gate,465),false);
  assert.equal(seat.join(seat.first,gate,470),false);
  assert.equal(seat.join(seat.spare,gate,470,455),false);
  assert.equal(seat.join(seat.spare,gate,470),true);
  assert.equal(seat.status(471),'replaced');
  assert.equal(seat.join(seat.spare,gate,471),false);
  for (let t=480; t<=680; t+=40) {
    gate.accept('primary',data(t),t);
    assert.equal(gate.accept('backup',{...data(t),generation:42},t),false);
    assert.equal(gate.eligible(t),t===680);
    seat.spare.issued=t;
  }
  assert.equal(gate.handover(680),true);
  assert.equal(seat.expire(gate,930),false);
  assert.throws(()=>gate.check(930),/went stale/);
  assert.equal(seat.authorize(gate,930),false);
});

test('stale primary, elapsed admission and exhausted spare cannot authorize backup playback', () => {
  const {gate,seat}=lostStandby();
  assert.equal(seat.authorize(gate,566),false);
  gate.accept('primary',data(570),570);
  assert.equal(seat.authorize(gate,570),true);
  assert.equal(seat.status(60569),'open');
  assert.equal(seat.status(60570),'lost');
  const long = new PairArbiter({duration:120,cues:[{time:0}]});
  long.accept('primary',data(60570),60570);
  assert.equal(seat.join(seat.spare,long,60570),false);
  assert.equal(seat.authorize(long,60571),true);
  assert.equal(seat.join(seat.spare,long,60572),true);
  long.accept('primary',data(60770),60770);
  assert.equal(seat.expire(long,60822),true);
  assert.equal(seat.status(60822),'spent');
  assert.equal(seat.authorize(long,60822),false);
  assert.equal(seat.join(seat.first,long,60822),false);
  assert.equal(seat.join(seat.spare,long,60822),false);
  assert.equal(long.accept('primary',data(60830),60830),true);
  assert.throws(()=>long.check(61080),/without a synchronized backup/);
});

test('a replacement request is single-frame, cue-bound and never also a handover', async () => {
  for (const valid of [false,true]) {
    const messages = [], results = [];
    const peer = Object.assign(new PairLink(), {role:'primary',token:'one',
      pairRequest:{action:'replace',cue:1,generation:2,queued:performance.now(),finish:ok=>results.push(ok)},
      async post(path,body) {
        messages.push(body);
        return {nonce:'two',authorized:true,state:{epoch:1,owner:'primary',replacement:'open'}};
      }});
    peer.send(null,false,assert.fail,performance.now()+500,{...data(10),healthy:true,cue:valid?1:2});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(messages[0].replace,valid || undefined);
    assert.equal(messages[0].transfer,undefined);
    assert.deepEqual(results,[valid]);
    assert.equal(peer.token,'two');
    assert.equal(peer.pairRequest,undefined);
  }
});

test('lost frame acknowledgements detach only the affected player, refusals still stop', async () => {
  for(const role of ['primary','backup']) {
    for(const code of ['ECONNRESET','EPIPE',undefined]) {
      const calls = [];
      const link = Object.assign(new PairLink(), { token:'nonce', role, pair:{ role, eligible:true },
        async post(path) {
          calls.push(path);
          if (path==='frame') throw Object.assign(Error('denied'),{code});
        } });
      const failure = await new Promise(resolve =>
        link.send(null, false, resolve, performance.now()+500, {healthy:true}));
      await link.close();
      assert.deepEqual(calls,code ? ['frame']:['frame','stop']);
      if (code) {
        assert.match(failure.message,/unconfirmed/);
        assert.equal(link.pair.eligible,false);
      }
    }
  }
});

function synchronized() {
  const gate = new PairArbiter(timeline);
  for (let ms = 0; ms <= 200; ms += 40) {
    assert.equal(gate.accept('primary', data(ms), ms), true);
    assert.equal(gate.accept('backup', data(ms), ms), false);
    assert.equal(gate.eligible(ms), ms === 200);
  }
  return gate;
}

test('a planned handoff needs fresh agreement and fences stale, duplicate and returning primary frames', () => {
  const cold = new PairArbiter(timeline);
  cold.accept('primary', data(0), 0);
  assert.equal(cold.handover(0), false);
  const gate = synchronized();
  assert.equal(gate.handover(230), false);
  assert.equal(gate.handover(270,200), false);
  gate.accept('primary', data(240), 240);
  assert.equal(gate.handover(240), false);
  gate.accept('backup', data(240), 241);
  assert.equal(gate.handover(242,240), true);
  assert.equal(gate.handover(240), false);
  assert.equal(gate.accept('primary', data(243), 243), false);
  assert.equal(gate.accept('backup', data(240), 250), false);
  assert.equal(gate.awaitingBackup, true);
  assert.equal(gate.accept('backup', data(280), 281), true);
  assert.equal(gate.awaitingBackup, false);
  assert.equal(gate.epoch, 2);
  assert.equal(gate.accept('primary', data(320), 320), false);
  const quiet = synchronized();
  for (const ms of [240,280,320]) quiet.accept('primary',data(ms),ms);
  assert.equal(quiet.eligible(320),true);
  assert.equal(quiet.handover(320),false);
  assert.equal(quiet.owner,'primary');
  assert.equal(quiet.accept('backup',data(330),330),false);
  assert.equal(quiet.eligible(330),false);
  assert.equal(quiet.accept('primary',data(360),360),true);
  const lag = new PairArbiter(timeline);
  for(let ms=0;ms<=200;ms+=40) {
    lag.accept('primary',data(ms),ms);
    lag.accept('backup',data(ms-80),ms);
  }
  assert.equal(lag.accept('primary',data(240),240),true);
  assert.equal(lag.handover(240),false);
  assert.equal(lag.accept('backup',data(160),240),false);
  assert.equal(lag.handover(240),false);
  assert.equal(lag.owner,'primary');
  const late = synchronized();
  assert.equal(late.handover(200), true);
  assert.equal(late.accept('backup', data(200), 245), false);
  assert.throws(() => late.check(326), /stale/);
});

test('planned handover refuses stale, misaligned and pre-roll positions', () => {
  for (const offset of [-1000, 0, 90]) {
    const gate = new PairArbiter(timeline);
    for (let t=0;t<=200;t+=40) {
      gate.accept('primary', data(t+(offset<0?-1500:0)),t);
      gate.accept('backup', data(t+(offset<0?-1500:offset)),t);
    }
    if (!offset) gate.accept('primary',data(330),330);
    assert.equal(gate.handover(offset ? 200 : 330),false);
    assert.equal(gate.owner,'primary');
  }
});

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
  const cold = new PairArbiter(timeline);
  cold.accept('primary', data(0), 0);
  cold.accept('backup', data(220), 220);
  assert.throws(() => cold.check(250), /Owner lost/);
  const diverged = synchronized();
  for (let ms = 240; ms <= 440; ms += 40) diverged.accept('backup', data(ms + 95), ms);
  assert.equal(diverged.eligible(440), false);
  assert.throws(() => diverged.check(450), /Owner lost/);
});

test('review each cue against its own timeline position, including pre-roll and cue boundaries', () => {
  const gate = new PairArbiter(timeline);
  gate.accept('primary', data(-1050), 0);
  gate.accept('backup', data(-1000), 0);
  const boundary = synchronized();
  for (let t = 240; t <= 960; t += 40) {
    boundary.accept('primary', data(t), t);
    const backup = data(t + 40);
    if (t === 960) backup.cue = 2;
    boundary.accept('backup', backup, t);
  }
  assert.equal(boundary.eligible(960), true);
  for (const role of ['primary', 'backup']) {
    const wrong = synchronized();
    assert.throws(() => wrong.accept(role, { ...data(240), cue: 2 }, 240), /Timeline cue mismatch/);
    assert.equal(wrong.eligible(240), false);
    assert.throws(() => wrong.check(241), /Pair stopped/);
  }
  const ended = new PairArbiter(timeline);
  assert.throws(() => ended.accept('backup', { ...data(19000), cue: 2 }, 0), /Timeline cue mismatch/);
});

test('recheck alignment and backup freshness on the first published frame after fencing', () => {
  for (const watchdog of [false, true]) {
    const gate = synchronized();
    for (let t = 240; t <= 440; t += 40) gate.accept('backup', data(t), t);
    if (watchdog) gate.check(450);
    assert.throws(() => gate.accept('backup', data(580), 480), /lost alignment/);
    assert.throws(() => gate.accept('primary', data(481), 481), /Pair stopped/);
  }
  const stale = synchronized();
  for (let t = 240; t <= 360; t += 40) stale.accept('backup', data(t), t);
  stale.check(450);
  assert.throws(() => stale.accept('backup', data(490), 490), /Backup went stale/);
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
