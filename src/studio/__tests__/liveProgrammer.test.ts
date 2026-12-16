import { describe, expect, it } from 'vitest';
import { LiveProgrammer, heldValues, previewCommand } from '../liveProgrammer';
import { createShow, fixture } from '../presets';
import { editTracking } from '../tracking';

function example() {
  const show = createShow('blank');
  show.fixtures = [fixture('strip', 'center', 0.5, 0.5, 0.5, { id: 'apron', ledCount: 4 })];
  show.cues = editTracking(show.cues, {
    index: 0,
    id: 'apron',
    attr: 'level',
    value: 0.32,
    operation: 'track',
    owner: 'operator',
  });
  return show;
}
describe('Live programmer command isolation', () => {
  it('only holds typed values, even when a cue already owns the parent level', () => {
    const s = example(),
      saved = JSON.stringify(s);
    const first = previewCommand(s, 0, 'Fixture 1.2 Thru 1.4 At 75');
    const next = previewCommand(s, 0, 'At color #20abcd', first);
    const values = heldValues(next)!.get('apron')!;
    expect(values.level).toBeUndefined();
    expect(values.cells?.get(3)).toEqual({ level: 0.75, color: '#20abcd' });
    expect(values.cells?.has(1)).toBe(false);
    const deselect = previewCommand(s, 0, 'Clear', next);
    const inactive = previewCommand(s, 0, 'Clear', deselect);
    expect(inactive.held.every((h) => !h.active)).toBe(true);
    expect(heldValues(inactive)).toEqual(heldValues(next));
    expect(heldValues(previewCommand(s, 0, 'Clear', inactive))).toBeUndefined();
    expect(JSON.stringify(s)).toBe(saved);
  });
  it('requires a deliberate first selection and refuses storage or command batches', () => {
    const s = example();
    expect(() => previewCommand(s, 0, 'At 100')).toThrow(/select/i);
    const first = previewCommand(s, 0, 'Fixture 1 At 30');
    for (const bad of [
      'Store Cue 1',
      'Fixture 1 At 20\nStore Cue 1',
      'Delete Group 2',
      'At 180',
      'At zoom 45',
      'Master 1 At 100',
      '/Fixtures/1',
    ]) {
      expect(() => previewCommand(s, 0, bad, first), bad).toThrow();
    }
    expect(heldValues(first)!.get('apron')).toEqual({ level: 0.3 });
    expect(new LiveProgrammer().renderer).toBeUndefined();
  });
});
