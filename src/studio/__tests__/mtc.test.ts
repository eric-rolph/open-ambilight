import { describe, expect, it } from 'vitest';
import { MtcReader } from '../mtc';
import { MidiChase } from '../chase';

const packet = (v: number) => Uint8Array.of(0xf1, v);
function parts(type: number, h: number, m: number, s: number, f: number) {
  return [f, s, m, h | (type << 5)].flatMap((v, i) => [i * 32 + (v & 15), i * 32 + 16 + (v >> 4)]);
}
function read(data: number[], reader = new MtcReader(), start = 0) {
  return data.map((byte, i) => reader.push(packet(byte), start + 10 * i)).filter((v) => v !== undefined);
}

describe('MTC forward quarter frames', () => {
  it('assembles the binary fields in order, applying the two-frame offset only on completion', () => {
    const reader = new MtcReader();
    const msg = [0x00, 0x11, 0x24, 0x33, 0x45, 0x52, 0x61, 0x76];
    expect(read(msg.slice(0, 7), reader)).toEqual([]);
    expect(reader.push(packet(msg[7]), 70)).toEqual({ rate: '30', seconds: 3600 + 37 * 60 + 52 + 18 / 30 });
    expect(read(parts(3, 1, 37, 52, 18), reader, 80)).toHaveLength(1);
  });

  it.each([
    [0, 24],
    [1, 25],
    [3, 30],
  ])('handles rate code %i including high hour values and midnight', (code, fps) => {
    expect(read(parts(code, 17, 22, 44, fps - 2))).toEqual([
      { rate: String(fps), seconds: 17 * 3600 + 22 * 60 + 45 },
    ]);
    expect(read(parts(code, 23, 59, 59, fps - 2))[0].seconds).toBe(0);
  });

  it('counts actual drop-frame indices across minute, tenth minute, hour and day boundaries', () => {
    const df = (h: number, m: number, s: number, f: number) => read(parts(2, h, m, s, f));
    expect(df(0, 0, 59, 28)).toEqual([{ rate: '29.97 DF', seconds: (1800 * 1001) / 30000 }]);
    expect(df(0, 1, 0, 2)[0].seconds).toBe((1802 * 1001) / 30000);
    expect(df(0, 10, 0, 0)[0].seconds).toBe((17984 * 1001) / 30000);
    expect(df(1, 0, 0, 0)[0].seconds).toBe((107894 * 1001) / 30000);
    expect(df(23, 59, 59, 28)[0].seconds).toBe(0);
    expect(df(0, 1, 0, 0)).toEqual([]);
    expect(df(0, 59, 0, 1)).toEqual([]);
  });

  it('ignores reserved bits, other MIDI traffic and SysEx without shifting quarter-frame position', () => {
    const reader = new MtcReader();
    const fields = [0x00, 0x1e, 0x20, 0x3c, 0x40, 0x5c, 0x60, 0x78];
    expect(read(fields.slice(0, 4), reader)).toEqual([]);
    expect(reader.push(Uint8Array.of(0xf8), 31)).toBeUndefined();
    expect(reader.push(Uint8Array.of(0xf0, 0x7f, 0xf7), 32)).toBeUndefined();
    expect(read(fields.slice(4), reader, 40)).toEqual([{ rate: '24', seconds: 2 / 24 }]);
  });

  it('rejects invalid labels, reverse, mid-cycle joins, missing and duplicate pieces', () => {
    const msg = parts(0, 0, 0, 0, 4);
    for (const bad of [
      parts(0, 24, 0, 0, 0),
      parts(1, 0, 60, 0, 0),
      parts(3, 0, 0, 60, 0),
      parts(0, 0, 0, 0, 24),
      parts(1, 0, 0, 0, 25),
      parts(2, 0, 0, 0, 30),
      [...msg].reverse(),
      msg.slice(1),
      msg.filter((_, i) => i !== 2),
      [...msg.slice(0, 3), ...msg.slice(2)],
    ])
      expect(read(bad)).toEqual([]);
  });

  it('resets partial data on malformed messages, stale or regressing timestamps and manual reset, then reacquires', () => {
    const msg = parts(1, 0, 1, 0, 4);
    for (const bad of [Uint8Array.of(0xf1), packet(0xff), Uint8Array.of(0xf1, 0x30, 0)]) {
      const reader = new MtcReader();
      read(msg.slice(0, 3), reader);
      reader.push(bad, 26);
      expect(read(msg.slice(3), reader, 30)).toEqual([]);
    }
    for (const start of [10, 300, NaN]) {
      const reader = new MtcReader();
      read(msg.slice(0, 3), reader);
      expect(read(msg.slice(3), reader, start)).toEqual([]);
      expect(read(msg, reader, 500)).toHaveLength(1);
    }
    const reader = new MtcReader();
    read(msg.slice(0, 3), reader);
    reader.reset();
    expect(read(msg.slice(3), reader, 30)).toEqual([]);
    expect(msg.map((v, i) => reader.push(packet(v), i * 40))).toEqual(Array(8).fill(undefined));
  });
});

