import { expect, it } from 'vitest';
import {
  audienceRevision,
  defaultRecords,
  protections,
  validateRecords,
  type AudienceRecords,
  type OccupiedArea,
} from '../audienceRecords';
import { serializeAutosave, serializeNative } from '../fixtureStorage';
import { validateShow } from '../model';
import { productionNightfall } from '../nightfallRig';
import { createShow } from '../presets';

const area: OccupiedArea = {
  name: 'Mix crew',
  kind: 'crew',
  x: -1000,
  distance: 1000,
  rise: -2,
  width: 0.1,
  depth: 1000,
  height: 2,
};
const entry = { owner: 'A'.repeat(128), reference: 'B'.repeat(500), revision: 'f'.repeat(64) };
const records = (): AudienceRecords => ({
  ...defaultRecords(),
  areas: [{ ...area }],
  date: '2028-02-29',
  notes: 'line 1\nline 2',
  entries: { stop: { ...entry } },
});

it('starts with independent empty records and accepts bounded data for each evidence topic', () => {
  const base = defaultRecords();
  expect(base).toEqual({ height: 2.4, event: '', site: '', date: '', notes: '', areas: [], entries: {} });
  validateRecords(base);
  expect(new Set(protections.map((p) => p.id)).size).toBe(protections.length);
  for (const p of protections) base.entries[p.id] = { ...entry, revision: '' };
  base.areas.push(area);
  expect(defaultRecords().entries).toEqual({});
  expect(defaultRecords().areas).toEqual([]);
  validateRecords({ ...base, height: 1 });
  validateRecords({ ...records(), height: 10, areas: Array(32).fill(area), notes: 'x'.repeat(2000) });
});

it('rejects malformed records and makes no provision for self-declared clearances', () => {
  for (const change of [
    { approved: true },
    { height: 0.999 },
    { height: 10.01 },
    { height: NaN },
    { height: '2.4' },
    { site: 'x'.repeat(129) },
    { event: 'x'.repeat(129) },
    { notes: 'x'.repeat(2001) },
    { notes: 'a\0b' },
    { date: '2025-02-29' },
    { date: '2026-04-31' },
    { date: '10/12/2026' },
    { date: '0000-01-01' },
    { date: '2026-1-2' },
    { areas: null },
    { areas: new Array(2) },
    { areas: Array(33).fill(area) },
    { entries: [] },
    { entries: null },
    { entries: { invalid: entry } },
    { entries: JSON.parse('{"__proto__":{}}') },
    { entries: { stop: null } },
    { entries: { stop: { ...entry, owner: 'x'.repeat(129) } } },
    { entries: { stop: { ...entry, reference: 'x'.repeat(501) } } },
    { entries: { stop: { ...entry, revision: 'z'.repeat(64) } } },
    { entries: { stop: { ...entry, revision: 'a'.repeat(63) } } },
    { entries: { stop: { ...entry, verified: true } } },
  ])
    expect(() => validateRecords({ ...records(), ...change } as AudienceRecords)).toThrow();
  for (const change of [
    { name: ' ' },
    { name: 'x'.repeat(129) },
    { kind: 'scenery' },
    { verified: true },
    { x: 1001 },
    { distance: -1001 },
    { rise: Infinity },
    { width: 0.09 },
    { depth: 1000.01 },
    { height: 0 },
  ])
    expect(() =>
      validateRecords({ ...records(), areas: [{ ...area, ...change } as OccupiedArea] }),
    ).toThrow();
});

it('keeps site and design revisions stable through native and pooled profile round trips', async () => {
  const original = { ...productionNightfall(false, 'redrocks'), audienceRecords: records() };
  const key = await audienceRevision(original, original.audienceRecords);
  expect(key).toMatch(/^[\da-f]{64}$/);
  for (const save of [serializeNative, serializeAutosave]) {
    const stored = JSON.parse(save(original));
    const reload = validateShow(stored);
    expect(await audienceRevision(reload, stored.audienceRecords)).toBe(key);
  }
});

it('invalidates changed show content and occupied volumes, excluding notes and evidence', async () => {
  const current = records();
  const show = { ...createShow('four'), audienceRecords: current };
  const key = await audienceRevision(show, current);
  current.notes = 'Review at rehearsal';
  current.entries.exposure = { owner: 'Specialist', reference: 'EX-02', revision: key };
  const reordered = Object.fromEntries(Object.entries(current).reverse()) as AudienceRecords;
  expect(await audienceRevision(show, reordered)).toBe(key);
  for (const change of [
    { height: 2.8 },
    { event: 'Repeat show' },
    { site: 'Site B' },
    { date: '2028-03-01' },
    { areas: [{ ...area, distance: 12 }] },
    { areas: [] },
  ])
    expect(await audienceRevision(show, { ...current, ...change })).not.toBe(key);
  const move = structuredClone(show);
  move.fixtures[0].x += 0.01;
  expect(await audienceRevision(move, current)).not.toBe(key);
  const fade = structuredClone(show);
  fade.cues[0].fade += 0.1;
  expect(await audienceRevision(fade, current)).not.toBe(key);
  const order = structuredClone(show);
  order.fixtures.reverse();
  expect(await audienceRevision(order, current)).not.toBe(key);
});
