import { describe, expect, it } from 'vitest';
import { parsePairingCode, frameSize } from './sharedGpu';

describe('Loopback texture bridge', () => {
  it('accepts only a local port and one opaque token', () => {
    const token = 'a-Z_'.repeat(8);
    expect(parsePairingCode(' 58120.' + token + ' ')).toEqual({ base: 'http://127.0.0.1:58120/v1/', token });
    for (const input of [
      '1023',
      '+1024',
      '65536',
      '01234',
      'x:1200',
      'https://example.org',
      'http://127.0.0.1:8010',
      '1234/..',
      '1234#',
    ]) {
      expect(() => parsePairingCode(input + '.' + token)).toThrow();
    }
    for (const bad of [token + '1', token.slice(1), token.slice(1) + '/', token + '\n/foo']) {
      expect(() => parsePairingCode('1024.' + bad)).toThrow();
    }
  });
  it('rejects invalid sizes before browser decoding', () => {
    const jpeg = Uint8Array.of(
      255,
      216,
      255,
      224,
      0,
      4,
      10,
      11,
      255,
      192,
      0,
      11,
      8,
      4,
      56,
      7,
      128,
      1,
      1,
      17,
      0,
      255,
      217,
    );
    expect(frameSize(jpeg, 1920)).toEqual({ width: 1920, height: 1080 });
    expect(() => frameSize(jpeg, 1024)).toThrow();
    expect(() => frameSize(jpeg.slice(0, 18), 4096)).toThrow();
    for (const [offset, value] of [
      [0, 0],
      [2, 0],
      [5, 1],
      [9, 194],
      [12, 10],
      [14, 57],
      [16, 129],
    ]) {
      const bad = jpeg.slice();
      bad[offset] = value;
      expect(() => frameSize(bad, 4096)).toThrow();
    }
  });
});
