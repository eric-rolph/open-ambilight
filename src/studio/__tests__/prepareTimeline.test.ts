import { expect, it } from 'vitest';
import { playbackCore } from '../playbackClock';
import { prepareTimeline } from '../prepareTimeline';
import { exampleInput, runLab } from '../rigLab';
import { rehearseRig } from '../virtualRig';

it.each([40, 44] as const)('keeps the %i Hz operator clock dark and independent of the opening probe', rate => {
  const { plan } = exampleInput('theatre');
  const snapshot = structuredClone(plan);
  const start = () => playbackCore({ ...plan, rate });
  const player = start();
  expect(prepareTimeline(plan.show, rate, start)).toBe(24);
  expect(player.status()).toMatchObject({ time: 0, state: 'ready', blackout: true, cue: 1 });
  for (const values of player.tick(0).rgb.values()) expect(values.some(Boolean)).toBe(false);
  expect(plan).toEqual(snapshot);
  expect(() => prepareTimeline(plan.show, rate, () => playbackCore({ ...plan, mode: 'stack', rate })))
    .toThrow(/new timeline/);
});

it('measures every real tick and preserves the cold wire, motor and cue sequence after preparation', () => {
  const input = exampleInput('theatre');
  const s = input.plan.show;
  s.duration = 1;
  s.cues = s.cues.slice(0, 3).map((q, i) => ({ ...q, time: i * 0.25, fade: 0.1 }));
  const capture = (prepare: boolean) => {
    const ticks: number[] = [], frames: Uint8Array[] = [];
    const r = rehearseRig({ ...input, prepare }, undefined, (wire, tick) => {
      ticks.push(tick);
      frames.push(wire.slice());
    });
    expect(r.preparationFrames).toBe(prepare ? 12 : 0);
    expect(ticks).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(r.frames).toBe(40);
    expect(r.setupMs).toBeGreaterThanOrEqual(0);
    const lab = runLab({ input: { ...input, prepare }, faults: [] });
    return { frames, cues: r.cues, motion: lab.units, fingerprints: lab.cues.map(q => q.hash) };
  };
  expect(capture(true)).toEqual(capture(false));
});
