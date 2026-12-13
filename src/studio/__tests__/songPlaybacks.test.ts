import { describe, it, expect } from 'vitest';
import { createShow } from '../presets';
import { designSongPage } from '../songPlaybacks';
import { activeRoles, builtIn, demoMap, initialDirection, stageMap } from '../score';
import { PlaybackRack } from '../executorRuntime';
import { validateShow } from '../model';
import { isHousePath } from '../aerial';
import { maxTake } from '../executors';

function scored(rig = 'strip120') {
  const s = createShow(rig);
  s.bpm = 120;
  s.duration = 120;
  s.cues = stageMap(demoMap(s.duration, s.bpm), builtIn('prism'), initialDirection, activeRoles(s.fixtures));
  return s;
}
describe('Song-derived playback designs', () => {
  it.each(['strip120', 'amphitheatre'])(
    'writes a separate valid, fully played page for %s and leaves the score untouched',
    (rig) => {
      const s = scored(rig);
      const before = structuredClone(s);
      const { executors, take } = designSongPage(s, 8);
      expect(executors.map((x) => x.slot)).toEqual([57, 58, 59, 60, 61, 62, 63, 64]);
      const next = validateShow({ ...s, executors, take });
      for (const x of executors) {
        expect(take.some((e) => e.executor === x.id && e.action === 'go')).toBe(true);
        for (const step of x.steps)
          for (const l of step.layers) {
            expect(
              s.fixtures.some(
                (f) =>
                  f.enabled && (l.mask ? l.mask.includes(f.id) : l.target === 'all' || f.group === l.target),
              ),
            ).toBe(true);
            if (x.motion) expect(isHousePath(l.movement)).toBe(true);
          }
      }
      expect(executors.filter((x) => x.motion)).toHaveLength(rig === 'strip120' ? 0 : 2);
      expect(new PlaybackRack().read(next, s.duration)).toEqual([]);
      executors[0].steps[0].layers[0].colors[0] = '#123456';
      expect(s).toEqual(before);
    },
  );

  it('uses the section notes despite custom names, the lead palette and the exact off-grid hit', () => {
    const s = scored('amphitheatre');
    for (const c of s.cues) c.name = 'Unlabelled';
    const hit = s.cues[5];
    hit.time += 0.075;
    const lead = hit.layers.find((l) => l.name.startsWith('Lead ·'))!;
    lead.colors = ['#ddee21', '#550099', '#330055'];
    const plan = designSongPage(s, 1);
    const rack = new PlaybackRack(),
      next = { ...s, ...plan };
    const space = rack.read(next, hit.time - 0.04);
    expect(space).toHaveLength(1);
    expect(space[0]).toMatchObject({ blend: 'multiply', level: 0.95 });
    const down = rack.read(next, hit.time);
    expect(down.some((f) => f.blend === 'multiply')).toBe(false);
    const impact = down.find((f) => f.cue.layers[0].effect === 'impact')!;
    expect(impact.cue.layers[0].colors).toEqual(lead.colors);
    expect(impact.cueAge).toBe(0);
    const first = rack.read(next, hit.time + 0.25).find((f) => f.motion)!;
    const last = rack.read(next, s.cues.at(-1)!.time + 0.25).find((f) => f.motion)!;
    expect(last.level).toBeGreaterThan(first.level);
    expect(last.cue.layers[0].travel).toBeGreaterThan(first.cue.layers[0].travel!);
  });

  it('uses name fallback, negative space and lead levels without audio analysis', () => {
    const s = createShow('arena');
    const hit = s.cues[3];
    const levels = () => {
      const p = designSongPage(s, 1);
      const rack = new PlaybackRack();
      const next = { ...s, ...p };
      expect(rack.read(next, hit.time - 0.01).map((f) => f.blend)).toEqual(['multiply']);
      return rack.read(next, hit.time).find((f) => f.blend === 'add')!.level;
    };
    const full = levels();
    for (const layer of hit.layers) layer.level = 0.15;
    expect(levels()).toBeLessThan(full);
    expect(() => designSongPage(s, 0)).toThrow();
    expect(() => designSongPage(createShow('blank'), 1)).toThrow();
  });

  it('keeps very short sections and the maximum cue count within take limits', () => {
    const s = scored();
    s.duration = 1;
    s.bpm = 40;
    s.cues = [s.cues[0]];
    expect(designSongPage(s, 1).take.length).toBeGreaterThan(0);
    s.duration = 512 * 12;
    s.cues = Array.from({ length: 512 }, (_, i) => ({
      ...s.cues[0],
      name: 'Drop',
      notes: 'Drop',
      time: i * 12,
      id: 'c' + i,
    }));
    const plan = designSongPage(s, 1);
    expect(plan.take.length).toBeLessThanOrEqual(maxTake);
    validateShow({ ...s, ...plan });
  });
});
