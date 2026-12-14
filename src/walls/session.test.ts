import { expect, it } from 'vitest';
import { Session } from './session';
import { effectsFor } from './playback';
import { demo, venue } from './music';

it('holds a live selection as the song continues and rejoins without changing the list', () => {
  const s = new Session(demo),
    old = structuredClone(s.score);
  s.modeTo('live', 5);
  expect(s.active(41).name).toBe('Dusk');
  s.go(41);
  expect(s.active(50)).toMatchObject({ name: 'Rise', time: 41 });
  s.take(4, 52, 6);
  expect(s.active(55)).toMatchObject({ name: 'Weightless', time: 52, slot: 6 });
  s.modeTo('script', 55);
  expect(s.active(55)).toEqual(s.score.scenes[2]);
  expect(s.score).toEqual(old);
  expect(s.canUndo).toBe(false);
});
it('records consecutive takes from a frozen list, then protects them across passes', () => {
  const s = new Session(demo);
  s.modeTo('record', 1);
  s.go(2);
  s.go(3);
  s.take(2, 4, 5);
  expect(s.score.scenes.slice(1, 4).map((c) => [c.name, c.time, c.pinned])).toEqual([
    ['Rise', 2, true],
    ['Open water', 3, true],
    ['Open water', 4, true],
  ]);
  expect(s.active(5).slot).toBe(5);
  s.modeTo('script', 5);
  s.modeTo('record', 5);
  expect(() => s.go(6)).toThrow(/pinned/);
  expect(s.restore(6)).toBe(4);
  expect(s.mode).toBe('script');
  expect(s.active(5).slot).toBe(0);
  s.restore(4, true);
  expect(s.active(5).slot).toBe(5);
});
it('collapses continuous gestures and invalidates redo on a new edit', () => {
  const s = new Session(demo);
  for (let mix = 90; mix > 20; mix--)
    s.change(
      0,
      () => {
        s.score.mix = mix;
      },
      'slider',
    );
  s.restore(4);
  expect(s.score.mix).toBe(100);
  expect(s.canUndo).toBe(false);
  s.change(5, () => {
    s.score.mask = 2;
  });
  expect(s.canRedo).toBe(false);
});
it('replaces only the laser layer and always recalls the original rig score', () => {
  const base = venue(demo).effects!;
  const cue = new Session(demo).active(31);
  const override = effectsFor(base, { ...cue, laser: 'wave' }, 40, 128);
  expect(override.filter((f) => f.kind === 'laser')).toMatchObject([
    { pattern: 'wave', start: cue.time, count: 2 },
  ]);
  expect(override.at(-1)!.duration).toBeCloseTo(40 - cue.time);
  expect(effectsFor(base, { ...cue, laser: 'off' }, 40, 128)).toEqual(base.filter((f) => f.kind !== 'laser'));
  expect(effectsFor(base, { ...cue, laser: 'score' }, 40, 128)).toBe(base);
});
