import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { exportBundle, parseBundle, importBundle, productionZip, readBundle } from '../bundle';
import { ShowEngine } from '../engine';
import { makeExecutor } from '../executorDesign';
import { serializeAutosave, serializeNative } from '../fixtureStorage';
import { validateShow, type Show, type Cue } from '../model';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { paintConsole } from '../consoleInput';
import { receiveRig } from '../virtualRig';
import { touringModes } from '../touring';
import { createShow, fixture, makeLayer } from '../presets';
import {
  applyLine,
  audition,
  beginProgrammer,
  currentCue,
  limits,
  pickMembers,
  programBatch,
  recallLine,
  sequenceCues,
} from '../programmer';
import { trackingAt } from '../tracking';

function stage() {
  const show = createShow('blank');
  show.fixtures = autoPatch([
    fixture('spot', 'center', 0.2, 0.5, 0.5, { id: 'a' }),
    fixture('spot', 'center', 0.5, 0.5, 0.5, { id: 'b' }),
    fixture('strip', 'center', 0.8, 0.5, 0.5, { id: 'rail', ledCount: 4 }),
  ]);
  show.master = show.levels.center = 1;
  show.duration = 18;
  show.cues = [0, 6, 12].map((time, i): Cue => ({
    id: 'q' + i,
    name: 'Cue ' + i,
    time,
    fade: i ? 2 : 0,
    notes: '',
    focus: {},
    layers: [
      makeLayer({
        effect: 'solid',
        signal: 'off',
        target: 'all',
        level: 1,
        colors: ['#ff0000', '#ff0000', '#ff0000'],
      }),
    ],
  }));
  show.cues[1].callNumber = 1.5;
  show.executors = [makeExecutor(1, show.cues)];
  return validateShow(show);
}

function colors(show: Show, index = 0) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const cue = show.cues[index];
  const frame = engine.render({ show, cue, mix: 1, time: cue.time + 3, cueAge: 3, audio, blackout: false });
  return (id: string) => Array.from(frame.rgb.get(id)!);
}

const start = () => beginProgrammer(stage(), 0);
const record = () =>
  programBatch(
    start(),
    [
      'Fixture 1 At 25',
      'Store Group 7 Truss',
      'Store Preset 6 Quarter',
      'Clear All',
      'Group 7',
      'Preset 6',
      'Store Sequence 1 Cue 1.5 Part 3',
      'Preset 6',
      'Store Sequence 2 Cue 1 Part 2',
    ].join('\n'),
  );

