import { describe, expect, it } from 'vitest';
import { assistantExamples } from '../assistantExamples';
import { exportBundle, importBundle, parseBundle } from '../bundle';
import { makeExecutor } from '../executorDesign';
import { mergeRig, validateShow } from '../model';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { buildPlan, planContext } from '../showPlan';
import { applyTour } from '../tourShow';
import { touringModes } from '../touring';
import {
  cellAttribute,
  editTracking,
  instruction,
  protectInstruction,
  traceFixture,
  trackingAt,
  trackingBounds,
  trackingIssue,
  type TrackingRow,
} from '../tracking';
import { assertTrackingKept, carryTracking, directorPreviewReason } from '../trackingRebuild';

const pos = { cue: 1, layer: 0, fixture: 0 };
const mode = (id: string) => touringModes().find((p) => p.catalog === id)!;
const level = cellAttribute(3, 'level');
const color = cellAttribute(3, 'color');
const move = { kind: 'move', owner: 'operator', protected: true } as const;
function plot(head = 'head', strip = 'strip') {
  const s = createShow('blank');
  s.duration = 40;
  s.fixtures = [
    applyPersonality(fixture('moving_head', 'truss', 0.3, 0.2, 0.8, { id: head }), mode('rivale-42'), true),
    fixture('strip', 'truss', 0.6, 0.3, 0.8, { id: strip, dmxChannel: 100, ledCount: 8 }),
  ];
  s.cues = [0, 10, 20, 30].map((time, i) => ({
    ...s.cues[0],
    id: 'cue' + i,
    time,
    layers: [makeLayer({ target: 'all' })],
  }));
  return validateShow(s);
}
function trackedBank() {
  const s = plot();
  s.executors = [{ ...makeExecutor(4, s.cues), trackingPriority: 0 }];
  return s;
}

