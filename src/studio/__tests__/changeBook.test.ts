import { describe, expect, it } from 'vitest';
import { compareRehearsals as compare, filterChanges, rehearsalCsv } from '../changeBook';
import { readRehearsal } from '../changeBookFile';
import { createShow } from '../presets';
import { neutralArc } from '../arcLook';
import { validateShow } from '../model';
import { createPiece } from '../scenic';
import { makeFx } from '../fx';
import { makeExecutor } from '../executorDesign';
import { exportBundle, productionZip } from '../bundle';

describe('Rehearsal changes', () => {
  it('matches renamed and repositioned fixtures by ID without changing either show', () => {
    const old = createShow('amphitheatre'),
      next = structuredClone(old);
    const f = next.fixtures[1];
    f.name = 'House right';
    f.x = 0.324;
    f.watts = 1245;
    f.dmxUniverse = 600;
    const expected = structuredClone(next);
    const report = compare(old, validateShow(next));
    expect(report.matchedFixtures).toBe(400);
    expect(report.rows.some((row) => row.kind !== 'Changed')).toBe(false);
    expect(report.rows).toContainEqual(
      expect.objectContaining({
        id: f.id,
        area: 'Patch',
        field: 'DMX start',
        after: expect.stringContaining('U600'),
      }),
    );
    expect(report.rows).toContainEqual(expect.objectContaining({ field: 'Watts', after: '1245 W' }));
    expect(report.rows).toContainEqual(
      expect.objectContaining({
        field: 'Position X / elevation / depth',
        after: expect.stringContaining(' m'),
      }),
    );
    expect(next).toEqual(expected);
  });
  it('distinguishes replacement from reorder and ignores rank shifts caused by insertion', () => {
    const old = createShow(),
      next = structuredClone(old);
    next.fixtures.unshift({ ...next.fixtures[0], id: 'new', dmxUniverse: 77 });
    expect(compare(old, next).rows.filter((r) => r.kind === 'Moved')).toHaveLength(0);
    const previous = next.fixtures[1].id;
    next.fixtures[1].id = 'replacement';
    [next.fixtures[2], next.fixtures[3]] = [next.fixtures[3], next.fixtures[2]];
    const report = compare(old, next);
    expect(report.rows.filter((r) => r.kind === 'Moved')).toHaveLength(2);
    expect(report.rows.find((r) => r.id === previous)?.kind).toBe('Removed');
    expect(report.rows.find((r) => r.id === 'replacement')?.kind).toBe('Added');
  });
  it('shows DMX conflicts and reflects anchored geometry moves when resizing the venue', () => {
    const old = createShow();
    old.set = [{ ...createPiece('box', old.venue), fixtureId: old.fixtures[0].id }];
    const next = structuredClone(old);
    next.venue.width += 5;
    next.fixtures[1].dmxChannel = next.fixtures[0].dmxChannel;
    next.fixtures[1].dmxUniverse = next.fixtures[0].dmxUniverse;
    const report = compare(old, next);
    expect(report.issues.length).toBeGreaterThan(0);
    expect(report.rows.some((r) => r.area === 'Set' && r.field.includes('World position'))).toBe(true);
    expect(report.rows.some((r) => r.area === 'Patch' && r.field === 'Patch checks')).toBe(true);
  });
  it('distinguishes a 65% layer from a 65% arc and identifies named focus changes', () => {
    const old = createShow();
    old.cues[1].layers[0].level = 0.4;
    const next = structuredClone(old);
    const q = next.cues[1];
    q.layers[0].level = 0.65;
    q.arc = { ...neutralArc(), level: 65, palette: 'jade', locked: true };
    q.trigger = { kind: 'beats', value: 4 };
    q.focus[next.fixtures[0].id] = { pan: 12, tilt: -8 };
    const report = compare(old, validateShow(next));
    const levels = filterChanges(report.rows, 'Layers', 'Changed', 'cue 2 65%');
    expect(levels).toContainEqual(expect.objectContaining({ field: 'Level', before: '40%', after: '65%' }));
    expect(report.rows).toContainEqual(
      expect.objectContaining({ area: 'Song arc', field: 'Level', after: '65%' }),
    );
    expect(report.rows).toContainEqual(expect.objectContaining({ area: 'Focus', after: '12° / -8°' }));
    expect(report.rows.some((r) => r.field === 'Resolved colors')).toBe(true);
    expect(report.rows.some((r) => r.field === 'Trigger' && r.after === '4 beats')).toBe(true);
  });
  it('includes playbacks, take events, effects, color ownership and song timing', () => {
    const old = createShow();
    old.effects = [makeFx('haze', 0, old.duration, old.bpm)];
    old.executors = [makeExecutor(8, old.cues.slice(1, 3))];
    const next = structuredClone(old);
    next.executors![0].steps[1].layers[0].keepColor = true;
    next.take = [{ executor: next.executors![0].id, at: 1.5, action: 'go' }];
    next.effects![0].start = 2;
    next.beatOffset = 0.184;
    const { rows } = compare(old, validateShow(next));
    expect(rows).toContainEqual(
      expect.objectContaining({ area: 'Playbacks', field: 'Keep Color', after: 'On' }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ area: 'Playbacks', kind: 'Added', after: '1.5 s · Playback 8 · go' }),
    );
    expect(rows).toContainEqual(expect.objectContaining({ area: 'Visual FX', field: 'Start', after: '2 s' }));
    expect(rows).toContainEqual(
      expect.objectContaining({ area: 'Show', field: 'Beat Offset', after: '0.184 s' }),
    );
  });
  it('can read whole shows, production JSON and ZIP without false-positive changes', async () => {
    const show = createShow('strip120');
    show.cues[0].layers[0].keepColor = true;
    for (const packet of [JSON.stringify(show), exportBundle(show, 'show'), productionZip(show)]) {
      const earlier = await readRehearsal(new Blob([packet]));
      expect(compare(earlier, show).rows).toEqual([]);
    }
    await expect(readRehearsal(new Blob([exportBundle(show, 'rig')]))).rejects.toThrow(/complete Studio/);
    await expect(readRehearsal(new Blob(['broken']))).rejects.toThrow(/Unable to read/);
    await expect(readRehearsal(new Blob([JSON.stringify({ ...show, cues: [] })]))).rejects.toThrow();
  });
  it('protects spreadsheet exports, quotes text and restricts output to matching records', () => {
    const old = createShow(),
      next = structuredClone(old);
    next.name = ' =Private, "Name"';
    next.cues[0].notes = '@danger';
    next.cues[1].notes = 'private';
    const report = compare(old, next);
    const csv = rehearsalCsv(report, filterChanges(report.rows, 'Cues', '', 'danger'));
    expect(csv).toContain(`"'@danger"`);
    expect(csv).toContain(`"' =Private, ""Name"""`);
    expect(csv).not.toContain('private');
  });
});