describe('operator programmer', () => {
  it('keeps two programmers and their previews independent of the shared show', () => {
    const show = stage();
    const before = structuredClone(show);
    const a = beginProgrammer(show, 0, 'a');
    const b = beginProgrammer(show, 0, 'b');
    const left = programBatch(a, 'At 25%\nStore Group 1 Left\nMaster 3 At 95');
    const right = programBatch(b, 'At 50\nStore Group 1 Right\nMaster 3 At 150');
    expect(left.show.desk!.masters[2]).toBe(95);
    expect(right.show.desk!.masters[2]).toBe(150);
    expect(left.show.desk!.groups[0].name).toBe('Left');
    expect(right.show.desk!.groups[0].name).toBe('Right');
    const l = colors(audition(left)),
      r = colors(audition(right));
    expect(l('a')).toEqual([64, 0, 0]);
    expect(l('b')).toEqual([255, 0, 0]);
    expect(r('b')).toEqual([128, 0, 0]);
    expect(r('a')).toEqual([255, 0, 0]);
    expect(a.held).toEqual([]);
    expect(b.held).toEqual([]);
    expect(show).toEqual(before);
    expect(left.show.cues[0].tracking).toBeUndefined();
  });

  it('tracks manual moves across numbered cues, restores cue-only changes and records the operator', () => {
    const s = programBatch(
      start(),
      'Fixture 1 At 20\nStore Cue 1 /track\nFixture 1 At 60\nStore Cue 1.5 /only',
    );
    const cues = s.show.cues;
    expect(cues.map((c) => trackingAt(cues, c)?.get('a')?.level)).toEqual([0.2, 0.6, 0.2]);
    expect(cues[1].tracking!.a.level).toMatchObject({ value: 0.6, owner: 'operator', protected: true });
    expect(s.index).toBe(1);
    expect(s.held).toEqual([]);
    expect(colors(s.show, 2)('a')).toEqual([51, 0, 0]);
  });

  it('holds the latest move per cell and exposes it in the preview and stored output', () => {
    const s = programBatch(start(), 'Fixture 3.1 Thru 3.3 At color #00ff00\nFixture 3.2 At color #0000ff');
    expect(s.held).toHaveLength(3);
    const expected = [0, 255, 0, 0, 0, 255, 0, 255, 0, 255, 0, 0];
    expect(colors(audition(s))('rail')).toEqual(expected);
    const t = applyLine(s, 'Store Cue 1 /only');
    expect(colors(t.show)('rail')).toEqual(expected);
    expect(colors(t.show, 1)('rail')).toEqual([255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0]);
  });

  it('round trips degrees, framing and spinning optics through the selected factory mode in memory', () => {
    const show = stage();
    const head = applyPersonality(
      fixture('moving_head', 'center', 0.2, 0.5, 0.5, { id: 'head' }),
      touringModes().find((mode) => mode.catalog === 'rivale-65')!,
      true,
    );
    show.fixtures = autoPatch([head, ...show.fixtures]);
    const s = beginProgrammer(validateShow(show), 0, 'head');
    const t = programBatch(
      s,
      [
        'At Pan -25',
        'At tilt 12',
        'At zoom 20',
        'At Blade1A 20%',
        'At moduleturn -40',
        'At indexedGobo rivale-65:2@reverse35',
        'At prism1 rivale-65:1@forward60',
        'Store Cue 1 /track',
      ].join('\n'),
    );
    const patch = buildPatch(t.show.fixtures);
    const engine = new ShowEngine();
    engine.prepare(t.show.fixtures);
    const frame = engine.render({
      show: t.show,
      cue: t.show.cues[2],
      time: 15,
      cueAge: 3,
      mix: 1,
      audio,
      blackout: false,
    });
    const receiver = { records: new Map() };
    receiveRig(encodeDmx(patch, frame.rgb, false, engine.outputAim), patch, receiver);
    const decoded = paintConsole({ aim: new Map(), rgb: new Map() }, receiver, 0, patch, t.show).aim.get(
      'head',
    )!;
    expect(decoded.pan).toBeCloseTo(-25, 2);
    expect(decoded.tilt).toBeCloseTo(12, 2);
    expect(decoded.zoom).toBeCloseTo(20, 2);
    expect(decoded.native?.blade1a).toBeCloseTo(0.2, 4);
    expect(decoded.native?.moduleturn).toBeCloseTo(-0.4, 4);
    expect(decoded.indexedGobo).toBe('rivale-65:2@reverse35');
    expect(decoded.prism1).toBe('rivale-65:1@forward60');
    expect(() => applyLine(t, 'Fixture 1 Thru 2 At blade1a 100')).toThrow();
    expect(() => applyLine(t, 'At prism1 lucius-68:1')).toThrow();
    expect(() => applyLine(t, 'At Pan 3600')).toThrow();
    expect(t.held).toEqual([]);
  });

  it('clears selection, active status, then held output on successive presses', () => {
    const s = applyLine(start(), 'Fixture 1 At 50');
    const first = applyLine(s, 'Clear');
    const second = applyLine(first, 'Clear');
    const third = applyLine(second, 'Clear');
    expect(first.points).toEqual([]);
    expect(first.held[0].active).toBe(true);
    expect(second.held[0].active).toBe(false);
    expect(() => applyLine(second, 'Store Cue 1')).toThrow();
    expect(colors(audition(second))('a')).toEqual([128, 0, 0]);
    expect(third.held).toEqual([]);
    expect(third.clearStage).toBe(0);
    expect(colors(audition(third))('a')).toEqual([255, 0, 0]);
    expect(applyLine(s, 'Clear All')).toEqual(third);
  });

  it('filters the current selection by world and attribute without leaking rejected moves', () => {
    const s = programBatch(
      start(),
      'Fixture 2\nStore World 5 Right\nStore Filter 4 level,color\nFixture All',
    );
    expect(pickMembers(s).map((p) => p.id)).toEqual(['b']);
    expect(() => applyLine(s, 'At pan 15')).toThrow(/filter/i);
    expect(() => applyLine(s, 'Fixture 1 At 100')).toThrow(/select/i);
    const t = programBatch(s, 'At 50\nStore Cue 1');
    expect(colors(t.show)('a')).toEqual([255, 0, 0]);
    expect(colors(t.show)('b')).toEqual([128, 0, 0]);
    expect(pickMembers(programBatch(t, 'World 0\nFilter 0'))).toHaveLength(3);
  });

  it('keeps references on both sequences and recooks shared group and preset changes in place', () => {
    const s = record();
    const main = applyLine(s, '/Sequences/1/Cues/1.5');
    expect(currentCue(main).recipes).toMatchObject([{ group: 7, preset: 6, part: 3 }]);
    expect(currentCue(s).recipes).toMatchObject([{ group: 7, preset: 6, part: 2 }]);
    expect(sequenceCues(main)).not.toBe(sequenceCues(s));
    expect(colors(main.show, 1)('a')).toEqual([64, 0, 0]);
    expect(colors(main.show, 1)('b')).toEqual([255, 0, 0]);
    const t = programBatch(
      main,
      'Fixture 1 Thru 2\nStore Group 7 /OVERWRITE\nAt 70\nStore Preset 6 Full /overwrite\nClear All',
    );
    expect(t.show.desk!.groups[0].name).toBe('Truss');
    expect(t.show.desk!.presets[0].name).toBe('Full');
    for (const command of ['Sequence 1 Cue 1.5', 'Sequence 2 Cue 1']) {
      const restored = recallLine(applyLine(t, command), 0);
      const cooked = limits(restored);
      expect(cooked.members.map((m) => m.id)).toEqual(['a', 'b']);
      expect(cooked.steps[0].value).toBe(0.7);
    }
    expect(t.show.cues).toEqual(s.show.cues);
    expect(t.show.executors).toEqual(s.show.executors);
    expect(colors(t.show, 1)('b')).toEqual([179, 0, 0]);
    expect(colors(s.show, 1)('b')).toEqual([255, 0, 0]);
  });

  it('edits one recalled recipe line without replacing adjacent recipes', () => {
    const s = programBatch(
      record(),
      'Sequence 1 Cue 1.5\nFixture 2 At 50\nStore Preset 2 Half\nClear All\nFixture 2\nPreset 2\nStore Cue 1.5 Part 7',
    );
    const recalled = recallLine(s, 0);
    const updated = programBatch(recalled, '/Presets/2\nStore Cue 1.5 Part 9');
    expect(currentCue(updated).recipes).toMatchObject([
      { group: 7, preset: 2, part: 9 },
      { preset: 2, part: 7 },
    ]);
    expect(currentCue(s).recipes![0].preset).toBe(6);
    expect(() => applyLine(updated, 'Delete Preset 6')).toThrow();
    const pruned = programBatch(updated, 'Sequence 2 Cue 1\nDelete Recipe 1\nDelete Preset 6');
    expect(currentCue(pruned).recipes).toBeUndefined();
    expect(pruned.show.desk!.presets.map((p) => p.n)).toEqual([2]);
  });

  it('previews a manual override on a cooked lane without silently storing a masked edit', () => {
    const s = programBatch(record(), 'Sequence 1 Cue 1.5\nFixture 1 At 50');
    expect(colors(audition(s), 1)('a')).toEqual([128, 0, 0]);
    expect(colors(s.show, 1)('a')).toEqual([64, 0, 0]);
    expect(() => applyLine(s, 'Store Cue 1.5 /only')).toThrow();
    const saved = programBatch(s, 'Delete Recipe 1\nStore Cue 1.5 /only');
    expect(colors(saved.show, 1)('a')).toEqual([128, 0, 0]);
  });

  it('rejects unintended default recipe writes and manual playback moves', () => {
    expect(() => applyLine(start(), 'Store Cue 1')).toThrow();
    expect(() => programBatch(start(), 'Sequence 2 Cue 1\nFixture 1 At 50')).toThrow();
    expect(() => programBatch(start(), 'Fixture 1 At 50\nSequence 2 Cue 1')).toThrow();
    expect(() =>
      programBatch(start(), 'Fixture 1 At 50\nStore Preset 8\nPreset 8\nStore Sequence 2 Cue 1'),
    ).toThrow();
  });

  it('fails a nontrivial batch atomically and leaves referenced objects intact', () => {
    const s = record();
    const prior = structuredClone(s);
    expect(() =>
      programBatch(s, 'Master 1 At 138\nFixture 2\nStore Group 7 /overwrite\nDelete Preset 6'),
    ).toThrow(/Line 4/);
    expect(s).toEqual(prior);
    expect(() => applyLine(s, 'Store Group 7')).toThrow(/overwrite/);
    expect(() => applyLine(s, 'Delete Group 7')).toThrow();
    expect(() => applyLine(s, 'Delete Recipe 2')).toThrow();
    expect(() => applyLine(s, 'Sequence 9 Cue 1')).toThrow();
    expect(s).toEqual(prior);
  });

  it.each([
    '',
    'Clear\n'.repeat(65),
    'Fixture ' + '1'.repeat(512),
    'Fixture 1 At 101',
    'Fixture 1 At -1',
    'Fixture 1 At Infinity',
    'Fixture 1 At 0x20',
    'Fixture 1 At 1e2',
    'Fixture 1 At color javascript:bad',
    'Fixture 3.5 At 100',
    'Fixture 3.1 At pan 15',
    'Fixture 1 At iris 100',
    'Fixture 1 At 20; Master 1 At 500',
    'Master 9 At 100',
    'Master 1 At 99999',
    'Cue 1.5001',
    'Group 5',
    'Store Group 0',
    'Store Group 8 Bad\u0000name',
    '/Fixtures/1/../2',
    '/__proto__/constructor',
    '/Masters/1',
    'Clear All\nStore Group 5',
  ])('rejects malformed command %#', (cmd) => {
    const s = start();
    const before = structuredClone(s);
    expect(() => programBatch(s, cmd)).toThrow();
    expect(s).toEqual(before);
  });
});

