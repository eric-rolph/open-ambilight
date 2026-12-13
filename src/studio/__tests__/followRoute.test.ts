import { it, expect } from 'vitest';
import { ShowEngine } from '../engine';
import { createShow, fixture, makeLayer } from '../presets';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { solveFocus, routeFocus, eligible, parseHeads, setupDefault, overlayPickup } from '../followRoute';
import type { Track } from '../followMath';
const v = { width: 20, depth: 10, height: 8 };
const t = (id: number, x: number): Track => ({ id, x, y: 0.4, status: 'active', confidence: 0.99, gain: 1 });
const a = fixture('moving_head', 'truss', 0.25, 0.15, 0.89),
  b = fixture('moving_head', 'truss', 0.75, 0.15, 0.89);
const rig = { fixtures: [a, b], venue: v };
it('spreads a group focus in metres and compensates the angle for throw', () => {
  const setup = { ...setupDefault, mode: 'group' as const };
  const targets = solveFocus(v, [t(1, 0.2), t(2, 0.8)], [1, 2], setup);
  expect(targets[0].point.x).toBeCloseTo(0.5);
  expect(targets[0].diameter).toBeCloseTo(14.4);
  const pickups = routeFocus(rig, [0, 1], targets, setup);
  expect(pickups.get(a.id)?.aim?.pan).toBeCloseTo(-pickups.get(b.id)!.aim!.pan);
  expect(pickups.get(a.id)!.aim!.zoom).toBeGreaterThan(60);
});
it('keeps a missing performer’s slot dark and keeps others assigned', () => {
  const targets = solveFocus(v, [t(2, 0.8)], [1, 2], setupDefault);
  const pickups = routeFocus(rig, [0, 1], targets, setupDefault);
  expect(pickups.get(a.id)!.gain).toBe(0);
  expect(pickups.get(b.id)!.focus!.ids).toEqual([2]);
  expect(solveFocus(v, [t(1, 0.01)], [1], setupDefault)[0].gain).toBe(0);
});
it('honors explicit patch order, axes and fixture types', () => {
  const fixtures = [a, b, fixture('strip', 'rim'), { ...a, enabled: false }];
  expect(parseHeads('2, 1-2', fixtures)).toEqual([1, 0]);
  for (const x of ['1,3', '4', '0', '1-10000000', '5-2', '2.4'])
    expect(() => parseHeads(x, fixtures)).toThrow();
  expect(eligible({ ...a, optic: 'hybrid' })).toBe(false);
});
it('applies the same pan/tilt to the renderer and physical branch without rewriting cues, increasing light or defeating blackout', () => {
  const show = { ...createShow('blank'), ...rig };
  const cue = { ...show.cues[0], layers: [makeLayer({ movement: 'hold', signal: 'off' })] };
  const player = new ShowEngine();
  player.prepare(rig.fixtures);
  const p = { show, cue, mix: 1, time: 1, audio: EMPTY_AUDIO_ANALYSIS, blackout: false };
  const original = structuredClone(player.render(p));
  const pickups = routeFocus(rig, [0], solveFocus(v, [t(1, 0.65)], [1], setupDefault), setupDefault);
  const result = player.render({ ...p, pickups });
  expect(result.aim.get(a.id)!.pan).toBeCloseTo(player.outputAim.get(a.id)!.pan);
  expect(result.aim.get(a.id)!.tilt).toBeCloseTo(pickups.get(a.id)!.aim!.tilt);
  expect(result.aim.get(b.id)).toEqual(original.aim.get(b.id));
  expect(result.rgb).toEqual(original.rgb);
  const black = player.render({ ...p, pickups, blackout: true });
  expect([...black.rgb.get(a.id)!].every((c) => !c)).toBe(true);
  expect(player.render(p)).toEqual(original);
});
it('attenuates all color cells and leaves other optics alone', () => {
  const pose = { pan: 1, tilt: 5, iris: 0.6, zoom: 12 };
  const data = new Uint8Array([252, 202, 32, 128, 56, 204]);
  overlayPickup(a, { aim: { pan: -35, tilt: 20 }, gain: 0.5 }, data, pose, { ...pose });
  expect(Array.from(data)).toEqual([126, 101, 16, 64, 28, 102]);
  expect(pose).toEqual({ pan: -35, tilt: 20, iris: 0.6, zoom: 12 });
  overlayPickup(a, { aim: { pan: NaN, tilt: 20 }, gain: 1 }, data, pose, { ...pose });
  expect(data.every((n) => !n)).toBe(true);
});
