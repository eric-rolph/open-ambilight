import { describe, expect, it } from 'vitest';
import { createShow } from '../presets';
import { taskGuides } from '../taskGuides';

describe('Task guides', () => {
  it('uses the selected strip length and never assumes a rig has moving heads', () => {
    const show = createShow('strip120');
    show.fixtures[0].ledCount = 73;
    const song = taskGuides(show).find((item) => item.id === 'song')!;
    expect(song.note).toContain('73 pixels');
    expect(song.steps.map((row) => row[0])).toContain('media');
    const stack = taskGuides(show).find((item) => item.id === 'theatre')!;
    expect(stack.steps.map(([id]) => id)).toContain('balance');
    expect(stack.steps.map(([id]) => id)).not.toContain('marks');
  });
  it('puts rig setup first on an empty plot and cue work first for a numbered stack', () => {
    const show = createShow('theatre');
    show.cues[0].callNumber = 0.5;
    const original = structuredClone(show);
    expect(taskGuides(show)[0].id).toBe('theatre');
    expect(taskGuides({ ...show, fixtures: [] }).map((g) => g.id)).toEqual(['rig']);
    expect(show).toEqual(original);
  });
  it('offers motion preparation for compatible movers and keeps existing marks reviewable', () => {
    const show = createShow('strip120');
    const unit = show.fixtures[0];
    const canReview = () =>
      taskGuides(show)
        .find((g) => g.id === 'theatre')!
        .steps.some(([id]) => id === 'marks');
    unit.kind = 'moving_head';
    expect(canReview()).toBe(true);
    unit.optic = 'hybrid';
    expect(canReview()).toBe(false);
    show.cues[0].marks = { [unit.id]: { mode: 'early', delay: 0, duration: 1, settle: 0, lanes: ['pan'] } };
    expect(canReview()).toBe(true);
  });
});
