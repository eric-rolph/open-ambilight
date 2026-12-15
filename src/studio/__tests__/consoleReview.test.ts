import { it, expect } from 'vitest';
import { createShow } from '../presets';
import { sequenceReview, consoleSnapshot } from '../consoleReview';

it('embeds labels as inert UTF-8 data in a read-only selected-sequence check', () => {
  const show = createShow('strip120');
  const name = 'É "]]; Cmd("Go") -- %s';
  show.cues[0].name = name;
  const script = sequenceReview(show);
  expect(script).toContain('SelectedSequence()');
  expect(script).not.toMatch(/Cmd|loadstring|load\(|io\.|os\.|Go|SendOSC/);
  const label = script.split('local expected = {')[1].split('"')[1];
  expect(label).toMatch(/^(?:\\[0-9]{3})+$/);
  expect(new TextDecoder().decode(new Uint8Array(label.split('\\').slice(1).map(Number)))).toBe(name);
});

it('compares exact labels without assigning desk numbers or playing cues', () => {
  const show = createShow('strip120');
  show.cues[0].name = 'Accent';
  show.cues[1].name = show.cues[2].name = 'Repeat';
  const original = structuredClone(show);
  const record = { kind: 'Eos event', address: '2/4.1', value: 'fire · Accent', ageMs: 150 };
  const result = consoleSnapshot(show, [
    record,
    { ...record, value: 'stop · Repeat' },
    { ...record, value: 'resume · Unknown' },
    { ...record, ageMs: 2001 },
    { kind: 'Page fader', address: '/gma3/Page1/Fader201', value: '255 raw', ageMs: 100 },
  ]);
  expect(result.lines.map((r) => r.issue)).toEqual([false, true, true, true, false]);
  expect(result.lines[0].detail).toContain('Studio label #1');
  expect(result.lines[1].detail).toContain('Ambiguous');
  expect(result.lines[4].detail).toContain('255 raw');
  expect(show).toEqual(original);
  for (const v of [
    [null],
    null,
    [{ ...record, ageMs: -1 }],
    [{ ...record, address: '/eos/cmd' }],
    [{ ...record, value: 3 }],
    Array(65).fill(record),
  ])
    expect(() => consoleSnapshot(show, v)).toThrow(/snapshot/);
});
