import { describe, expect, it } from 'vitest';
import { createShow, fixture } from '../presets';
import { editTracking, editTrackingBatch, traceFixture, type Attribute } from '../tracking';
import { makeExecutor } from '../executorDesign';
import { buildPlan } from '../showPlan';
import { assistantExamples } from '../assistantExamples';
import { guardProtectedTracking, trackingCommand, trackingContext } from '../trackingCommands';

function rig() {
  const show = createShow('blank');
  show.fixtures = [fixture('strip', 'truss', 0.5, 0.5, 0.5, { id: 'strip', ledCount: 8 })];
  show.cues = [0, 5, 10, 15].map((time, i) => ({ ...show.cues[0], time, id: 'cue' + i }));
  return show;
}

const operator = { id: 'strip', owner: 'operator', operation: 'track' } as const;
const assistant = { id: 'strip', owner: 'assistant', operation: 'track' } as const;

describe('Assistant protection in the programming engine', () => {
  it('checks each assistant run against the immediately preceding human work in mixed batches', () => {
    const cues = rig().cues;
    const hold = { ...operator, attr: 'level', index: 0, value: 0.2 } as const;
    const cell = { ...assistant, attr: 'cell:1:level', index: 1, value: 0.9 } as const;
    expect(() => editTrackingBatch(cues, [hold, cell])).toThrow(/protected.*level/i);
    expect(cues[0].tracking).toBeUndefined();
    const manual = { ...cell, owner: 'operator' } as const;
    const color = { ...assistant, attr: 'cell:1:color', index: 1, value: '#0099ff' } as const;
    const result = editTrackingBatch(editTracking(cues, hold), [manual, color]);
    expect(result[1].tracking!.strip['cell:1:level']).toMatchObject({ owner: 'operator', value: 0.9 });
    expect(result[1].tracking!.strip['cell:1:color']).toMatchObject({ owner: 'assistant', value: '#0099ff' });
  });

  it('surfaces protected sources ahead of large unlocked banks and avoids suggesting a change in pickup', () => {
    const s = rig();
    s.fixtures[0].ledCount = 64;
    for (let i = 1; i <= 20; i++)
      s.cues = editTracking(s.cues, { ...assistant, attr: `cell:${i}:level`, index: 1, value: i / 20 });
    s.cues = editTracking(s.cues, { ...operator, attr: 'cell:22:level', index: 0, value: 0 });
    const x = { ...makeExecutor(1, s.cues), trackingPriority: 20 };
    s.executors = [x];
    x.steps = editTracking(x.steps, { ...assistant, index: 0, attr: 'level', value: 0.4 });
    x.steps = editTracking(x.steps, { ...operator, index: 2, attr: 'level', operation: 'block' });
    const brief = trackingContext(s, 1, 0).join('\n');
    expect(brief).toMatch(/cell 22 level from cue 1.*Protected/);
    expect(brief).toMatch(/Executor 1.*step 3.*level.*Protected/);
    const examples = assistantExamples(s, { cue: 1, fixture: 0, layer: 0 }).Tracking!;
    expect(examples.map(([, text]) => text).join(' ')).not.toContain('executor 1 step 1 fixture 1 level 65% only');
  });

  it('keeps the original pickup through protected playback blocks, including an earlier Assert', () => {
    const s = rig();
    const x = { ...makeExecutor(1, s.cues), trackingPriority: 20 };
    s.executors = [x];
    const attr = 'cell:3:color';
    x.steps = editTracking(x.steps, { ...assistant, index: 0, attr, value: '#f0aa99' });
    x.steps = editTracking(x.steps, { ...operator, index: 2, attr, operation: 'block' });
    const original = structuredClone(s);
    const command = (text: string) => trackingCommand(s, 'executor 1 step ' + text, 0);
    expect(() => command('1 fixture 1 cell 3 color #00ff00 track')).toThrow(/protected.*step 3/i);
    expect(() => command('2 assert fixture 1 cell 3 color')).toThrow(/protected.*step 3/i);
    expect(() => command('1 fixture 1 cell 3 color #00ff00 only')).toThrow(/protected.*step 3/i);
    expect(() => command('2 fixture 1 cell 3 color #f0aa99 track')).toThrow(/protected.*step 3/i);
    expect(s).toEqual(original);
    expect(() => command('2 fixture 1 cell 3 level 40% track')).not.toThrow();
    expect(() => command('2 fixture 1 cell 3 color block')).not.toThrow();
  });

  it('checks stored playback ownership even for direct command callers and preserves active envelopes', () => {
    const s = rig();
    const a = { ...makeExecutor(1, s.cues), trackingPriority: 20 };
    const b = { ...makeExecutor(2, s.cues), trackingPriority: 20 };
    s.executors = [a, b];
    a.steps = editTracking(a.steps, { ...operator, index: 0, attr: 'cell:1:level', value: 0.5 });
    const initial = structuredClone(s);
    for (const action of ['priority high hard', 'assert all', 'step 2 assert fixture 1 cell 1 level']) {
      expect(() => trackingCommand(s, 'executor 1 ' + action, 0)).toThrow(/protected/i);
      expect(s).toEqual(initial);
    }
    const plan = (line: string) => buildPlan(s, { cue: 0, fixture: 0, layer: 0 }, line);
    for (const action of ['level 0%', 'attack 2', 'release 3', 'exclusive 2']) {
      expect(() => plan('executor 1 ' + action), action).toThrow(/protected/i);
      expect(() => plan('executor 2 ' + action), action).not.toThrow();
    }
    expect(plan('executor 1 name Special').show.executors![0].name).toBe('Special');
    expect(s).toEqual(initial);
  });

  it('shows inherited protection to the assistant and keeps independent cells editable', () => {
    const show = rig();
    const focus = { cue: 1, fixture: 0, layer: 0 };
    show.cues = editTracking(show.cues, { ...operator, index: 0, attr: 'level', operation: 'release' });
    show.cues = editTracking(show.cues, { ...operator, index: 0, attr: 'color', value: '#0022bb' });
    show.cues = editTracking(show.cues, { ...operator, index: 1, attr: 'cell:1:color', value: '#55cc99', protect: false });
    const examples = assistantExamples(show, focus).Tracking!.map(([, text]) => text);
    expect(examples.join(' ')).toContain('cell 1 color');
    expect(examples.join(' ')).not.toMatch(/cell 2 level|cells 1-8 level/);
    for (const line of examples) expect(() => buildPlan(show, focus, line)).not.toThrow();
    expect(trackingContext(show, 1, 0).join(' ')).toMatch(/inherit.*protected/i);
    const other = structuredClone(show);
    other.cues = editTracking(other.cues, { ...operator, index: 2, attr: 'cell:4:color', value: '#0088ff' });
    expect(() => guardProtectedTracking(show, other)).toThrow(/protected.*color/i);
    show.cues = editTracking(show.cues, { ...operator, index: 2, attr: 'cell:1:color', operation: 'release', protect: false });
    expect(() => editTracking(show.cues, { ...assistant, index: 2, attr: 'cell:1:color', operation: 'clear' }))
      .toThrow(/protected.*color/i);
    expect(() => editTracking(show.cues, { ...assistant, index: 1, attr: 'cell:1:color', value: '#f00022' }))
      .not.toThrow();
  });

  it('rejects a cell masking a protected fixture field even when the cell starts before the lock', () => {
    const s = rig();
    s.executors = [{ ...makeExecutor(1, s.cues), trackingPriority: 50 }];
    const focus = { cue: 0, fixture: 0, layer: 0 };
    for (const stack of [s.cues, s.executors[0].steps]) {
      stack[1].tracking = { strip: { level: { owner: 'operator', kind: 'move', value: 0, protected: true } } };
      stack[3].tracking = { strip: { level: { owner: 'operator', kind: 'move', value: null } } };
    }
    const original = structuredClone(s);
    for (const target of ['cue', 'executor 1 step']) {
      const propose = (text: string) => buildPlan(s, focus, target + ' ' + text);
      expect(() => propose('1 fixture 1 cells 2-5 level 10% to 70% track')).toThrow(/protected.*level/i);
      expect(() => propose('3 fixture 1 cell 1 level 80% only')).toThrow(/protected.*level/i);
      expect(() => propose('1 fixture 1 cell 1 level 80% only')).not.toThrow();
      expect(() => propose('2 fixture 1 cell 1 color #ff0088 track')).not.toThrow();
      expect(() => propose('4 fixture 1 cell 1 level 80% track')).not.toThrow();
    }
    expect(s).toEqual(original);
    expect(() => editTracking(s.cues, { ...assistant, index: 1, attr: 'cell:3:level', value: 0.4 })).toThrow(/protected.*level/i);
    expect(() => editTracking(s.cues, { ...operator, index: 1, attr: 'cell:3:level', value: 0.4 })).not.toThrow();
  });

  it('keeps an unlocked end boundary when clearing it would extend an earlier protected hold', () => {
    for (const attr of ['level', 'cell:3:level', 'pan'] as Attribute[]) {
      const first = editTracking(rig().cues, { ...operator, attr, index: 0, value: 0 });
      const cues = editTracking(first, { ...operator, attr, index: 2, operation: 'release', protect: false });
      expect(() => editTracking(cues, { ...assistant, attr, index: 2, operation: 'clear' })).toThrow(/protected.*cue 1/i);
      const next = editTracking(cues, { ...assistant, attr, index: 2, value: 0.6, operation: 'only' });
      expect(traceFixture(next, 'strip', attr).map(move => move?.value)).toEqual([0, 0, 0.6, null]);
      const manual = editTracking(cues, { ...operator, attr, index: 2, operation: 'clear' });
      expect(traceFixture(manual, 'strip', attr)[3]?.value).toBe(0);
    }
  });
});
