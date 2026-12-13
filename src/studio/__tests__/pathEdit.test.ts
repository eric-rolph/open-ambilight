import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { createShow, makeLayer } from '../presets';
import { validateShow } from '../model';
import { makePath } from '../pathDirector';
import {
  pathTargets,
  capturedPathLayer,
  replacePath,
  readFocusFile,
  fitPath,
  editPathKey,
  removePathKey,
  insertPathKey,
  dragKeyTime,
  choosePathLayer,
} from '../pathEdit';
import { speedTrace, stageMap } from '../pathGraphics';
import { sampleFocusPath } from '../focusPath';
import { serializeTourShow } from '../tourShow';

function rig() {
  const s = createShow('arena'),
    where = { cue: 0, layer: 0 };
  const p = makePath('arc', { venue: s.venue, bpm: s.bpm, duration: 10 });
  return { s, p, where };
}
describe('Editable performer blocking', () => {
  it('preserves original data and reads the path back from a show and a standalone JSON file', () => {
    const { s, p, where } = rig();
    const d = replacePath(s, where, p);
    const restored = validateShow(JSON.parse(serializeTourShow(d)));
    expect(restored.cues[0].layers[0].focusPath).toEqual(p);
    expect(s.cues[0].layers[0].focusPath).toBeUndefined();
    expect(d.cues[0].layers[1]).toBe(s.cues[0].layers[1]);
    expect(replacePath(d, where, undefined)).toEqual(s);
    expect(readFocusFile(JSON.stringify({ format: 'open-ambilight/focus-path/1', path: p }))).toEqual(p);
    for (const text of [
      '{}',
      'invalid',
      JSON.stringify({ format: 'open-ambilight/focus-path/1', path: { ...p, live: true } }),
      ' '.repeat(131073),
    ])
      expect(() => readFocusFile(text)).toThrow();
  });
  it('adjusts non-uniform key timing without moving adjacent marks or changing curve styles', () => {
    const { p } = rig();
    const { index, path } = insertPathKey(p, 1.6);
    expect(path.keys[index]).toMatchObject(sampleFocusPath(p, 1.6));
    expect(removePathKey(path, index)).toEqual(p);
    const q = editPathKey(path, index, { curve: 'hold', time: 2.1 });
    expect(fitPath(q, 20).keys[index]).toMatchObject({ time: 4.2, curve: 'hold' });
    expect(q.keys[index + 1]).toEqual(p.keys[1]);
    expect(dragKeyTime(q, 0, 2)).toBe(0);
    expect(dragKeyTime(q, index, 20)).toBeLessThan(p.keys[1].time);
    expect(removePathKey(q, 0).keys[0].time).toBe(0);
    expect(() => insertPathKey(q, 2.101)).toThrow();
    expect(() => editPathKey(p, 0, { y: -0.1 })).toThrow();
    expect(() => fitPath(q, 0.01)).toThrow();
  });
  it('reports pinned and overlapping heads and preserves the house preview boundary', () => {
    const { s, p, where } = rig();
    const heads = pathTargets(s, where).heads;
    expect(heads.length).toBe(12);
    s.cues[0].focus[heads[1].id] = { pan: 1, tilt: 2 };
    s.cues[0].layers.unshift(makeLayer({ focusPath: p, mask: [heads[0].id] }));
    const usable = pathTargets(s, { cue: 0, layer: 1 });
    expect(usable.pinned).toEqual([heads[1]]);
    expect(usable.covered).toBe(1);
    expect(usable.available).toHaveLength(10);
    s.cues[0].layers[1].movement = 'canopy';
    expect(() => replacePath(s, { cue: 0, layer: 1 }, p)).toThrow(/audience/i);
    expect(choosePathLayer(s, 0)).toBe(0);
  });
  it('plays an assigned recording with the existing light levels, colors and unaffected heads', () => {
    const { s, p, where } = rig();
    const ids = pathTargets(s, where)
      .heads.slice(0, 2)
      .map((f) => f.id);
    const d = capturedPathLayer(s, 0, { path: p, ids });
    expect(d.cues[0].layers.at(-1)?.mask).toEqual(ids);
    expect(() => capturedPathLayer(s, 0, { path: p, ids: ['lost'] })).toThrow();
    const frame = (show: typeof s) => {
      const engine = new ShowEngine();
      engine.prepare(show.fixtures);
      return engine.render({
        show,
        cue: show.cues[0],
        mix: 1,
        time: 2,
        blackout: false,
        audio: EMPTY_AUDIO_ANALYSIS,
      });
    };
    const before = frame(s),
      after = frame(validateShow(d));
    expect(after.rgb).toEqual(before.rgb);
    const take = { cue: 0, layer: d.cues[0].layers.length - 1 };
    for (const path of [{ ...p, active: false }, undefined]) {
      const muted = frame(validateShow(replacePath(d, take, path)));
      expect(muted.aim).toEqual(before.aim);
      expect(muted.rgb).toEqual(before.rgb);
    }
    for (const [id, aim] of before.aim) {
      if (ids.includes(id)) expect(after.aim.get(id)).not.toEqual(aim);
      else expect(after.aim.get(id)).toEqual(aim);
    }
  });
  it('converts dragged points in both projections and measures actual distance in metres', () => {
    const { s, p } = rig();
    for (const view of ['plan', 'front'] as const) {
      const shape = stageMap(420, 234, s.venue, view);
      const k = p.keys[0];
      const [x, y] = shape.project(k);
      const pos = shape.read(x, y);
      expect(pos.x).toBeCloseTo(k.x, 3);
      if ('y' in pos) expect(pos.y).toBeCloseTo(k.y, 3);
      else expect(pos.depth).toBeCloseTo(k.depth, 3);
    }
    const path = { ...p, keys: [{ ...p.keys[0], curve: 'linear' as const }, p.keys.at(-1)!] };
    expect(speedTrace(path, s.venue).peak).toBeCloseTo((s.venue.width * 0.7) / 10, 5);
  });
});
