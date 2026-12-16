import { it, expect, vi } from 'vitest';
import { createShow } from '../presets';
import { makeExecutor } from '../executorDesign';
import { fieldSource, fieldKept } from '../programFields';
import { balancePlan, withBalances } from '../balancePlan';
import { balanceEdit } from '../balancePanel';
import { makeEntry, linkLayer } from '../library';
import { paletteEdit } from '../palettePrompt';

vi.mock('../ui', () => ({}));

function rig() {
  const s = createShow();
  s.executors = [makeExecutor(8, [s.cues[0]])];
  return s;
}

it('checks linked palette proposals across playbacks before changing any stage values', () => {
  const s = rig();
  const layer = s.cues[0].layers[0];
  const step = s.executors![0].steps[0].layers[0];
  const entry = makeEntry(s, 'color', 'Night', layer);
  s.library = [entry];
  linkLayer(layer, entry);
  linkLayer(step, entry);
  step.program = { fields: { colors: 'operator' } };
  const before = structuredClone(s);
  expect(() => paletteEdit(s, entry, 'teal and amber', true)).toThrow(/Playback 8.*Protected colors/);
  expect(s).toEqual(before);
  const manual = paletteEdit(s, entry, 'teal and amber', false);
  expect(fieldSource(manual.cues[0].layers[0], 'colors')).toBe('operator');
  step.program.released = ['colors'];
  const ai = paletteEdit(s, entry, 'teal and amber', true);
  expect(fieldSource(ai.cues[0].layers[0], 'colors')).toBe('assistant');
  expect(fieldSource(ai.executors![0].steps[0].layers[0], 'colors')).toBe('assistant');
});

it('protects prior manual balances during story previews and keeps mixed authors through a tour', () => {
  const s = rig();
  const manual = balanceEdit(s, balancePlan(s, ['balance cue 1 all gain 50'], 0), false);
  const proposal = balancePlan(manual, ['balance cue 1 all gain 70', 'balance playback 8 step 1 all hue 12'], 0);
  expect(() => balanceEdit(manual, proposal, true)).toThrow(/Protected balance/);
  expect(fieldKept(manual.cues[0], 'balance')).toBe(true);
  const ai = balanceEdit(manual, balancePlan(manual, ['balance playback 8 step 1 all hue 12'], 0), true);
  const transferred = withBalances(s, ai);
  expect(fieldSource(transferred.cues[0], 'balance')).toBe('operator');
  expect(fieldSource(transferred.executors![0].steps[0], 'balance')).toBe('assistant');
  expect(s.cues[0].program).toBeUndefined();
  expect(s.executors![0].steps[0].program).toBeUndefined();
});
