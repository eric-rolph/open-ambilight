import { arcTargets, locateAccents } from '../arcPlan';
import { arcFallback } from '../arcMusic';
import { describe, it, expect } from 'vitest';
import {
  equalTreatment,
  layerTreatment,
  loadArc,
  writeArc,
  alterArc,
  setLocks,
  maxArcBytes,
} from '../arcPlan';
import { syncStudy } from '../syncDesk';
import { createStackDemo } from '../stackRecipes';
import { validateShow } from '../model';
const show = () => alterArc(syncStudy(createStackDemo('strip120')), [0, 1, 2], { palette: 'jade' });
const keep = { i: 0, j: 0, keep: true };

describe('Manual layer decisions inside Song arc', () => {
  it('ranks peaks across the entire song and reserves the strongest climax independently', () => {
    const s = show();
    for (const c of s.cues) {
      c.name = 'Passage';
      c.notes = 'Groove';
    }
    s.cues[2].notes = 'Drop';
    s.cues[3].notes = s.cues[5].notes = 'Climax';
    const meters = arcFallback(s);
    Object.assign(meters[2], { energy: 95, bass: 95, attacks: 95, rise: 85 });
    Object.assign(meters[3], { energy: 80, bass: 90, attacks: 80, rise: 70 });
    Object.assign(meters[5], { energy: 81, bass: 65, attacks: 70, rise: 30 });
    expect(arcTargets(s, meters, 3, 'strongest')).toEqual([2]);
    expect(locateAccents(s, meters, 'Save rainbow for the biggest climax. Strongest hit gold.')).toBe(
      'Save rainbow for cue 4. cue 3 gold.',
    );
    expect(locateAccents(setLocks(s, [2], true), meters, 'Loudest drop')).toBe('cue 3');
    s.cues.forEach((c) => (c.notes = 'Groove'));
    expect(() => locateAccents(s, meters, 'Strongest hit')).toThrow(/No drop/);
  });
  it('distinguishes color-only history steps while keeping untouched layers shared', () => {
    const s = show(),
      next = layerTreatment(s, [keep]);
    expect(s.cues[0].layers[0].keepColor).toBeUndefined();
    expect(equalTreatment(s.cues[0], next.cues[0])).toBe(false);
    expect(next.cues[1]).toBe(s.cues[1]);
    expect(next.cues[0].arc).toBe(s.cues[0].arc);
    expect(layerTreatment(next, [keep])).toBe(next);
    expect(layerTreatment(next, [{ ...keep, keep: false }])).toEqual(s);
  });
  it('restores explicit Follow arc on import and respects selections, locked cues and legacy files', () => {
    const s = show(),
      next = layerTreatment(s, [keep, { ...keep, i: 1 }]);
    const withPins = writeArc(next),
      without = writeArc(s);
    expect(loadArc(s, withPins, [0, 1])).toEqual(next);
    const partial = loadArc(next, without, [0]);
    expect(partial).toEqual(layerTreatment(s, [{ ...keep, i: 1 }]));
    const protectedShow = setLocks(next, [0], true);
    expect(loadArc(protectedShow, without, [0, 1])).toEqual(setLocks(layerTreatment(s, [keep]), [0], true));
    const old = JSON.parse(without);
    delete old.layerColors;
    expect(loadArc(next, JSON.stringify(old), [0, 1])).toBe(next);
  });
  it('rejects malformed or mismatched layer data atomically', () => {
    const s = show(),
      raw = writeArc(layerTreatment(s, [keep]));
    for (const bad of [[], null, [['missing', true]], [[s.cues[0].layers[0].id, 'false']]]) {
      const data = JSON.parse(raw);
      data.cues[0].layers = bad;
      expect(() => loadArc(s, JSON.stringify(data), [0])).toThrow(/layer IDs/);
      expect(s.cues[0].layers[0].keepColor).toBeUndefined();
    }
  });
  it('reopens 512 cues with 24 layers each and long Unicode identifiers', () => {
    const s = show(),
      a = s.cues[0];
    s.duration = 1024;
    s.cues = Array.from({ length: 512 }, (_, i) => ({
      ...a,
      id: String(i),
      time: 2 * i,
      layers: Array.from({ length: 24 }, (_, j) => ({ ...a.layers[0], id: '色'.repeat(124) + j })),
    }));
    validateShow(s);
    const ids = s.cues.map((_, i) => i);
    const next = layerTreatment(
      s,
      ids.map((i) => ({ ...keep, i })),
    );
    const raw = writeArc(next);
    expect(new TextEncoder().encode(raw).length).toBeLessThan(maxArcBytes);
    expect(loadArc(s, raw, ids).cues.every((c) => c.layers[0].keepColor)).toBe(true);
  });
});
