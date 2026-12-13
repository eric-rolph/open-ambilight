import { describe, it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { buildPatch, encodeDmx } from '../patch';
import { compatibleRig } from '../setlist';
import { createShow, makeLayer } from '../presets';
import type { Show } from '../model';

function songs() {
  const first = createShow('arena');
  first.master = 1;
  const lamp = first.fixtures.find((f) => f.kind === 'moving_head')!;
  const id = lamp.id;
  first.levels[lamp.group] = 1;
  first.cues[0].layers = [
    makeLayer({
      effect: 'solid',
      movement: 'hold',
      level: 1,
      colors: ['#ff0000', '#ff0000', '#ff0000'],
      signal: 'off',
    }),
  ];
  first.cues[0].focus[id] = { pan: 80, tilt: 40 };
  const second = structuredClone(first);
  second.fixtures.find((f) => f.id === id)!.name = 'Renamed key';
  second.cues[0].focus[id] = { pan: -45, tilt: -20 };
  second.cues[0].layers[0].colors = ['#0000ff', '#0000ff', '#0000ff'];
  const engine = new ShowEngine();
  const initial = buildPatch(first.fixtures);
  const next = buildPatch(second.fixtures);
  expect(compatibleRig(first, second)).toBe(true);
  expect(next.layoutKey).toEqual(initial.layoutKey);
  expect(initial.valid).toBe(true);
  // The set loads one rig. Subsequent tracks with the same layout rebind the
  // patch rows, but retain the renderer and its per-ID frame/drive state.
  engine.prepare(first.fixtures);
  const sample = (show: Show, clock: number, blackout = false) => {
    const frame = engine.render({
      show,
      cue: show.cues[0],
      time: 0,
      motionTime: clock,
      mix: 1,
      blackout,
      audio: EMPTY_AUDIO_ANALYSIS,
    });
    const patch = show === first ? initial : next;
    const data = encodeDmx(patch, frame.rgb, blackout, engine.outputAim);
    const at = patch.rows.find((row) => row.id === id)!.spans[0].offset;
    return {
      aim: { ...frame.aim.get(id)! },
      output: { ...engine.outputAim.get(id)! },
      motors: data.slice(at, at + 4),
      dimmer: data[at + 4],
      rgb: data.slice(at + 5, at + 8),
    };
  };
  return { first, second, sample, group: lamp.group, id };
}

describe('Compatible live set song transitions', () => {
  it.each(['master', 'group', 'blackout'] as const)(
    'holds the last real aim at a dark %s boundary and slews on restore',
    (mode) => {
      const { first, second, sample, group } = songs();
      const active = sample(first, 2);
      expect(active.output).toMatchObject({ pan: 80, tilt: 40 });
      expect(active.dimmer).toBe(255);
      expect([...active.rgb]).toEqual([255, 0, 0]);
      if (mode === 'master') first.master = second.master = 0;
      if (mode === 'group') first.levels[group] = second.levels[group] = 0;
      for (const frame of [sample(first, 2.1, mode === 'blackout'), sample(second, 3, mode === 'blackout')]) {
        expect(frame.dimmer).toBe(0);
        expect(frame.aim).toEqual(active.aim);
        expect(frame.output).toEqual(active.output);
        expect(frame.motors).toEqual(active.motors);
      }
      second.master = second.levels[group] = 1;
      const restored = sample(second, 3.02);
      expect([...restored.rgb]).toEqual([0, 0, 255]);
      expect(restored.output.pan).toBeLessThan(active.output.pan);
      expect(active.output.pan - restored.output.pan).toBeLessThanOrEqual(15.5);
      expect(active.output.tilt - restored.output.tilt).toBeLessThanOrEqual(11.5);
      for (let i = 1; i <= 120; i++) sample(second, 3.02 + i / 60);
      const settled = sample(second, 5.1);
      expect(settled.output.pan).toBeCloseTo(-45, 2);
      expect(settled.output.tilt).toBeCloseTo(-20, 2);
    },
  );
  it('keeps the next song’s aerial preview separate from the held output path', () => {
    const { first, second, sample, id } = songs();
    const initial = sample(first, 0);
    delete second.cues[0].focus[id];
    second.cues[0].layers[0].movement = 'canopy';
    const f = second.fixtures.find((f) => f.id === id)!;
    for (let i = 1; i <= 120; i++) sample(second, i / 60);
    const settled = sample(second, 2.1);
    expect(settled.output.pan).toBeCloseTo(f.pan, 2);
    expect(settled.output.tilt).toBeCloseTo(f.tilt, 2);
    expect(settled.aim.pan).not.toBeCloseTo(f.pan, 2);
    expect(settled.motors).not.toEqual(initial.motors);
  });
});
