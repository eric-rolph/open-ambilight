import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { exportBundle, importBundle, parseBundle } from '../bundle';
import { ShowEngine } from '../engine';
import { makeExecutor } from '../executorDesign';
import { inactiveReclaim, PlaybackRack, TakeRecorder } from '../executorRuntime';
import { remapTake, type ClaimTarget, type Executor, type ExecutorFrame } from '../executors';
import { mergeRig, validateShow } from '../model';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { applyTour } from '../tourShow';

const move = <T extends number | string | null>(value: T) =>
  ({ value, kind: 'move', owner: 'operator' }) as const;
function rig(h = 'h', b = 'b') {
  const s = createShow('blank');
  const mode = touringModes().find(m => m.catalog === 'rivale-42')!;
  s.fixtures = autoPatch([
    { ...applyPersonality(fixture('moving_head', 'truss'), mode, true), id: h, name: 'Profile' },
    fixture('strip', 'truss', 0.25, 0.25, 0.5, { id: b, name: 'Border', ledCount: 4 }),
  ]);
  s.levels.truss = s.master = 1;
  s.cues = [0, 2, 4].map((time, i) => ({ ...s.cues[0], id: 'q' + i, time, fade: 0,
    layers: [makeLayer({ target: 'all', level: 0 })], focus: {} }));
  s.duration = 6;
  s.bpm = 120;
  return s;
}
function setup() {
  const s = rig();
  const slot = (n: number): Executor => ({
    ...makeExecutor(n, s.cues), attack: 0, release: 0, trackingPriority: 50,
  });
  const a = slot(1), b = slot(2);
  s.executors = [a, b];
  a.steps[0].tracking = {
    h: { pan: move(-18), tilt: move(6), zoom: move(10), gobo: move('dots'), indexedGobo: move('rivale-42:2@reverse33') },
    b: { level: move(1), color: move('#ff0000'), 'cell:2:color': move('#00ff00'), 'cell:2:level': move(0.25) },
  };
  a.steps[2].tracking = { h: { pan: move(null) }, b: { 'cell:2:color': move(null) } };
  b.steps[0].tracking = {
    h: { pan: move(45), tilt: move(11), zoom: move(20), gobo: move('bars'), indexedGobo: move('rivale-42:1') },
    b: { color: move('#0000ff'), level: move(0.8) },
  };
  const engine = new ShowEngine();
  engine.prepare(s.fixtures);
  const rack = new PlaybackRack(() => s.fixtures);
  function view(executors: ExecutorFrame[]) {
    const frame = engine.render({ show: s, cue: s.cues[0], time: 1, mix: 1, audio, executors, blackout: false });
    return { pose: { ...frame.aim.get('h') }, strip: Array.from(frame.rgb.get('b')!) };
  }
  const at = (t: number) => view(rack.advance(t, s.bpm));
  const take = (target: ClaimTarget, time = 1) => rack.change(a, 'reclaim', time, s.bpm, undefined, target);
  return { s, a, b, rack, view, at, take };
}

