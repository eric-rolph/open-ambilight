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
