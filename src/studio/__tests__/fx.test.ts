import { cameraAngles, cameraFor } from '../gpu/camera';
import { it, expect, describe } from 'vitest';
import { fitToTrack, validateShow } from '../model';
import { createShow } from '../presets';
import { buildPlan, planContext } from '../showPlan';
import { activeRoles, demoMap, initialDirection, musicScore, stageMap } from '../score';
import { fxKinds, fxLevel, makeFx, retimeFx, validateEffects, type EffectKind } from '../fx';
import { scoreFx, fxStyles, type FxStyle } from '../fxScore';
const first = { cue: 0, layer: 0, fixture: -1 };
function festival() {
  const s = createShow('amphitheatre');
  const map = demoMap(s.duration, s.bpm),
    roles = activeRoles(s.fixtures);
  s.cues = stageMap(map, musicScore('prism', 0, s.bpm, map.moments, roles), initialDirection, roles);
  return { s, map };
}
describe('Visual effects track', () => {
  it('places FX centers at the projected cursor pixel in every preset camera', () => {
    const { venue } = createShow('amphitheatre');
    for (const view of cameraAngles) {
      const cam = cameraFor(venue, view, 1079, 500);
      for (const [x, y, z] of [
        [0.5, 0.5, 0.5],
        [0.96, 0.88, 0.09],
        [0.12, 0.25, 0.88],
      ]) {
        const point = cam.project(x, y, z),
          expected = cam.onDepth(point.x, point.y, z);
        expect(expected?.x).toBeCloseTo(x, 6);
        expect(expected?.y).toBeCloseTo(y, 6);
      }
    }
  });
  it('keeps original studios playable and does not require devices', () => {
    const s = createShow('blank');
    expect(validateShow(s)).toBe(s);
    for (const key of Object.keys(fxKinds) as EffectKind[]) {
      s.effects = [makeFx(key, 0, s.duration, s.bpm)];
      expect(validateShow(s)).toBe(s);
      expect(s.fixtures).toEqual([]);
    }
  });
  it('excludes the end, honors fades and mute, rescales cleanly on trim', () => {
    const c = makeFx('laser', 3, 10, 120, 5);
    Object.assign(c, { fadeIn: 1, fadeOut: 2, intensity: 0.6 });
    expect([2, 3, 3.5, 4, 6, 7, 8].map((t) => fxLevel(c, t))).toEqual([0, 0, 0.3, 0.6, 0.6, 0.3, 0]);
    retimeFx(c, 5, 1.5);
    expect(c.fadeIn).toBe(0.5);
    expect(c.fadeOut).toBe(1);
    expect(fxLevel(c, 5.5)).toBe(0.6);
    c.enabled = false;
    expect(fxLevel(c, 5.5)).toBe(0);
  });
  it('checks imported clips including IDs, bounds and visible parameters', () => {
    const c = makeFx('flame', 1, 20, 120);
    for (const invalid of [
      { start: -1 },
      { duration: 0 },
      { duration: 20 },
      { intensity: 2 },
      { volume: NaN },
      { x: null },
      { depth: -0.1 },
      { y: 1.1 },
      { enabled: 1 },
      { speed: 5 },
      { count: 0 },
      { count: 2.4 },
      { seed: 65536 },
      { kind: '__proto__' },
      { color: 'red' },
      { name: '\n' },
      { pattern: 'strange' },
      { fadeIn: 1, fadeOut: 1 },
    ])
      expect(() => validateEffects([Object.assign({ ...c }, invalid)], 20)).toThrow();
    expect(() => validateEffects([c, c], 20)).toThrow();
  });
  it('leaves the silence before drops and starts the hit at the mapped downbeat', () => {
    const { s, map } = festival();
    for (const key of Object.keys(fxStyles) as FxStyle[]) {
      const clips = scoreFx(s, key, map);
      expect(clips.length).toBeGreaterThan(4);
      for (const m of map.moments) {
        if (m.scene === 'suspense') expect(clips.every((c) => fxLevel(c, m.time + 0.001) === 0)).toBe(true);
        if (m.scene === 'drop' || m.scene === 'finale')
          expect(clips.some((c) => c.start === m.time)).toBe(true);
      }
      validateEffects(clips, s.duration);
    }
  });
  it('uses the map only when aligned and replays the visual design after export', () => {
    const { s, map } = festival();
    const clips = scoreFx(s, 'festival', map);
    map.moments[0].scene = 'drop';
    expect(scoreFx(s, 'festival', map)[0].kind).toBe('jet');
    map.moments[0].time = 1;
    const next = scoreFx(s, 'festival', map);
    const visual = (row: typeof clips) => row.map((c) => ({ ...c, id: '' }));
    expect(visual(next)).toEqual(visual(scoreFx(s, 'festival')));
    expect(next[0].kind).toBe('haze');
    s.effects = clips;
    expect(validateShow(JSON.parse(JSON.stringify(s))).effects).toEqual(clips);
  });
  it('scales all timestamps and fades for a new track', () => {
    const { s } = festival();
    const old = scoreFx(s, 'festival');
    s.effects = old;
    fitToTrack(s, s.duration * 0.5);
    for (const [i, c] of s.effects.entries())
      for (const k of ['start', 'duration', 'fadeIn', 'fadeOut'] as const)
        expect(c[k]).toBeCloseTo(old[i][k] * 0.5);
    validateShow(s);
  });
  it('translates the reviewed local model recipe to a real teal fan and preserves hardware frames', () => {
    const { s, map } = festival();
    const show = buildPlan(
      s,
      first,
      'fx add laser drop 4\nfx last intensity 65%\nfx last color teal\nfx last pattern fan',
      map,
    );
    const clip = show.show.effects![0];
    expect(clip).toMatchObject({
      kind: 'laser',
      start: map.moments.find((m) => m.scene === 'drop')!.time,
      duration: 4,
      intensity: 0.65,
      color: '#02d2bc',
      pattern: 'fan',
    });
    expect(show.show.fixtures).toEqual(s.fixtures);
    expect(show.show.cues).toEqual(s.cues);
    expect(show.changes.map((c) => c.type)).toEqual(['fx']);
    expect(s.effects).toBeUndefined();
    const context = planContext(show.show, first);
    expect(context).toContain('FX 1 laser');
    expect(context).not.toContain(clip.id);
  });
  it('round trips editable laser choreography without changing fixture cues', () => {
    const { s, map } = festival();
    const show = buildPlan(s, first, [
      'fx add laser drop 4', 'fx last pattern tunnel', 'fx last rays 16', 'fx last phrasing chase',
      'fx last spectrum 55%', 'fx last opening 43%', 'fx last incline 38%',
    ].join('\n'), map).show;
    expect(validateShow(JSON.parse(JSON.stringify(show))).effects?.[0]).toMatchObject({
      pattern: 'tunnel', rays: 16, phrasing: 'chase', spectrum: .55, opening: .43, incline: .38,
    });
    expect(show.cues).toEqual(s.cues);
    for (const bad of ['rays 2', 'rays 25', 'rays 3.5', 'phrasing unknown', 'spectrum 101%', 'incline -1%'])
      expect(() => buildPlan(show, first, 'fx last ' + bad)).toThrow();
    expect(() => buildPlan(s, first, 'fx add snow current 4\nfx last pattern braid')).toThrow();
  });
  it('supports multiple edits to generated clips, including timing and cut', () => {
    const { s } = festival();
    const plan = buildPlan(
      s,
      first,
      'fx score club\nfx add snow intro 12\nfx last fadein 1.2\nfx last count 4\nfx last x 40%\nfx last volume 22%\nfx last name Drift\nfx last duplicate 22\nfx last mute',
    );
    expect(plan.show.effects?.at(-1)).toMatchObject({
      start: 22,
      name: 'Drift',
      fadeIn: 1.2,
      count: 4,
      x: 0.4,
      volume: 0.22,
      enabled: false,
    });
    const result = buildPlan(plan.show, first, 'fx last remove');
    expect(result.show.effects?.at(-1)?.enabled).toBe(true);
    expect(buildPlan(result.show, first, 'fx clear').show.effects).toEqual([]);
  });
  it('rejects unsafe or nonsensical grammar without changing the show', () => {
    const s = createShow('strip120');
    for (const cmd of [
      'fx add firework 119 2',
      'fx add fog 0 0',
      'fx add __proto__ 1 2',
      'fx score auto',
      'fx add laser 1 1\nfx last intensity 200%',
      'fx add flame current 3\nfx last trigger',
      'fx add haze current 3\nfx last address 3',
    ]) {
      expect(() => buildPlan(s, first, cmd)).toThrow();
      expect(s.effects).toBeUndefined();
    }
  });
});
