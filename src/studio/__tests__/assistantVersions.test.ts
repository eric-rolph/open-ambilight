import { afterEach, expect, it, vi } from 'vitest';
import { festivalNightfall } from '../../walls/rig';
import {
  checkAnchor, exportVersions, importVersions, readRehearsal, readVersion, rehearsal, rehearsalBase, transferSource, writeRehearsal,
} from '../assistantVersions';
import { History } from '../history';
import { validateShow } from '../model';
import { createShow } from '../presets';
import { buildPlan } from '../showPlan';

const pos = { cue: 1, layer: 0, fixture: 2 };
const text = 'cue current layer current gold';
const step = rehearsal(text, pos);
const base = '2'.repeat(64);
const item = { base, draft: step, project: 'home', name: 'Second sun', created: 123, colors: ['#aabbcc'], cue: 1, time: 9 };

afterEach(() => vi.unstubAllGlobals());

it('matches a new copy of the same festival stage and distinguishes changes to the show and project', async () => {
  const show = festivalNightfall();
  const key = await rehearsalBase('festival', show);
  expect(await rehearsalBase('festival', festivalNightfall(), undefined, true)).toBe(key);
  expect(await rehearsalBase('festival', validateShow(JSON.parse(JSON.stringify(show))))).toBe(key);
  expect(await rehearsalBase('other', show)).not.toBe(key);
  show.cues[6].layers[0].level *= 0.5;
  expect(await rehearsalBase('festival', show)).not.toBe(key);
});

it('rebinds regenerated IDs only for identical factory copies, including fixture references', async () => {
  const a = createShow('theatre'), b = createShow('theatre');
  a.cues[0].layers[0].mask = [a.fixtures[1].id];
  b.cues[0].layers[0].mask = [b.fixtures[1].id];
  const factory = (show: typeof a) => rehearsalBase('demo', show, undefined, true);
  expect(await rehearsalBase('demo', a)).not.toBe(await rehearsalBase('demo', b));
  expect(await factory(a)).toBe(await factory(b));
  b.cues[0].layers[0].mask = [b.fixtures[0].id];
  expect(await factory(a)).not.toBe(await factory(b));
});

it('stores bounded history with selection and scope but no prompts, acknowledgements or model details', () => {
  const bin = new Map();
  vi.stubGlobal('sessionStorage', { getItem: bin.get.bind(bin), setItem: bin.set.bind(bin), removeItem: bin.delete.bind(bin) });
  const current = { ...rehearsal('cue 3-4 arc gold', pos, { first: 2, ids: [2, 3] }),
    prompt: 'PRIVATE', checked: true, request: { prompt: 'PRIVATE' } };
  writeRehearsal(base, { current, past: Array(28).fill(step), future: [step] });
  expect([...bin.values()][0]).not.toMatch(/PRIVATE|checked|request/);
  const saved = readRehearsal(base)!;
  expect(saved.current).toEqual({ text: current.text, focus: current.focus, pos });
  expect(saved.past).toHaveLength(24);
  expect(saved.future[0]).toEqual(step);
  expect(readRehearsal('different')).toBeUndefined();
  writeRehearsal(base);
  expect(readRehearsal(base)).toBeUndefined();
});

it('rejects stale targets, malformed metadata, oversized commands and invalid scopes', () => {
  const show = createShow('theatre');
  expect(() => checkAnchor(show, pos)).not.toThrow();
  expect(() => checkAnchor(show, { ...pos, fixture: 9999 })).toThrow();
  expect(() => checkAnchor(show, { ...pos, layer: 9999 })).toThrow();
  expect(readVersion(item, 'home')).toEqual(item);
  expect(() => readVersion(item, 'other')).toThrow();
  expect(() => readVersion({ ...item, colors: ['url(fake)'] }, 'home')).toThrow();
  expect(() => readVersion({ ...item, draft: { ...step, text: 'a'.repeat(241) } }, 'home')).toThrow();
  expect(() => rehearsal(text, pos, { first: 0, ids: [1] })).toThrow();
  expect(() => rehearsal(text, pos, { first: 1, ids: [1, 1] })).toThrow();
});

it('keeps a reproducible FX pattern between rehearsals while allowing a manual seed', () => {
  const show = createShow('theatre');
  const run = (extra = '') => buildPlan(show, pos, 'fx add confetti current 1' + extra).show.effects!.at(-1)!;
  const first = run();
  expect(run().seed).toBe(first.seed);
  expect(run().id).not.toBe(first.id);
  expect(run('\nfx last seed 201')).toHaveProperty('seed', 201);
});

it('transfers portable steps with anchors but excludes project state and untrusted fields', () => {
  const source = { source: base, portable: base };
  const body = exportVersions(source, [{ ...item, draft: { ...step, ...{ prompt: 'SECRET' } } }]);
  expect(body).not.toMatch(/SECRET|project|colors|approval/);
  expect(importVersions(body, source)).toEqual([{ name: item.name, draft: step, created: item.created }]);
  expect(() => importVersions(body, { source: 'other', portable: 'changed' })).toThrow(/source show/);
  expect(() => importVersions(exportVersions(source, [item, item]), source)).toThrow(/names/);
  expect(() => importVersions(body.replace(text, 'x'.repeat(241)), source)).toThrow();
});

it('allows a math library rounding difference without changing intensities or losing the show guard', async () => {
  const show = createShow();
  const layer = show.cues[0].layers[0];
  layer.level = 0.7880900011820138;
  const original = await transferSource(show);
  const body = exportVersions(original, [item]);
  const legacy = JSON.stringify({ ...JSON.parse(body), portable: undefined });
  expect(importVersions(legacy, original)).toHaveLength(1);
  layer.level = 0.7880900011820137;
  const other = await transferSource(show);
  expect(other.source).not.toEqual(original.source);
  expect(importVersions(body, other)).toHaveLength(1);
  expect(layer.level).toBe(0.7880900011820137);
  layer.level += 0.00000001;
  const changed = await transferSource(show);
  expect(() => importVersions(body, changed)).toThrow(/source show/);
});

it('distinguishes an external project save during review from local edits and undo', () => {
  const bin = new Map();
  vi.stubGlobal('localStorage', { getItem: bin.get.bind(bin), setItem: bin.set.bind(bin) });
  bin.set('slot', null);
  const local = new History(createShow(), 'slot');
  expect(local.changedElsewhere).toBe(false);
  local.show.name = 'Desk A';
  local.commit();
  expect(local.changedElsewhere).toBe(false);
  local.move(false);
  expect(local.changedElsewhere).toBe(false);
  bin.set('slot', 'updated by the second desk');
  expect(local.changedElsewhere).toBe(true);
});
