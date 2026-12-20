// Run with node --test scripts/test_nightfall_processes.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artChase, checkApprovalHash, checkReference, matchFrame, rejectedLabels } from './nightfall_processes.mjs';

const show = { duration:12, cues:[{ time:0 }, { time:1.001 }] };

function sample() {
  const packet = Buffer.alloc(8 + 101 * (514 + 64));
  packet.write('OAD2');
  packet.writeUInt16BE(101, 4);
  for (let i = 0; i < 101; i++) packet.writeUInt16BE(i + 1, 8 + 514 * i);
  return { tick:41, position:1.025, cue:2, packet };
}

test('compares both processes against the reviewed clock, including across a cue edge', () => {
  matchFrame(show, 41, sample(), sample());
  for (const [changes, reason] of [
    [{ tick:40 }, /Duplicate, stale or missing/],
    [{ tick:42 }, /Duplicate, stale or missing/],
    [{ cue:1 }, /Wrong cue/],
    [{ position:1 }, /Stale position/],
  ]) {
    const wrong = { ...sample(), ...changes };
    assert.throws(() => matchFrame(show, 41, wrong, wrong), reason);
  }
});

test('compares every packet byte and rejects a common-mode leak on the muted replacement', () => {
  const { packet } = sample();
  packet[packet.length - 1] ^= 0x80;
  assert.throws(() => matchFrame(show, 41, sample(), { ...sample(), packet }), /Packet mismatch/);
  assert.throws(() => matchFrame(show, 41, sample(), { ...sample(), packet:packet.subarray(1) }), /Truncated/);
  packet[51] = 1;
  assert.throws(() => matchFrame(show, 41, { ...sample(), packet }, { ...sample(), packet }), /Muted/);
});

test('partial recovery evidence requires the exact approved show', () => {
  const approvedSha256 = 'a'.repeat(64);
  checkApprovalHash({ approvedSha256 }, approvedSha256);
  assert.throws(() => checkApprovalHash({}, approvedSha256), /do not match/);
  assert.throws(() => checkApprovalHash({ approvedSha256 }, '0'.repeat(64)), /do not match/);
});

test('independent agreement cannot replace the original reference digest or range', () => {
  const playback = { frames:641, cues:3, throughSeconds:16, sha256:'a'.repeat(64) };
  checkReference({ playback }, { ...playback });
  for (const change of [{ frames:640 }, { cues:2 }, { throughSeconds:15 }, { sha256:'b'.repeat(64) }])
    assert.throws(() => checkReference({ playback }, { ...playback, ...change }), /coverage mismatch/);
});

test('both watchdogs stop on lost, stale, discontinuous or wrong-cue votes', () => {
  for (const ms of [125, 250]) rejectedLabels(show, sample(), ms);
});

test('40 Hz desks hold each 25 fps label until its successor, including at a cue edge', () => {
  const chase = artChase(show.duration);
  for (let tick = 0; tick < 41; tick++) chase(tick);
  const held = chase(41);
  assert.equal(held.position, 1);
  assert.equal(held.ageMs, 25);
  const a = { ...sample(), position:held.position, cue:1, labelAgeMs:held.ageMs };
  matchFrame(show, 41, a, a, true);
  assert.throws(() => matchFrame(show, 41, a, { ...a, cue:2 }, true), /Wrong cue/);
  assert.throws(() => matchFrame(show, 41, a, { ...a, labelAgeMs:0 }, true), /Wrong label age/);
  const next = chase(42);
  assert.equal(next.position, 1.04);
  assert.equal(next.ageMs, 10);
});
