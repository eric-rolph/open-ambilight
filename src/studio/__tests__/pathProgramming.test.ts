import { expect, it, vi } from 'vitest';
import { createShow } from '../presets';
import { askPath, makePath } from '../pathDirector';
import { localRequest } from '../directorRequest';
import { capturedPathLayer, editProgramPath, checkGeneratedPath, pathTargets } from '../pathEdit';
import { fieldKept, fieldSource, setKept } from '../programFields';

vi.mock('../directorRequest', () => ({ localRequest: vi.fn() }));

it('keeps human paths out of model calls and attributes exact and generated edits independently', async () => {
  const s = createShow('arena');
  const ctx = { venue: s.venue, bpm: s.bpm, duration: 6 };
  const where = { cue: 0, layer: 0 };
  const base = makePath('cross', ctx);
  const manual = editProgramPath(s, where, base, 'operator');
  const layer = manual.cues[0].layers[0];
  const ask = (text: string) => askPath(base, text, ctx, undefined, () => checkGeneratedPath(manual, where));
  expect((await ask('reverse')).author).toBe('operator');
  await expect(ask('Give this path more character')).rejects.toThrow(/protected/i);
  expect(localRequest).not.toHaveBeenCalled();
  setKept(layer, 'focusPath', false);
  vi.mocked(localRequest).mockResolvedValueOnce({ commands: ['reverse'] });
  const reply = await ask('Give this path more character');
  expect(reply.author).toBe('assistant');
  const next = editProgramPath(manual, where, reply.path, reply.author);
  expect(fieldSource(next.cues[0].layers[0], 'focusPath')).toBe('assistant');
  expect(fieldSource(layer, 'focusPath')).toBe('operator');
  expect(fieldKept(layer, 'focusPath')).toBe(false);
  const revised = editProgramPath(next, where, base, 'operator');
  expect(fieldKept(revised.cues[0].layers[0], 'focusPath')).toBe(true);
  expect(() => editProgramPath(revised, where, reply.path, 'assistant')).toThrow(/protected/i);
});

it('keeps captured paths and deliberate focus points from being silently masked by new AI paths', () => {
  const s = createShow('arena');
  const where = { cue: 0, layer: 0 };
  const path = makePath('arc', { venue: s.venue, bpm: s.bpm, duration: 6 });
  const [a, b] = pathTargets(s, where).available;
  const capture = capturedPathLayer(s, 0, { path, ids: [a.id] });
  expect(fieldSource(capture.cues[0].layers.at(-1)!, 'focusPath')).toBe('operator');
  expect(() => editProgramPath(capture, where, path, 'assistant')).toThrow(/protected/i);
  const first = capture.cues[0].layers[0];
  first.mask = [b.id];
  expect(() => editProgramPath(capture, where, path, 'assistant')).not.toThrow();
  first.point = { x: .3, y: .7, depth: .4 };
  setKept(first, 'point', true);
  expect(() => editProgramPath(capture, where, path, 'assistant')).toThrow(/protected/i);
  expect(() => editProgramPath(capture, where, path, 'operator')).not.toThrow();
  setKept(first, 'point', false);
  first.movement = 'hold';
  setKept(first, 'movement', true);
  expect(() => editProgramPath(capture, where, path, 'assistant')).toThrow(/protected movement/i);
});
