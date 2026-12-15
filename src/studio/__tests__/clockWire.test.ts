import { describe, expect, it } from 'vitest';
import { MtcReader } from '../mtc';
import { MidiChase } from '../chase';
import { parseArtClock } from '../artTimeCode';
import { mtcTrack, playerClock, supported, timePackets } from '../clockWire';
import { ltcWav, ltcWord, inspectLtc } from '../ltc';
import { fps, framesPerDay, rates, formatCode } from '../timecode';

describe('clock exchange', () => {
  it('includes targeted user bits without triggering a locate or resetting partial quarter frames', () => {
    const track = mtcTrack('25', 0, 2, 42, '1234ABCD');
    expect([...track.slice(34, 51)]).toEqual([0, 240, 14, 127, 42, 1, 2, 1, 2, 3, 4, 10, 11, 12, 13, 0, 247]);
    const groups = Uint8Array.of(240, ...track.slice(37, 51));
    const chase = new MidiChase(0, 3, 42);
    const pieces = timePackets('25', 0, 42, 0).quarter;
    pieces.slice(0, 4).forEach((msg, i) => chase.receive(msg, i * 10));
    expect(chase.receive(groups, 34)).toBe(false);
    expect(chase.position(50)).toBe(3);
    expect(chase.userBits).toContain('1234ABCD');
    pieces.slice(4).forEach((msg, i) => chase.receive(msg, 40 + i * 10));
    expect(chase.position(50)).toBeCloseTo(2 / 25);
    for (const id of [undefined, 13]) {
      const other = new MidiChase(0, 3, id);
      other.receive(groups, 100);
      expect(other.userBits).toBe('');
    }
    expect(() => mtcTrack('25', 0, 2, 42, 'notvalid')).toThrow();
  });
  it.each(supported)('%s uses SMF system common escapes and a real SMPTE clock across midnight', (rate) => {
    const start = framesPerDay(rate) - 2;
    const track = mtcTrack(rate, start, 3, 25);
    expect([...track.slice(0, 18)]).toEqual([
      77,
      84,
      104,
      100,
      0,
      0,
      0,
      6,
      0,
      0,
      0,
      1,
      rate === '29.97df' ? 227 : 256 - Number(rate),
      4,
      77,
      84,
      114,
      107,
    ]);
    expect(new DataView(track.buffer).getUint32(18)).toBe(track.length - 22);
    expect([...track.slice(22, 28)]).toEqual([0, 240, 9, 127, 25, 1]);
    const reader = new MtcReader(25);
    const locate = Uint8Array.of(240, ...track.slice(25, 34));
    expect(reader.push(locate, 0)?.seconds).toBeCloseTo(start / fps(rate));
    for (let i = 0; i < 16; i++) {
      const k = 34 + 5 * i;
      expect([...track.slice(k, k + 4)]).toEqual([Number(i > 0), 247, 2, 241]);
      const pos = reader.push(track.slice(k + 3, k + 5), i * 10);
      if (i % 8 === 7) expect(pos?.seconds).toBeCloseTo((i === 7 ? 0 : 2) / fps(rate));
      else expect(pos).toBeUndefined();
    }
    expect([...track.slice(-4)]).toEqual([1, 255, 47, 0]);
    const file = playerClock(rate, start, '127.0.0.3', '127.0.0.2', 255);
    expect(parseArtClock(JSON.stringify(file)).start).toBe(formatCode(start, rate));
  });
  it.each(supported)('%s reverse ends on the encoded boundary and reports chase across midnight', (rate) => {
    const late = framesPerDay(rate) - 10;
    const chase = new MidiChase(late / fps(rate), 0);
    for (const [cycle, frame] of [2, 0, framesPerDay(rate) - 2].entries()) {
      const reverse = timePackets(rate, frame, 0, 0).quarter.reverse();
      reverse.forEach((msg, i) => expect(chase.receive(msg, cycle * 80 + i * 10)).toBe(i === 7));
      expect(chase.position(12)).toBeCloseTo((12 - 2 * cycle) / fps(rate), 6);
      expect(chase.label(cycle * 80 + 71, 12)).toContain('MTC reverse');
    }
    const normal = timePackets(rate, 2, 0, 0).quarter;
    normal.forEach((msg, i) => chase.receive(msg, 240 + i * 10));
    expect(chase.position(12)).toBeCloseTo(14 / fps(rate), 6);
    expect(chase.label(320, 12)).not.toContain('reverse');
  });
  it('rejects stale reverse data and handles a reverse drop-frame minute exactly', () => {
    const cycle = timePackets('29.97df', 1800, 0, 0).quarter.reverse();
    const reader = new MtcReader();
    expect(cycle.map((msg, i) => reader.push(msg, i * 40)).every((x) => x === undefined)).toBe(true);
    expect(cycle.map((msg, i) => reader.push(msg, 400 + i * 9))[7]?.seconds).toBe((1800 * 1001) / 30000);
    expect(cycle.map((msg, i) => reader.push(msg, 500 + i * 9))[7]?.seconds).toBe((1800 * 1001) / 30000);
  });
  it.each(['23.976', '29.97'] as const)('rejects implicit conversion of %s', (r) => {
    expect(() => mtcTrack(r, 0, 24, 127)).toThrow();
    expect(() => playerClock(r, 0, '127.0.0.3', '127.0.0.2', 0)).toThrow();
  });
  it.each(rates)('retains the eight LTC binary groups with valid parity for %s', async (rate) => {
    const word = ltcWord(23, rate, '1234CDef');
    expect(word.reduce((a, b) => a ^ b)).toBe(0);
    expect([...word.slice(4, 8)]).toEqual([1, 0, 0, 0]);
    expect([...word.slice(52, 56)]).toEqual([0, 1, 1, 1]);
    const report = await inspectLtc(ltcWav(23, 12, rate, 96000, '1234CDef'), rate);
    expect(report).toMatchObject({
      first: { groups: '1234CDEF' },
      last: { groups: '1234CDEF' },
      groupChanges: 0,
      breaks: 0,
      count: 12,
    });
    expect(() => ltcWord(23, rate, 'ZZZZZZZZ')).toThrow();
  });
});