describe('selective live Assert', () => {
  it('reports a recorded Assert outside an active span, including same-time GO and release order', () => {
    const { s, a } = setup();
    const go = { at: 0, executor: a.id, action: 'go' } as const;
    const pick = { ...go, action: 'reclaim', target: { fixture: 'h', attr: 'pan' } } as const;
    expect(inactiveReclaim({ ...s, take: [pick, go] })).toBe(pick);
    expect(inactiveReclaim({ ...s, take: [go, pick] })).toBeUndefined();
    expect(inactiveReclaim({ ...s, take: [go, go, go, pick] })).toBe(pick);
    expect(inactiveReclaim({ ...s, take: [go, { ...go, action: 'off' }, pick] })).toBe(pick);
  });
  it('reclaims each axis and optical lane separately on carried values without a GO', () => {
    const { s, a, b, rack, at, take, view } = setup();
    rack.change(a, 'go', 0, s.bpm);
    rack.change(b, 'go', 0.1, s.bpm);
    rack.change(a, 'go', 0.2, s.bpm);
    const before = rack.sample(0.3, s.bpm);
    const expected = { pan: 45, tilt: 11, zoom: 20, gobo: 'bars', indexedGobo: 'rivale-42:1' };
    expect(at(0.3).pose).toMatchObject(expected);
    for (const attr of ['pan', 'zoom', 'indexedGobo', 'gobo', 'tilt'] as const) {
      expect(take({ fixture: 'h', attr })).toBe(true);
      Object.assign(expected, { [attr]: a.steps[0].tracking!.h[attr]!.value });
      expect(at(1).pose).toMatchObject(expected);
      expect(at(1).strip.slice(0, 6)).toEqual([0, 0, 204, 0, 0, 204]);
    }
    expect(rack.status(a, 1, s.bpm).step).toBe(1);
    expect(view(before).pose.pan).toBe(45);
    rack.change(a, 'go', 2, s.bpm);
    expect(take({ fixture: 'h', attr: 'pan' }, 2)).toBe(false);
    expect(at(2).pose).toMatchObject({ pan: 45, tilt: 6, zoom: 10 });
    rack.change(a, 'off', 3, s.bpm);
    expect(take({ fixture: 'h', attr: 'all' }, 3)).toBe(false);
    expect(at(3).pose).toMatchObject({ pan: 45, tilt: 11, zoom: 20 });
  });

  it('separates cell level, color and fixture claims, including blanket release and global Assert', () => {
    const { s, a, b, rack, at, take } = setup();
    rack.change(a, 'go', 0, s.bpm);
    rack.change(b, 'go', 0.1, s.bpm);
    expect(take({ fixture: 'b', attr: 'cell:2:color' })).toBe(true);
    expect(at(1).strip.slice(0, 6)).toEqual([0, 0, 204, 0, 204, 0]);
    take({ fixture: 'b', attr: 'cell:2:level' });
    expect(at(1).strip.slice(0, 6)).toEqual([0, 0, 204, 0, 64, 0]);
    take({ fixture: 'b', attr: 'all' });
    expect(at(1).strip.slice(0, 6)).toEqual([255, 0, 0, 0, 64, 0]);
    expect(at(1).pose.pan).toBe(45);
    rack.change(a, 'go', 1.5, s.bpm);
    rack.change(b, 'assert', 1.6, s.bpm);
    rack.change(a, 'go', 2, s.bpm);
    expect(take({ fixture: 'b', attr: 'cell:2:color' }, 2)).toBe(false);
    expect(at(2).strip.slice(0, 6)).toEqual([0, 0, 204, 0, 0, 204]);
    rack.change(a, 'assert', 2.1, s.bpm);
    expect(at(2.1).strip.slice(0, 6)).toEqual([255, 0, 0, 64, 0, 0]);
  });

  it('preserves stronger priority, repeated same-time ordering, seek and loop boundaries', () => {
    const { s, a, b, rack, view } = setup();
    a.mode = 'loop';
    const rec = new TakeRecorder(0);
    rec.append(0, a, 'go');
    rec.append(0, b, 'go');
    rec.append(0.3, a, 'reclaim', undefined, { fixture: 'h', attr: 'pan' });
    rec.append(0.3, b, 'reclaim', undefined, { fixture: 'h', attr: 'pan' });
    rec.append(0.3, a, 'reclaim', undefined, { fixture: 'h', attr: 'zoom' });
    rec.append(0.3, a, 'reclaim', undefined, { fixture: 'b', attr: 'cell:2:level' });
    s.take = rec.events;
    const saved = validateShow(JSON.parse(JSON.stringify(s)));
    const read = (t: number) => view(rack.read(saved, t));
    expect(read(0.6).pose).toMatchObject({ pan: 45, tilt: 11, zoom: 10 });
    expect(read(0.6).strip[5]).toBe(64);
    expect(read(1.5).pose.pan).toBe(-18);
    expect(read(0.2).pose.zoom).toBe(20);
    expect(read(0.3).pose.zoom).toBe(10);
    saved.executors = saved.executors!.map((x) => x.slot === 2 ? { ...x, priorityClass: 'high' } : x);
    expect(read(0.6).pose.zoom).toBe(20);
  });

  it('remaps take targets with the playback bank, rig and tour and never widens missing fixtures', () => {
    const { s, a } = setup();
    s.take = [{ at: 0, executor: a.id, action: 'go' },
      { at: 1, executor: a.id, action: 'reclaim', target: { fixture: 'h', attr: 'zoom' } }];
    const dest = rig('x', 'y');
    const bank = parseBundle(exportBundle(s, 'playbacks'));
    const target = { fixture: 'x', attr: 'zoom' };
    expect(importBundle(dest, bank).take![1].target).toEqual(target);
    expect(importBundle(s, parseBundle(exportBundle(dest, 'rig'))).take![1].target).toEqual(target);
    expect(applyTour(s, dest, { mode: 'identity', roles: {}, pins: { h: ['x'], b: ['y'] } }).show.take![1].target).toEqual(target);
    expect(mergeRig(s, [s.fixtures[1]]).take).toEqual([s.take[0]]);
    expect(remapTake(s.take, () => ['x', 'z']).map(e => e.target?.fixture)).toEqual([undefined, 'x', 'z']);
    expect(s.take[1].target!.fixture).toBe('h');
    for (const bad of [undefined, {}, { ...target, fixture: 'h', attr: 'cell:3:level' },
      { fixture: 'b', attr: 'pan' }, { fixture: 'h', attr: 'pan', extra: true }, target])
      expect(() => validateShow({ ...s, take: [{ ...s.take![1], target: bad as ClaimTarget }] })).toThrow(/Assert/);
    expect(() => validateShow({ ...s, take: [{ ...s.take![1], action: 'assert' }] })).toThrow();
  });
});