describe('Timecode playback', () => {
  it('uses the last confirmed position across signal loss and respects the bounds of the show', () => {
    const chase = new MidiChase(3600, 7);
    const send = (s: number, now: number) =>
      parts(3, 1, 0, s, 1).forEach((v, i) => chase.receive(packet(v), now + i * 10));
    expect(chase.label(0, 30)).toBe('MTC waiting');
    expect(chase.position(30)).toBe(7);
    send(14, 100);
    expect(chase.position(30)).toBeCloseTo(14.1);
    expect(chase.label(200, 30)).toBe('MTC 30');
    expect(chase.label(500, 30)).toBe('MTC stopped');
    expect(chase.position(30)).toBeCloseTo(14.1);
    send(37, 700);
    expect(chase.label(800, 30)).toBe('MTC end');
    expect(chase.position(30)).toBe(30);
    parts(1, 0, 59, 40, 0).forEach((v, i) => chase.receive(packet(v), 900 + i * 10));
    expect(chase.label(1000, 30)).toBe('MTC pre-roll');
    expect(chase.position(30)).toBe(0);
  });
});

const locate = (rate: number, h: number, m: number, s: number, f: number, id = 0x7f) =>
  Uint8Array.of(0xf0, 0x7f, id, 0x01, 0x01, (rate << 5) | h, m, s, f, 0xf7);

