import { describe, expect, it, vi } from 'vitest';
import {
  Receiver,
  checkReview,
  description,
  parseRevision,
  reviewConflict,
  sendRevision,
  snapshot,
} from '../roomRevision';
import { createShow } from '../presets';
import { productionNightfall } from '../nightfallRig';

const make = () => createShow('desk');
const hash = 'a'.repeat(64);
const header = (bytes: number, base = '') => JSON.stringify({ bytes, base, hash });

describe('Rehearsal room', () => {
  it('checks host-only DataChannel pairing and rejects other protocols, extra media and relay candidates', () => {
    const code = (sdp: string) => JSON.stringify({ format: 'oa-room/1', type: 'offer', sdp });
    const sdp =
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:1 1 udp 1 station.local 5123 typ host\r\n';
    expect(description(code(sdp), 'offer')).toEqual({ type: 'offer', sdp });
    expect(() => description(code(sdp), 'answer')).toThrow(/trusted/);
    for (const value of [
      code(sdp + 'm=video 0\r\n'),
      code(sdp.replace('host', 'relay')),
      code(sdp).replace('room/1', 'room/2'),
      '{}',
      'x'.repeat(32769),
    ])
      expect(() => description(value, 'offer')).toThrow(/trusted/);
  });

  it('transfers an exact 400-fixture production via chunked binary packets with clocks interleaved', async () => {
    const show = productionNightfall(false, 'redrocks');
    show.cues[1].name = '金色 · Sunrise';
    const rev = await snapshot(show),
      packets: (string | ArrayBuffer)[] = [];
    const clock = vi.fn();
    const receiver = new Receiver(false, clock);
    const channel = Object.assign(new EventTarget(), {
      bufferedAmount: 0,
      send: (data: string | Uint8Array) => {
        packets.push(typeof data === 'string' ? data : data.slice().buffer);
      },
    });
    await sendRevision(channel as unknown as RTCDataChannel, rev);
    expect(packets.length).toBeGreaterThan(3);
    await receiver.accept(packets.shift());
    await receiver.accept('{"cue":3,"seconds":33.75,"playing":true}');
    expect(clock).toHaveBeenCalledWith({ cue: 3, seconds: 33.75, playing: true });
    const end = packets.pop();
    for (const packet of packets) expect(await receiver.accept(packet)).toBeUndefined();
    const got = await receiver.accept(end);
    expect(got).toEqual({ ...rev, base: '' });
    expect(parseRevision(got!.text).fixtures).toHaveLength(400);
  });

  it('rejects unbounded transfers, mismatched roles, nested transfers and bad frames', async () => {
    const r = () => new Receiver(false, vi.fn());
    for (const value of [
      header(0),
      header(16 * 1024 * 1024 + 1),
      header(3, hash),
      new ArrayBuffer(10),
      '{"playing":true,"cue":0,"seconds":1}',
    ])
      await expect(r().accept(value)).rejects.toThrow();
    const host = new Receiver(true, vi.fn());
    await expect(host.accept(header(32))).rejects.toThrow(/header/);
    await host.accept(header(32, hash));
    await expect(host.accept(header(32, hash))).rejects.toThrow(/header/);
    await expect(host.accept(new ArrayBuffer(33))).rejects.toThrow(/chunk/);
    await expect(host.accept(new ArrayBuffer(32))).rejects.toThrow(/fingerprint/);
  });

  it('validates show schema and rejects in-flight changes on either station', async () => {
    const show = make(),
      rev = await snapshot(show);
    const next = { ...(await snapshot({ ...show, name: 'New look' })), base: rev.hash };
    expect(checkReview(true, rev, show, rev.text, next, next).name).toBe('New look');
    expect(show.name).not.toBe('New look');
    expect(() => checkReview(true, rev, show, rev.text, next, { ...next })).toThrow(/changed/);
    expect(() => checkReview(true, rev, { ...show, bpm: 47 }, rev.text, next, next)).toThrow(/changed/);
    await expect(snapshot({ ...show, master: 1.1 })).rejects.toThrow();
    expect(() => parseRevision('{"format":"open-ambilight/6"}')).toThrow();
  });

  it('requires a matching host baseline and preserves local changes on either end', async () => {
    const show = make(),
      base = await snapshot(show);
    const proposal = { ...(await snapshot({ ...show, name: 'Proposed' })), base: base.hash };
    expect(reviewConflict(true, undefined, base.text, proposal)).toMatch(/Stale/);
    expect(reviewConflict(true, base, base.text, { ...proposal, base: hash })).toMatch(/Stale/);
    for (const host of [false, true]) {
      expect(reviewConflict(host, base, 'other', proposal)).toMatch(/conflict/);
      expect(reviewConflict(host, base, proposal.text, proposal)).toBe('');
    }
  });

  it('waits for backpressure and stops a partial transfer when the peer disconnects', async () => {
    const channel = Object.assign(new EventTarget(), { bufferedAmount: 300000, send: vi.fn() });
    const result = sendRevision(channel as unknown as RTCDataChannel, await snapshot(make()));
    expect(channel.send).toHaveBeenCalledTimes(1);
    channel.dispatchEvent(new Event('close'));
    await expect(result).rejects.toThrow(/disconnected/);
    channel.bufferedAmount = 0;
    channel.dispatchEvent(new Event('bufferedamountlow'));
    expect(channel.send).toHaveBeenCalledTimes(1);
  });
});
