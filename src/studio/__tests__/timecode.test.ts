import { describe, it, expect } from 'vitest';
import { formatCode, fps, framesPerDay, parseCode, rates } from '../timecode';

const df = '29.97df';

describe('SMPTE label conversion', () => {
  it('distinguishes elapsed time from the nominal frame numbering', () => {
    expect(fps()).toBe(30);
    expect(rates.map(fps)).toEqual([24000 / 1001, 24, 25, 30000 / 1001, 30000 / 1001, 30]);
    expect(rates.map(framesPerDay)).toEqual([2073600, 2073600, 2160000, 2592000, 2589408, 2592000]);
    expect(parseCode('01:00:00:00', '23.976')).toBe(86400);
    expect(parseCode('01:00:00:00', '29.97')).toBe(108000);
    expect(parseCode('01:00:00;00', df)).toBe(107892);
  });
  it.each(rates)('%s rolls forward and backward over midnight', (rate) => {
    const end = framesPerDay(rate);
    expect(formatCode(end, rate)).toBe(formatCode(0, rate));
    expect(parseCode(formatCode(-1, rate), rate)).toBe(end - 1);
    expect(parseCode(formatCode(end * 3 + 32, rate), rate)).toBe(32);
    expect(() => parseCode('00:00:00' + (rate === df ? ';' : ':') + Math.round(fps(rate)), rate)).toThrow();
  });
  it('skips only the two nonexistent labels at each drop minute', () => {
    const examples = [
      [0, '00:00:00;00'],
      [1799, '00:00:59;29'],
      [1800, '00:01:00;02'],
      [3598, '00:02:00;02'],
      [17981, '00:09:59;29'],
      [17982, '00:10:00;00'],
      [107892, '01:00:00;00'],
      [2589407, '23:59:59;29'],
    ] as const;
    for (const [frame, code] of examples) {
      expect(parseCode(code, df)).toBe(frame);
      expect(formatCode(frame, df)).toBe(code);
    }
    let frame = 0;
    for (let m = 0; m < 24 * 60; m++) {
      const minute = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
      const code = minute + (m % 10 ? ':00;02' : ':00;00');
      expect(formatCode(frame, df)).toBe(code);
      expect(parseCode(code, df)).toBe(frame);
      frame += m % 10 ? 1798 : 1800;
    }
    expect(frame).toBe(framesPerDay(df));
  });
  it('rejects skipped, malformed and mismatched labels', () => {
    for (const bad of ['00:01:00;00', '23:59:00;01', '01:11:00;01', '00:10:00:00', '00:00:00;30'])
      expect(() => parseCode(bad, df)).toThrow();
    for (const bad of [
      '00:00:00;00',
      '00:00:60:00',
      '24:00:00:00',
      '00:60:00:00',
      '1:2:3:4',
      '-1:00:00:00',
      '00:00:00:00x',
    ])
      expect(() => parseCode(bad)).toThrow();
    for (const bad of [0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      expect(() => formatCode(bad)).toThrow();
    expect(() => fps('29.9' as '30')).toThrow();
  });
});