describe('Independent fixture and emitter instructions', () => {
  it('keeps zero, signed degrees, patterns and cell components independent through arbitrary seeks', () => {
    const s = plot();
    const plan = buildPlan(
      s,
      pos,
      [
        'cue 1 fixture 1 pan 0 track',
        'cue current fixture selected pan -15.25 only',
        'cue 1 fixture 1 tilt 10 track',
        'cue 2 fixture 1 zoom 25.25 track',
        'cue 2 fixture 1 gobo dots track',
        'cue 2 fixture 2 cell 3 color #123ABC track',
        'cue 1 fixture 2 cell 3 level 0% track',
        'cue 2 fixture 2 cell 3 level 75% only',
        'cue 2 fixture 2 cell 4 level 40% track',
        'cue 4 fixture 2 cell 3 color release',
      ].join('\n'),
    );
    const cues = plan.show.cues;
    const look = (i: number) => trackingAt(cues, cues[i])!;
    expect(look(2).get('head')).toEqual({ pan: 0, tilt: 10, zoom: 25.25, gobo: 'dots' });
    expect(look(1).get('head')?.pan).toBe(-15.25);
    expect(look(3).get('strip')?.cells?.get(3)).toEqual({ level: 0 });
    expect(look(1).get('strip')?.cells).toEqual(
      new Map([
        [3, { color: '#123abc', level: 0.75 }],
        [4, { level: 0.4 }],
      ]),
    );
    expect(look(2).get('strip')?.cells?.get(3)).toEqual({ color: '#123abc', level: 0 });
    expect(cues[2].tracking?.strip[level]).toMatchObject({ kind: 'restore', value: 0 });
    expect(JSON.stringify(plan.changes)).toContain('-15.25°');
    expect(JSON.stringify(plan.changes)).toContain('cell 3 color');
    expect(plan.steps[4].detail).toMatch(/preview only/i);
    expect(s.cues[0].tracking).toBeUndefined();
  });

  it('checks motor travel, lens range and actual cell RGB and dimmer channels', () => {
    const [head, strip] = plot().fixtures;
    const dimmers = applyPersonality(strip, mode('strike-array-4-4'));
    const bar = applyPersonality(strip, mode('x4-bar-20-89'));
    expect(trackingBounds(bar, 'zoom')).toEqual([7, 50]);
    expect(trackingIssue(bar, 'zoom', 6.9)).toBeTruthy();
    expect(trackingIssue(bar, 'tilt', 15)).toBeUndefined();
    expect(trackingIssue(bar, 'pan')).toBeTruthy();
    expect(trackingIssue(bar, color, '#FFA010')).toBeUndefined();
    expect(trackingIssue(dimmers, color, '#FFA010')).toMatch(/independent color/i);
    expect(trackingIssue(dimmers, level, 1)).toBeUndefined();
    expect(trackingIssue({ ...strip, pixelFeed: 'layers' }, color, '#ff8811')).toBeUndefined();
    expect(trackingIssue(strip, 'gobo', 'dots')).toBeTruthy();
    expect(trackingIssue(strip, 'pan', 0)).toBeTruthy();
    expect(trackingIssue(head, 'zoom', 53)).toBeTruthy();
    expect(trackingIssue(head, 'zoom', 52)).toBeUndefined();
    const narrow = { ...head, personality: { ...head.personality!, panRange: 60, tiltRange: 20 } };
    expect(trackingIssue(narrow, 'pan', -31)).toBeTruthy();
    expect(trackingIssue(narrow, 'tilt', -11)).toBeTruthy();
    expect(trackingIssue(narrow, 'pan', -30)).toBeUndefined();
  });

  it('rejects malformed or unsupported values in drafts and imported shows before mutation', () => {
    const s = plot();
    for (const line of [
      '1 pan 30% only',
      '1 tilt -91 track',
      '1 zoom 1 only',
      '1 gobo wheel track',
      '1 gobo 8 only',
      '1 color dots track',
      '2 cell 0 color #fff000 only',
      '2 cell 1 pan 10 only',
      '2 cell 9 level 10% track',
      '2 cell 1 level 1 track',
      '2 cell 1 color #000000 track',
      '2 zoom 10 only',
      '1 cell 1 color #cc11dd track',
    ])
      expect(() => buildPlan(s, pos, 'cue 2 fixture ' + line), line).toThrow();
    expect(s.cues[1].tracking).toBeUndefined();
    for (const [attr, value] of [
      ['cell:01:level', 0.1],
      ['cell:9:level', 0.2],
      ['cell:1:gobo', 'dots'],
      ['cell:1:color', '#000000'],
      ['pan', 10],
      ['tilt', Infinity],
      ['gobo', 'constructor'],
      ['zoom', '20'],
      ['constructor', 1],
    ] as const) {
      s.cues[0].tracking = { strip: { [attr]: { ...move, value } } as TrackingRow };
      expect(() => validateShow(s), attr).toThrow();
    }
  });

  it('protects inherited values and boundaries by cell and field, including score rebuilds', () => {
    const s = plot();
    s.cues[0].tracking = { strip: { [color]: { ...move, value: '#123456' } } };
    s.cues = editTracking(s.cues, {
      id: 'strip',
      index: 2,
      attr: color,
      operation: 'release',
      owner: 'operator',
      protect: false,
    });
    expect(planContext(s, { ...pos, fixture: 1 })).toContain('cell 3 color from cue 1');
    expect(directorPreviewReason(s.cues)).toMatch(/protected/i);
    const plan = (line: string) => buildPlan(s, pos, line);
    expect(() => plan('cue 2 fixture 2 cell 3 color block')).toThrow(/protected/i);
    expect(() => plan('cue 3 fixture 2 cell 3 color clear')).toThrow(/protected/i);
    const independent = plan('cue 2 fixture 2 cell 3 level 50% track');
    expect(independent.show.cues[1].tracking!.strip[level]?.value).toBe(0.5);
    const after = s.cues.map((q) => ({ ...q, tracking: undefined }));
    carryTracking(s.cues, after);
    expect(() => assertTrackingKept(s.cues, after)).not.toThrow();
    after[2].tracking = undefined;
    expect(() => assertTrackingKept(s.cues, after)).toThrow(/conflict/i);
    s.cues = protectInstruction(s.cues, 0, 'strip', color, false);
    const block = plan('cue 2 fixture 2 cell 3 color block').show;
    expect(instruction(block.cues[1], 'strip', color)).toMatchObject({ kind: 'block', value: '#123456' });
    expect(traceFixture(block.cues, 'strip', color)[2]?.value).toBeNull();
  });

  it('preserves held attributes and releases isolated additions at a splice', () => {
    const s = plot();
    s.cues[0].tracking = {
      strip: { [level]: { ...move, value: 0.3 } },
      head: { pan: { ...move, value: -13 } },
    };
    const sample = plot();
    sample.cues[1].time = 5;
    sample.cues[0].tracking = {
      strip: { [color]: { ...move, value: '#e148ab' } },
      head: { gobo: { ...move, value: 'bars' } },
    };
    const segment = parseBundle(exportBundle(sample, 'cues', { first: 1, last: 1 }));
    const next = importBundle(s, segment, { mode: 'append', at: 0.5 }).cues;
    expect(trackingAt(next, next[1])?.get('head')).toEqual({ gobo: 'bars' });
    expect(trackingAt(next, next[1])?.get('strip')?.cells?.get(3)).toEqual({ color: '#e148ab' });
    expect(trackingAt(next, next[2])?.get('head')).toEqual({ pan: -13 });
    expect(trackingAt(next, next[2])?.get('strip')?.cells?.get(3)).toEqual({ level: 0.3 });
    expect(next[2].tracking?.strip[level]).toMatchObject({ kind: 'restore', protected: true });
  });

  it('offers commands for the selected fixture and never suggests overriding a protected cell', () => {
    const s = plot();
    s.cues[0].tracking = { strip: { 'cell:1:color': { ...move, value: '#123456' } } };
    for (const fixture of [0, 1]) {
      const focus = { ...pos, fixture };
      const commands = assistantExamples(s, focus).Tracking!.map(([, command]) => command);
      for (const command of commands) expect(buildPlan(s, focus, command).changes.length).toBeGreaterThan(0);
      expect(commands.join()).not.toContain('cell 1 color');
      expect(commands.join().includes('zoom')).toBe(!fixture);
    }
  });
});

