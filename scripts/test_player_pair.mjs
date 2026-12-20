import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackupSeat, PrimarySeat, PairArbiter, PairLink, pairReview } from './playerPair.mjs';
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
    const peer = Object.assign(new PairLink(), {role:'primary',token:'one',pair:{epoch:1,owner:'primary'},
      pairRequest:{action:'replace',cue:1,generation:2,epoch:1,queued:performance.now(),finish:ok=>results.push(ok)},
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

function synchronized(takeoverMs) {
  const gate = new PairArbiter(timeline, takeoverMs);
  for (let ms = 0; ms <= 200; ms += 40) {
    assert.equal(gate.accept('primary', data(ms), ms), true);
    assert.equal(gate.accept('backup', data(ms), ms), false);
    assert.equal(gate.eligible(ms), ms === 200);
  }
  return gate;
}

test('short primary watchdog needs recent aligned peer data and still waits for fresh publication', () => {
  assert.throws(() => new PairArbiter(timeline,100), /watchdog/);
  const fast = synchronized(125), normal = synchronized(), stale = synchronized(125);
  for (let t=240;t<=320;t+=40) {
    fast.accept('backup',data(t),t);
    normal.accept('backup',data(t),t);
  }
  fast.check(324);
  assert.equal(fast.owner,'primary');
  normal.check(325);
  assert.equal(normal.owner,'primary');
  fast.check(325);
  assert.equal(fast.owner,'backup');
  assert.equal(fast.awaitingBackup,true);
  assert.equal(fast.accept('backup',data(360),360),true);
  assert.equal(fast.awaitingBackup,false);
  stale.accept('backup',data(240),240);
  assert.throws(() => stale.check(325),/synchronized/);
  assert.equal(stale.stopped,true);
});

const returnSample = t => ({...data(t),generation:98});
test('both replacement grants use the actual opening instant even when the deadline rounds', () => {
  for (const role of ['primary', 'backup']) {
    for (const fraction of [0.2, 0.3]) {
      const primary = role === 'primary';
      const { gate, seat } = primary ? { gate:synchronized(), seat:new PrimarySeat() } : lostStandby();
      if (primary) {
        assert(gate.handover(200));
        assert(gate.accept('backup', data(240), 240));
      }
      const at = (primary ? 260 : 460) + fraction;
      const client = primary ? seat.recovery : seat.spare;
      assert(seat.authorize(gate, at));
      assert.notEqual(seat.until - 60000, at);
      assert(!seat.join(client, gate, at, at - 1e-12), 'Reject a pre-grant arrival');
      assert(!seat.join(client, gate, at, NaN));
      assert(!seat.join(client, gate, at, at + 1));
      assert(seat.join(client, gate, at), 'Accept an arrival exactly at the grant');
      assert(!seat.join(client, gate, at));
    }
  }
});

function recoveryGate(admit = true) {
  const gate = synchronized(), seat = new PrimarySeat();
  assert.equal(seat.current(gate),seat.first);
  assert.equal(seat.authorize(gate,200),false);
  assert.equal(gate.handover(200),true);
  assert.equal(seat.current(gate),undefined);
  assert.equal(seat.authorize(gate,205),false);
  assert.equal(gate.accept('backup',data(240),240),true);
  assert.equal(seat.join(seat.recovery,gate,255),false);
  assert.equal(seat.authorize(gate,260),true);
  assert.equal(seat.authorize(gate,261),false);
  assert.equal(seat.join(seat.first,gate,262),false);
  assert.equal(seat.join(seat.recovery,gate,265,250),false);
  if (admit) {
    assert.equal(seat.join(seat.recovery,gate,265),true);
    assert.equal(seat.join(seat.recovery,gate,266),false);
    assert.equal(seat.current(gate),seat.recovery);
    assert.equal(gate.matches,0);
    assert.equal(gate.primary,undefined);
  }
  return {gate,seat};
}
function alignedReturn() {
  const {gate, seat} = recoveryGate();
  for (let t=280; t<=480; t+=40) {
    assert.equal(gate.accept('backup',data(t),t),true);
    assert.equal(gate.accept('primary',returnSample(t),t),false);
    seat.recovery.issued=t;
    assert.equal(gate.canReturn(t),t===480);
    assert.equal(gate.eligible(t),false);
    if (t<480) assert.equal(gate.handover(t,t,true),false);
  }
  return {gate,seat};
}

test('recovery needs fresh primary alignment and an explicit reverse handover, then requalifies backup', () => {
  const {gate,seat}=alignedReturn();
  assert.equal(gate.handover(480),false);
  assert.equal(gate.handover(480,440,true),false);
  assert.equal(gate.handover(480,480,true),true);
  assert.equal(gate.epoch,3);
  assert.equal(gate.eligible(480),false);
  assert.equal(gate.matches,0);
  assert.equal(seat.current(gate),seat.recovery);
  assert.equal(seat.status(gate,480),'returned');
  assert.equal(gate.accept('primary',returnSample(480),488),false);
  assert.equal(gate.accept('backup',data(520),520),false);
  assert.equal(gate.matches,0);
  for(let t=520;t<=720;t+=40) {
    assert.equal(gate.accept('primary',returnSample(t),t),true);
    assert.equal(gate.accept('backup',data(t),t),false);
    assert.equal(gate.eligible(t), t===720);
  }
  for(let t=760;t<=960;t+=40) gate.accept('backup',data(t),t);
  gate.check(970);
  assert.equal(gate.owner,'backup');
  assert.equal(gate.epoch,4);
  assert.equal(seat.status(gate,970),'spent');
  assert.equal(seat.current(gate),undefined);
  assert.equal(gate.accept('primary',returnSample(975),975),false);
  assert.equal(gate.accept('backup',data(980),980),true);
  assert.equal(seat.authorize(gate,981),false);
});

test('backup loss during recovery never causes surprise automatic failback', () => {
  const {gate} = alignedReturn();
  for(let t=520;t<=720;t+=40) assert.equal(gate.accept('primary',returnSample(t),t),false);
  assert.equal(gate.canReturn(720),false);
  assert.throws(()=>gate.check(730), /Owner lost/);
  assert.equal(gate.owner,'backup');
  assert.equal(gate.stopped,true);
});

test('expired or silently lost recovery does not resurrect either primary credential', () => {
  const unopened=recoveryGate(false);
  assert.equal(unopened.seat.status(unopened.gate,60259),'open');
  assert.equal(unopened.seat.status(unopened.gate,60260),'available');
  assert.equal(unopened.seat.join(unopened.seat.recovery,unopened.gate,60260),false);
  const {gate,seat}=alignedReturn();
  seat.recovery.nonce='unused';
  for(let t=520;t<=720;t+=40) gate.accept('backup',data(t),t);
  assert.equal(seat.expire(gate,729),false);
  assert.equal(seat.expire(gate,730),true);
  assert.equal(seat.recovery.nonce,undefined);
  assert.equal(gate.canReturn(730),false);
  assert.equal(gate.matches,0);
  assert.equal(seat.current(gate),undefined);
  assert.equal(seat.authorize(gate,730),false);
  assert.equal(seat.status(gate,730),'spent');
  assert.equal(gate.accept('backup',data(740),740),true);
});

test('an unconfirmed first primary label after handback never publishes', () => {
  for (const kind of ['late','drift']) {
    const {gate}=alignedReturn();
    assert.equal(gate.handover(480,480,true),true);
    if (kind==='late') {
      for (let t=520;t<=600;t+=40) gate.accept('backup',data(t),t);
      assert.throws(()=>gate.accept('primary',returnSample(606),606), /went stale/);
    } else assert.throws(()=>gate.accept('primary',returnSample(610),520), /lost alignment/);
    assert.equal(gate.stopped,true);
  }
});

test('a handback request is role, generation, sample and epoch bound and keeps the backup joined', async () => {
  for (const fault of ['role','generation','cue','epoch','age','none']) {
    const requests=[],results=[];
    const peer=Object.assign(new PairLink(),{
      token:'old',role:fault==='role'?'primary':'backup',pair:{epoch:2,owner:'backup'},
      pairRequest:{action:'failback',cue:1,generation:2,epoch:fault==='epoch'?1:2,
        queued:performance.now()-(fault==='age'?130:0),finish:ok=>results.push(ok)},
      async post(path,body) {
        requests.push(body);
        return {nonce:'new',state:{planned:true,epoch:3,owner:'primary'}};
      },
    });
    peer.send(null,false,assert.fail,performance.now()+500,
      {...data(5),generation:fault==='generation'?5:2,cue:fault==='cue'?2:1,healthy:true});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(results,[fault==='none']);
    assert.equal(requests[0].failback,fault==='none'||undefined);
    assert.equal(peer.token,'new');
    assert.equal(peer.active,false);
  }
});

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

test('chase separates variable render age from clock drift and still rejects stale or stalled labels', () => {
  const gate = new PairArbiter(timeline);
  const send = (ms, age) => gate.accept('primary', { ...data(ms), labelAgeMs: age }, ms + age);
  assert.equal(send(0, 105), true);
  assert.equal(send(160, 5), true);
  // Residual network jitter of 30 ms after a much faster render.
  assert.equal(gate.accept('primary', { ...data(240), labelAgeMs: 5 }, 215), true);
  assert.throws(() => gate.accept('primary', { ...data(240), labelAgeMs: 124 }, 341), /Clock discontinuity/);
  for (const labelAgeMs of [-1, NaN, null, 125.01, Infinity]) {
    const pair = synchronized();
    assert.throws(() => pair.accept('backup', { ...data(240), labelAgeMs }, 240), /Clock discontinuity/);
    assert.equal(pair.stopped, true);
  }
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
  const watchdog = ms => pairReview('digest', 'timeline', 10, clock, routing, ms);
  assert.equal(watchdog('250').reviewSha256,review(clock));
  assert.notEqual(watchdog('125').reviewSha256,review(clock));
  assert.throws(() => watchdog('100'),/takeover-ms/);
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
