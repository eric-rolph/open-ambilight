import { describe, expect, it } from 'vitest';
import { checkedPreview, sketch } from '../idnPreview';

describe('IDN graphic monitor', () => {
  it('round trips an illustration and accepts an empty link', () => {
    const sample = sketch();
    expect(checkedPreview(JSON.parse(JSON.stringify(sample)))).toEqual(sample);
    expect(checkedPreview({ ...sample, port: null, ageMs: null, frame: null }).frame).toBeNull();
  });

  it('requires a fresh complete frame, an exact peer and a single channel', () => {
    for (const bad of [{ ageMs: 501 }, { channel: 64 }, { group: 16 }, { peer: '127.0.0.256' },
      { port: null }, { peer: '127.0.0.01' }, { gaps: -1 }, { received: 1.25 }, { frame: null }]) {
      expect(() => checkedPreview({ ...sketch(), ...bad })).toThrow();
    }
  });

  it('bounds imported graphics before drawing on the canvas', () => {
    const p = sketch();
    for (const bad of [{ samples: 3 }, { samples: 8193 }, { timestampUs: 2 ** 32 },
      { segments: [[0, 0, 0, 0, 256, 0, 0]] }, { segments: [[-32769, 0, 0, 0, 0, 0, 0]] },
      { segments: [[0, 0]] }, { samples: 2000, segments: Array(1501).fill(p.frame!.segments[0]) }]) {
      expect(() => checkedPreview({ ...p, frame: { ...p.frame, ...bad } })).toThrow();
    }
  });
});