describe('Tracking on independent playback stacks', () => {
  it('targets the requested playback, reports compensation and protects only its own lanes', () => {
    const s = trackedBank();
    const x = s.executors![0];
    x.steps[0].tracking = { strip: { [level]: { ...move, value: 0.85 } } };
    const plan = buildPlan(
      s,
      pos,
      [
        'executor 4 step 2 fixture 1 pan -12 only',
        'executor 4 step 2 fixture 2 cell 3 color #abc123 track',
        'cue 2 fixture 2 cell 3 level 12% track',
      ].join('\n'),
    );
    const steps = plan.show.executors![0].steps;
    expect(plan.steps[0]).toMatchObject({ executor: 4, executorStep: 2 });
    expect(plan.changes.find((c) => c.executor === 4)?.executorStep).toBe(2);
    expect(JSON.stringify(plan.changes)).toContain('Step 3 / Fixture 1 · tracked pan');
    expect(trackingAt(steps, steps[1])?.get('head')?.pan).toBe(-12);
    expect(trackingAt(steps, steps[2])?.get('head')).toBeUndefined();
    expect(trackingAt(steps, steps[2])?.get('strip')?.cells?.get(3)).toEqual({
      level: 0.85,
      color: '#abc123',
    });
    expect(trackingAt(plan.show.cues, plan.show.cues[1])?.get('strip')?.cells?.get(3)).toEqual({
      level: 0.12,
    });
    for (const line of [
      'executor 4 step 2 fixture 2 cell 3 level release',
      'executor 4 remove',
      'fixtures 2 remove',
    ])
      expect(() => buildPlan(s, pos, line), line).toThrow(/protected/i);
    delete x.steps[0].tracking;
    delete x.trackingPriority;
    expect(() => buildPlan(s, pos, 'executor 4 step 1 fixture 1 pan 0 track')).toThrow(/tracking enabled/i);
  });

  it('retains tracking priority and remaps steps across playback bundles, tour links and deletions', () => {
    const s = trackedBank();
    s.executors![0].steps[0].tracking = {
      strip: { [level]: { ...move, value: 0.8 } },
      head: { zoom: { ...move, value: 15 } },
    };
    const bundle = parseBundle(exportBundle(s, 'playbacks'));
    const imported = importBundle(plot('a', 'b'), bundle);
    const toured = applyTour(s, plot('a', 'b'), {
      mode: 'identity',
      roles: {},
      pins: { head: ['a'], strip: ['b'] },
    }).show;
    for (const result of [imported, toured]) {
      const x = result.executors![0];
      expect(x.trackingPriority).toBe(0);
      expect(x.steps[0].tracking!.b[level]?.value).toBe(0.8);
      expect(x.steps[0].tracking!.a.zoom?.value).toBe(15);
      const trimmed = validateShow(mergeRig(result, [result.fixtures[0]]));
      expect(trimmed.executors![0].steps[0].tracking).toEqual({ a: x.steps[0].tracking!.a });
    }
    const short = plot('a', 'b');
    short.fixtures[1].ledCount = 2;
    expect(() => mergeRig(imported, short.fixtures)).toThrow(/cell/i);
    expect(() => importBundle(short, bundle)).toThrow(/cell/i);
    expect(short.executors).toBeUndefined();
  });
});