describe('program persistence', () => {
  const programmed = () =>
    programBatch(record(), 'Sequence 1 Cue 1\nFixture 2 At 50\nStore Cue 1 /only\nFixture 1 At 75');
  function check(show: Show, original: Show) {
    expect(show.desk).toEqual(original.desk);
    expect(show.cues[1].recipes).toEqual(original.cues[1].recipes);
    expect(show.executors![0].steps[0].recipes).toEqual(original.executors![0].steps[0].recipes);
    expect(colors(show)('b')).toEqual([128, 0, 0]);
    expect(colors(show)('a')).toEqual([255, 0, 0]);
    expect(colors(show, 1)('a')).toEqual([64, 0, 0]);
    expect(show).not.toHaveProperty('held');
  }
  it('restores native saves and autosaves, without uncommitted moves', () => {
    const { show } = programmed();
    for (const serialize of [serializeNative, serializeAutosave])
      check(validateShow(JSON.parse(serialize(show))), show);
  });
  it('keeps dependencies in complete bundles and rejects orphaned cue and playback exports', () => {
    const { show } = programmed();
    check(importBundle(stage(), parseBundle(exportBundle(show, 'show'))), show);
    for (const part of ['cues', 'playbacks'] as const)
      expect(() => exportBundle(show, part)).toThrow(/complete show/i);
  });
  it('round trips the complete production archive when both sequences use recipes', async () => {
    const { show } = programmed();
    check(importBundle(stage(), await readBundle(new Blob([productionZip(show)]))), show);
  });
});
