import { it, expect } from 'vitest';
import { hostReader, readHostObservation, compareHostObservation } from '../consoleHost';
import { createShow } from '../presets';
import { previewCue } from '../patchSample';
import { buildPatch } from '../patch';

const hex = (bytes: Uint8Array) => Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('');
const sample = {
  schema: 'open-ambilight/ma-observation-1',
  universe: 1,
  host: '6f6e5043',
  subtype: '',
  build: '',
  showStatus: '',
  pool: '',
  page: '',
  sequence: hex(new TextEncoder().encode('Sunset "東京"')),
  currentCue: '',
  slots: '00'.repeat(512),
};

it('exports a read-only, bounded Lua component with one numeric input', () => {
  const text = hostReader(1024);
  expect(text).toContain('local u = 1024');
  expect(text).toContain('pcall(GetDMXUniverse, u, false)');
  expect(text).toContain('FileExists(file)');
  expect(text).not.toMatch(/\b(?:Cmd|SendOSC|load|loadstring|require|io|os|Set|socket|SetVar)\b/);
  for (const x of [-1, 0, 2.5, 1025, Infinity, '1; Cmd()' as unknown as number])
    expect(() => hostReader(x)).toThrow();
});

it('recognizes unavailable or malformed host evidence without inventing slot values', () => {
  const observed = readHostObservation({ ...sample, slots: '' });
  expect(observed.context.sequence).toBe('Sunset "東京"');
  expect(observed.context.host).toBe('onPC');
  expect(observed.slots.length).toBe(0);
  const show = createShow('strip120');
  expect(() => compareHostObservation(show, observed, 0, 0.5)).toThrow(/grant/);
  for (const changes of [
    { schema: 'other' },
    { universe: 1025 },
    { universe: 2.5 },
    { slots: 'F'.repeat(1023) },
    { host: 'ff' },
    { host: 4 },
    { sequence: 'not hex' },
    { slots: 'ff'.repeat(1024) },
  ]) {
    expect(() => readHostObservation({ ...sample, ...changes })).toThrow();
  }
});

it('compares a captured universe, including unpatched slots, without modifying playback', () => {
  const show = createShow('strip120');
  const original = structuredClone(show);
  const levels = previewCue(show, buildPatch(show.fixtures), 0, 0.1, false, 1);
  const same = readHostObservation({ ...sample, slots: hex(levels) });
  expect(compareHostObservation(show, same, 0, 0.1).differences).toEqual([]);
  levels[0] ^= 1;
  levels[511] = 175;
  const changed = readHostObservation({ ...sample, slots: hex(levels) });
  const result = compareHostObservation(show, changed, 0, 0.1);
  expect(result.patched).toBe(360);
  expect(result.unpatchedDifferences).toBe(1);
  expect(result.differences.map((r) => r.slot)).toEqual([1, 512]);
  expect(result.differences[0].fixture).toContain(show.fixtures[0].name);
  expect(result.differences[1]).toMatchObject({ fixture: 'Unpatched', studio: 0, desk: 175 });
  expect(() => compareHostObservation(show, { ...changed, universe: 3 }, 0, 0.1)).toThrow(/no patch/);
  expect(() => compareHostObservation(show, changed, 0, NaN)).toThrow();
  expect(show).toEqual(original);
});
