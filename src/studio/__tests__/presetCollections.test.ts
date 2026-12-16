import { describe, expect, it } from 'vitest';
import { createShow, fixture } from '../presets';
import { autoPatch } from '../patch';
import { type Show, validateShow } from '../model';
import { makeExecutor, bindSequence } from '../executorDesign';
import { applyLine, beginProgrammer, currentCue, programBatch, recallLine, limits } from '../programmer';
import { deskObjects } from '../deskObjects';
import { remapDesk } from '../deskRig';
import { productionZip, readBundle, importBundle } from '../bundle';
import { cook } from '../recipeDesk';
import { ShowEngine } from '../engine';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';

function stage() {
  const s = createShow('strip120');
  s.fixtures = autoPatch([
    fixture('strip', 'center', 0.25, 0.5, 0.5, { id: 'a', ledCount: 4 }),
    fixture('strip', 'center', 0.75, 0.5, 0.5, { id: 'b', ledCount: 4 }),
  ]);
  s.master = s.levels.center = 1;
  s.cues[1].callNumber = 1.5;
  s.executors = [makeExecutor(1, [s.cues[0]])];
  const session = beginProgrammer(validateShow(s), 0);
  return programBatch(session, [
    'Fixture 1 At 25',
    'Store Preset 12 Quarter',
    'At Color #00ff00',
    'Store Preset 4 Mint',
    'Clear All',
    'Fixture All',
  ].join('\n'));
}
const palette = () => applyLine(stage(), 'Store Collection 7 All Quiet green');

function render(s: Show) {
  const engine = new ShowEngine();
  engine.prepare(s.fixtures);
  const cue = s.cues[0];
  return engine.render({ show: s, cue, time: 0, cueAge: 0, mix: 1, audio, blackout: false }).rgb;
}

