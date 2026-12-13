import { describe, it, expect } from 'vitest';
import { playerMap } from '../playerMap';
import { arrangeMap } from '../motif';
import { PLAYER_AUDIO_BINS as width, PLAYER_AUDIO_HZ as hz } from '../playerAudioSpectrum';

function song(seconds: number, levels: (time: number) => [number, number, number]) {
  const bins = new Uint8Array(seconds * hz * width);
  for (let i = 0; i < seconds * hz; i++) {
    const [bass, mid, air] = levels(i / hz);
    bins[i * width + 1] = bass;
    bins[i * width + 9] = mid;
    bins[i * width + 76] = air;
  }
  return bins;
}

describe('player file music map', () => {
  it('preserves the saved grid and uses measured moments instead of an assumed beat boundary', () => {
    const bins = song(32, (t) => {
      const phase = t % 16;
      if (phase < 6) return [100, 230, 40];
      if (phase < 9.5) return [84, 230, 200 + (phase - 6) * 15];
      if (phase < 10.125) return [0, 0, 0];
      return [255, 203, 73];
    });
    const original = bins.slice();
    const raw = playerMap(bins, 32, 119.98, 0.1175);
    expect(raw).toMatchObject({ duration: 32, bpm: 119.98, offset: 0.1175 });
    expect(raw.profile).toBeUndefined();
    expect(raw.moments[0]).toMatchObject({ time: 0, scene: 'intro' });
    const drops = raw.moments.filter((m) => m.scene === 'drop');
    expect(drops.map((m) => m.time)).toEqual([10.125, 26.125]);
    for (const drop of drops) {
      const n = raw.moments.indexOf(drop);
      expect(raw.moments[n - 1].scene).toBe('suspense');
      expect(raw.moments[n - 2].scene).toBe('build');
      expect(raw.moments[n - 2].brightness).toBeGreaterThan(drop.brightness);
      expect(drop.bass).toBeGreaterThan(raw.moments[n - 1].bass);
    }
    expect(
      arrangeMap(raw)
        .moments.filter((m) => m.scene === 'finale')
        .map((m) => m.time),
    ).toEqual([26.125]);
    expect(raw).toEqual(playerMap(bins, 32, 119.98, 0.1175));
    expect(bins.every((b, i) => b === original[i])).toBe(true);
    for (const [i, m] of raw.moments.entries()) {
      expect(m.time).toBeGreaterThan(raw.moments[i - 1]?.time ?? -1);
      expect(m.time).toBeLessThan(raw.duration);
      expect(m.reason).not.toMatch(/melod|pitch|note/i);
      for (const v of [m.confidence, m.bass, m.energy, m.brightness]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('does not call a count-in, silence, lone accent or steady beat a drop', () => {
    const cases = [
      song(32, () => [0, 0, 0]),
      song(32, (t) => (t < 8 ? [0, 0, 0] : [255, 225, 150])),
      song(32, (t) => (t % 0.5 < 0.125 ? [248, 225, 171] : [36, 210, 30])),
      song(32, (t) => (t < 7.5 ? [127, 202, t * 32] : t >= 8 && t < 8.1 ? [255, 241, 211] : [0, 0, 0])),
    ];
    for (const bins of cases) {
      const map = playerMap(bins, 32, 120, 0);
      expect(map.moments.some((m) => m.scene === 'drop' || m.scene === 'suspense')).toBe(false);
    }
  });

  it('handles long recordings with a bounded number of ordered moments', () => {
    const bins = new Uint8Array(width * hz * 7200);
    bins.fill(232, bins.length / 3, (bins.length * 2) / 3);
    const map = playerMap(bins, 7200, 240, 0);
    expect(map.moments.length).toBeGreaterThan(1);
    expect(map.moments.length).toBeLessThanOrEqual(90);
    expect(map.moments.every((m, i) => m.time > (map.moments[i - 1]?.time ?? -1))).toBe(true);
  });

  it('rejects malformed recording lengths and grids', () => {
    const valid = song(2, () => [0, 0, 0]);
    expect(() => playerMap(valid.subarray(1), 2, 120, 0)).toThrow();
    expect(() => playerMap(valid, 80, 120, 0)).toThrow();
    expect(() => playerMap(valid, 2, NaN, 0)).toThrow();
    expect(() => playerMap(valid, 2, 120, -1)).toThrow();
  });
});