describe('MTC full-frame locate', () => {
  it.each([
    [0, 24],
    [1, 25],
    [3, 30],
  ])('returns the encoded label exactly without advancing two frames at rate %i', (type, fps) => {
    const reader = new MtcReader();
    expect(reader.push(locate(type, 1, 2, 3, 4), 100)).toEqual({
      rate: String(fps),
      seconds: 3723 + 4 / fps,
    });
    expect(reader.push(locate(type, 23, 59, 59, fps - 1), 120)?.seconds).toBeCloseTo(86400 - 1 / fps, 8);
    expect(reader.push(locate(type, 0, 0, 0, 0), 130)?.seconds).toBe(0);
  });
  it('handles 29.97 drop-frame boundaries without accepting skipped labels', () => {
    const reader = new MtcReader();
    const df = (h: number, m: number, s: number, f: number) => reader.push(locate(2, h, m, s, f), 80);
    expect(df(0, 1, 0, 0)).toBeUndefined();
    expect(df(0, 1, 0, 1)).toBeUndefined();
    expect(df(0, 1, 0, 2)).toEqual({ seconds: (1800 * 1001) / 30000, rate: '29.97 DF' });
    expect(df(0, 10, 0, 0)?.seconds).toBe((17982 * 1001) / 30000);
    expect(df(1, 0, 0, 0)?.seconds).toBe((107892 * 1001) / 30000);
    expect(df(23, 59, 59, 29)?.seconds).toBe((2589407 * 1001) / 30000);
  });
  it('discards partial quarter-frame cycles only for an addressed locate and can reacquire afterward', () => {
    const reader = new MtcReader(9);
    const msg = parts(1, 0, 0, 12, 2);
    read(msg.slice(0, 4), reader);
    expect(reader.push(locate(0, 0, 0, 51, 0, 8), 35)).toBeUndefined();
    expect(read(msg.slice(4), reader, 40)).toEqual([{ rate: '25', seconds: 12.16 }]);
    read(msg.slice(0, 4), reader, 100);
    expect(reader.push(locate(0, 0, 0, 51, 0, 9), 135)).toEqual({ rate: '24', seconds: 51 });
    expect(read(msg.slice(4), reader, 140)).toEqual([]);
    expect(read(msg, reader, 220)).toEqual([{ rate: '25', seconds: 12.16 }]);
    expect(reader.push(locate(3, 0, 0, 42, 0), 300)).toEqual({ rate: '30', seconds: 42 });
    expect(new MtcReader().push(locate(0, 0, 0, 51, 0, 9), 0)).toBeUndefined();
    expect(new MtcReader(null).push(locate(0, 0, 0, 51, 0), 0)).toBeUndefined();
  });
  it('refuses bad address, length, framing, time fields and timestamps', () => {
    const reader = new MtcReader();
    const msg = locate(0, 1, 0, 0, 0);
    for (const id of [-1, 0.5, 128, NaN]) expect(() => new MtcReader(id)).toThrow(/device ID/);
    for (const data of [
      msg.slice(0, -1),
      Uint8Array.of(...msg, 0xf7),
      msg.with(0, 0xf1),
      msg.with(1, 0x7e),
      msg.with(2, 128),
      msg.with(3, 2),
      msg.with(4, 2),
      msg.with(5, 0x80),
      msg.with(5, 24),
      msg.with(6, 60),
      msg.with(7, 60),
      msg.with(8, 24),
      msg.with(9, 0),
      locate(1, 0, 0, 0, 25),
      locate(2, 0, 0, 0, 30),
      locate(3, 0, 0, 0, 30),
    ])
      expect(reader.push(data, 1)).toBeUndefined();
    for (const time of [NaN, Infinity, -5]) expect(reader.push(msg, time)).toBeUndefined();
    read(parts(0, 1, 0, 0, 0).slice(0, 4), reader, 10);
    expect(reader.push(msg, 30)).toBeUndefined();
  });
  it('requires manual opt-in on the chase, holds a locate across silence, and resumes only on a complete cycle', () => {
    const msg = locate(1, 1, 0, 10, 5);
    const plain = new MidiChase(3600, 3);
    expect(plain.receive(msg, 0)).toBe(false);
    expect(plain.position(20)).toBe(3);
    const chase = new MidiChase(3600, 3, 127);
    expect(chase.receive(msg, 100)).toBe(true);
    expect(chase.label(5000, 20)).toBe('MTC locate 25');
    expect(chase.position(20)).toBeCloseTo(10.2);
    expect(chase.receive(locate(1, 1, 0, 20, 1), 99)).toBe(false);
    expect(chase.position(20)).toBeCloseTo(10.2);
    const cycle = parts(1, 1, 0, 10, 5);
    cycle.slice(0, 7).forEach((v, i) => expect(chase.receive(packet(v), 5100 + i * 10)).toBe(false));
    expect(chase.position(20)).toBeCloseTo(10.2);
    expect(chase.receive(packet(cycle[7]), 5170)).toBe(true);
    expect(chase.position(20)).toBeCloseTo(10.28);
    expect(chase.label(5180, 20)).toBe('MTC 25');
    expect(chase.label(5600, 20)).toBe('MTC stopped');
    expect(chase.receive(locate(1, 1, 0, 25, 0), 5700)).toBe(true);
    expect(chase.position(20)).toBe(20);
    expect(chase.receive(locate(1, 0, 59, 59, 0), 5800)).toBe(true);
    expect(chase.position(20)).toBe(0);
    expect(chase.label(5800, 20)).toBe('MTC pre-roll');
  });
});