describe('multi-attribute preset collections', () => {
  it('recalls All onto a single new group, links existing presets, and leaves emitted lines independently editable', () => {
    const s = palette();
    const before = structuredClone(s);
    expect(s.show.desk!.collections).toEqual([{ n: 7, name: 'Quiet green', presets: [12, 4] }]);
    expect(deskObjects(s.show, 'collection 7')[0]).toMatchObject({ path: '/Collections/7', command: 'Collection 7' });
    const linked = applyLine(s, '/Collections/7');
    expect(linked.show.desk!.presets).toHaveLength(2);
    expect(linked.show.desk!.groups).toHaveLength(1);
    expect(currentCue(linked).recipes).toMatchObject([{ group: 1, preset: 12 }, { group: 1, preset: 4 }]);
    const rgb = render(linked.show);
    expect(Array.from(rgb.get('a')!.slice(0, 3))).toEqual([0, 64, 0]);
    expect(Array.from(rgb.get('b')!.slice(0, 3))).toEqual([0, 64, 0]);
    expect(s).toEqual(before);
    const full = programBatch(linked, 'At 100\nStore Preset 12 Full /overwrite\nClear All');
    expect(Array.from(render(full.show).get('b')!.slice(0, 3))).toEqual([0, 255, 0]);
    const updated = applyLine(full, 'Store Collection 7 Presets 4, 12 /overwrite');
    expect(updated.show.desk!.collections![0]).toEqual({ n: 7, name: 'Quiet green', presets: [4, 12] });
    const pruned = applyLine(updated, 'Delete Collection 7');
    expect(pruned.show.desk!.collections).toBeUndefined();
    expect(currentCue(pruned).recipes).toEqual(currentCue(linked).recipes);
    expect(currentCue(applyLine(pruned, 'Delete Recipe 1')).recipes).toMatchObject([{ preset: 4 }]);
  });

  it('supports decimal cues, layers, cell selection, cue parts and independent world and filter masks', () => {
    const s = programBatch(palette(), 'Fixture 2\nStore World 2 Right\nFixture 2.1 Thru 2.3\nStore Filter 5 Color');
    s.spread = { ...s.spread, phase: [0, 270], delay: [0, 2] };
    s.timed = true;
    const main = applyLine(s, 'Collection 7 At Cue 1.5 Part 3');
    expect(main.index).toBe(1);
    expect(currentCue(main).recipes).toMatchObject([
      { group: 1, part: 3, filter: 5, world: 2, preset: 4, timed: true },
    ]);
    expect(limits(recallLine(main, 0)).members.map((m) => [m.cell, m.phase, m.delay])).toEqual([
      [1, 0, 0], [2, 135, 1], [3, 270, 2],
    ]);
    const layered = programBatch(main, 'Filter 0\nCollection 7 At Sequence 2 Cue 1 Part 6');
    expect(currentCue(layered).recipes).toMatchObject([{ preset: 12, part: 6 }, { preset: 4, part: 6 }]);
    expect(layered.show.cues).toEqual(main.show.cues);
    expect(layered.show.desk!.groups).toHaveLength(1);
  });

  it('preserves selective membership through a full production ZIP and one-to-one rig transfer', async () => {
    const s = palette();
    Object.assign(s.show.desk!.presets[1], { scope: 'selective', members: [{ id: 'b' }] });
    const { show } = applyLine(s, 'Collection 7');
    const restored = importBundle(createShow('blank'), await readBundle(new Blob([productionZip(show)])));
    expect(restored.desk).toEqual(show.desk);
    expect(restored.cues[0].recipes).toEqual(show.cues[0].recipes);
    const fixtures = restored.fixtures.map((f) => ({ ...f, id: f.id + '2' }));
    const mapping = new Map([['a', ['a2']], ['b', ['b2']]]);
    const desk = remapDesk(restored, fixtures, mapping);
    expect(desk.collections).toEqual(show.desk!.collections);
    const patch = new Map(fixtures.map((f) => [f.id, f]));
    const lines = restored.cues[0].recipes!.map((r) => cook(desk, r, patch));
    expect(lines.map((l) => l.members.map((m) => m.id))).toEqual([['a2', 'b2'], ['b2']]);
  });

  it('rolls back every lane if the last lane conflicts or lacks any compatible fixture', () => {
    const s = programBatch(palette(), 'Preset 4\nStore Cue 1');
    const before = structuredClone(s);
    expect(() => applyLine(recallLine(s, 0), 'Collection 7')).toThrow(/same color/);
    expect(s).toEqual(before);
    const t = applyLine(palette(), 'Fixture 1');
    Object.assign(t.show.desk!.presets[1], { scope: 'selective', members: [{ id: 'b' }] });
    expect(() => applyLine(t, 'Collection 7')).toThrow(/compatible/);
    expect(currentCue(t).recipes).toBeUndefined();
    expect(t.show.desk!.groups).toEqual([]);
    expect(() => programBatch(t, 'Store Filter 1 pan\nCollection 7')).toThrow(/excludes every/);
    expect(() => programBatch(t, 'At 25\nCollection 7')).toThrow(/held/);
  });

  it('rejects invalid references, ambiguous All, duplicates and accidental overrides', () => {
    const s = palette();
    for (const line of [
      'Store Collection 7 All', 'Store Collection 3 Presets 4', 'Store Collection 2 Presets 12,12',
      'Store Collection 2 Presets 12,19', 'Store Collection 0 All', 'Store Collection 3 Presets 4,12,',
      'Store Preset 4 /overwrite', 'Delete preset 12', 'Delete Collection 8', 'Collection 7 Part 100',
      'Store Filter 2 level,levle', 'Store Filter 2 color,', 'Store Filter 3 pan,PAN',
      'At 80\nStore Preset 2 Full\nStore Collection 9 All',
    ]) expect(() => programBatch(s, line), line).toThrow();
    expect(applyLine(s, 'Store Filter 2').show.desk!.filters[0].attrs).toEqual(['level']);
    expect(applyLine(s, 'Store Filter 2 Pan, focusdistance').show.desk!.filters[0].attrs)
      .toEqual(['pan', 'focusDistance']);
    const d = s.show.desk!;
    for (const collections of [null, [{ ...d.collections![0], extra: true }], [...d.collections!, ...d.collections!]]) {
      expect(() => validateShow({ ...s.show, desk: { ...d, collections } } as Show)).toThrow();
    }
  });

  it('reserves all recipe slots before a collection can consume the final line', () => {
    const s = palette();
    s.show.fixtures[1].ledCount = 80;
    const lines = Array.from({ length: 63 }, (_, i) => {
      const n = i + 1;
      s.show.desk!.groups.push({ n, name: 'Cell ' + n, points: [{ id: 'b', cell: n, x: i, y: 0, z: 0 }] });
      return { preset: 4, group: n, part: 0, spread: s.spread, timed: false };
    });
    currentCue(s).recipes = lines;
    validateShow(s.show);
    expect(() => programBatch(s, 'Fixture 1\nCollection 7')).toThrow(/64 recipe/);
    expect(s.show.desk!.groups).toHaveLength(63);
    expect(currentCue(s).recipes).toHaveLength(63);
    const last = programBatch(s, 'Fixture 1\nStore Filter 8 level\nCollection 7');
    expect(currentCue(last).recipes).toHaveLength(64);
  });

  it('shows a linked executor as another handle on the owner’s sequence', () => {
    const { show } = palette();
    const source = show.executors![0];
    const target = makeExecutor(7, show.cues);
    show.executors!.push(bindSequence(target, [source, target], source.slot));
    expect(deskObjects(show, '/Executors/7')[0].detail).toContain('Sequence 2 · Linked');
    expect(deskObjects(show, '/Sequences/8')).toEqual([]);
    expect(() => applyLine(beginProgrammer(show, 0), 'Collection 7 At Sequence 8 Cue 1')).toThrow();
  });
});
