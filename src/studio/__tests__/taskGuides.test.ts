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
  });
  it('puts rig setup first on an empty plot and cue work first for a numbered stack', () => {
    const show = createShow('theatre');
    show.cues[0].callNumber = 0.5;
    const original = structuredClone(show);
    expect(taskGuides(show)[0].id).toBe('theatre');
    expect(taskGuides({ ...show, fixtures: [] })[0].id).toBe('rig');
    expect(show).toEqual(original);
  });
});
