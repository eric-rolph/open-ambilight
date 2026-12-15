import { it, expect } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { createShow } from '../presets';
import { makeFx } from '../fx';
import {
  specialistRows,
  reviewBrief,
  specialistRevision,
  saveDirections,
  mergeDirections,
  teamDirections,
  readDirections,
  type Directions,
} from '../specialistReview';
import { defaultRecords } from '../audienceRecords';
import { buildPatch, encodeDmx } from '../patch';
import { PlayerCore } from '../playerCore';
import { recordingAnalysis } from '../nightfallRecording';

it('keeps muted and zero-level proposals, counts temporal intersections, and excludes touching windows', () => {
  const show = createShow('arena');
  const clip = makeFx('laser', 1, 10, 120, 2);
  show.effects = [
    clip,
    { ...clip, kind: 'flame', start: 3, id: '2' },
    { ...clip, kind: 'spark', start: 2, id: '3' },
    { ...clip, kind: 'firework', id: '4', enabled: false },
    { ...clip, kind: 'jet', id: '5', intensity: 0 },
  ];
  const rows = specialistRows(show);
  expect(rows.map((r) => [r.index, r.team, r.overlaps])).toEqual([
    [0, 'Laser', 1],
    [3, 'Pyro', 0],
    [4, 'Other FX', 0],
    [2, 'Pyro', 2],
    [1, 'Pyro', 1],
  ]);
});

it('reopens only exact project notes, excludes control data and refuses spoofed or stale records', async () => {
  const s = createShow('arena');
  const clip = makeFx('flame', 2, 20, 120);
  clip.name = 'Test effect';
  s.effects = [clip];
  const rev = await specialistRevision(s);
  const notes: Directions = new Map([
    [clip.id, { status: 'Discussed', owner: 'Team', note: 'Omit on matinee' }],
  ]);
  const text = saveDirections(s, rev, notes);
  expect(readDirections(s, rev, text)).toEqual(notes);
  expect(text).not.toMatch(/duration|intensity|universe|channel|target|start|timecode/);
  const brief = reviewBrief(s, rev, notes);
  expect(brief).toContain('Simulation only');
  expect(brief).toContain('Test effect');
  notes.get(clip.id)!.status = 'Omit from brief';
  expect(reviewBrief(s, rev, notes)).not.toContain('Test effect');
  expect(clip.enabled).toBe(true);
  const other = { ...s, audienceRecords: { ...defaultRecords(), site: 'Other' } };
  for (const changed of [other, { ...s, effects: [{ ...clip, start: 3 }] }, { ...s, bpm: s.bpm + 1 }]) {
    const digest = await specialistRevision(changed);
    expect(() => readDirections(changed, digest, text)).toThrow(/revision/);
  }
  for (const fields of [{ owner: ' ' }, { note: 'a\nb' }, { status: 'Approved' }, { trigger: true }]) {
    const bad = JSON.parse(text);
    Object.assign(bad.entries[0][1], fields);
    expect(() => readDirections(s, rev, JSON.stringify(bad))).toThrow();
  }
  const bad = JSON.parse(text);
  bad.entries[0][0] = '__proto__';
  expect(() => readDirections(s, rev, JSON.stringify(bad))).toThrow();
});

it('merges one team atomically with explicit conflict choices and no cross-team edits', async () => {
  const show = createShow('arena');
  show.effects = ['laser','laser','laser','laser','laser','flame'].map((kind,i) =>
    ({ ...makeFx(kind as 'laser', i, 10, 120), id: 'clip' + i }));
  const revision = await specialistRevision(show);
  const d = (owner: string) => ({ owner, note: 'Review', status: 'Needs review' as const });
  const local: Directions = new Map([
    ['clip0', d('Sam')], ['clip1', d('Ali')], ['clip2', d('Val')], ['clip3', d('Doc')], ['clip5', d('Lee')],
  ]);
  const incoming: Directions = new Map([
    ['clip0', d('Jo')], ['clip1', d('Mai')], ['clip2', d('Val')],
    ['clip3', { owner: '', note: '', status: 'Needs review' }], ['clip4', d('Sid')], ['clip5', d('Max')],
  ]);
  const full = saveDirections(show, revision, incoming);
  const partial = teamDirections(show, revision, incoming, 'Laser');
  expect(readDirections(show, revision, partial).has('clip5')).toBe(false);
  expect(readDirections(show, revision, partial).size).toBe(5);
  const preview = mergeDirections(show, revision, local, full, 'Laser');
  expect(preview).toMatchObject({ conflicts: 2, unchanged: 2, skipped: 1 });
  expect(preview.changes).toHaveLength(3);
  expect(() => preview.apply(new Map([['clip0', 'incoming']]))).toThrow(/every conflict/);
  const merged = preview.apply(new Map([['clip0','incoming'],['clip1','local']]));
  expect(merged.get('clip0')).toEqual(d('Jo'));
  expect(merged.get('clip4')).toEqual(d('Sid'));
  for (const key of ['clip1','clip2','clip3','clip5']) expect(merged.get(key)).toEqual(local.get(key));
  expect(local.get('clip0')).toEqual(d('Sam'));
  expect(local.has('clip4')).toBe(false);
  expect(mergeDirections(show, revision, local, partial, 'All').changes).toEqual(preview.changes);
  local.get('clip0')!.owner = 'Changed while reviewing';
  expect(() => preview.apply(new Map())).toThrow(/Local notes changed/);
  expect(() => mergeDirections(show, '0'.repeat(64), local, full, 'All')).toThrow(/revision/);
  expect(() => mergeDirections(show, revision, local, full.replace('Max','X'.repeat(101)), 'Laser')).toThrow(/owner/);
});

it('adding laser and pyro simulations changes no addressed Nightfall lighting bytes', () => {
  const base = productionNightfall(false, 'redrocks');
  const show = {
    ...base,
    effects: ['laser', 'flame', 'spark', 'firework'].map((k) =>
      makeFx(k as 'laser', 0, base.duration, 128, 60),
    ),
  };
  const players = [{ ...base, effects: [] }, show].map(
    (s) => new PlayerCore(s, 'timeline', (t) => recordingAnalysis(t, 1)),
  );
  const patch = buildPatch(base.fixtures);
  for (const p of players) p.command('go', 0);
  for (const ms of [0, 500, 15000, 31000, 46000, 60000]) {
    const bytes = players.map((p) => {
      const frame = p.tick(ms);
      return encodeDmx(patch, frame.rgb, false, frame.aim).slice();
    });
    expect(bytes[0].length).toBe(bytes[1].length);
    expect(bytes[0].every((v, i) => v === bytes[1][i])).toBe(true);
  }
});
