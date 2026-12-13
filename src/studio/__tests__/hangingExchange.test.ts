import { expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import {
  exportBundle,
  parseBundle,
  importBundle,
  productionZip,
  readBundle,
  hangingPositionsCsv,
} from '../bundle';
import { compareRehearsals } from '../changeBook';
import { parseRows } from '../exchange';
import { moveHung } from '../hanging';
import { mergeRig, validateShow } from '../model';
import { autoPatch, buildPatch } from '../patch';
import { preflight } from '../preflight';
import { createShow, fixture } from '../presets';
import { createPiece } from '../scenic';
import { alignSetRig } from '../setRig';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { applyTour } from '../tourShow';

function rig(prefix = 'a') {
  const s = createShow('blank');
  s.venue = { ...s.venue, width: 20, height: 10, depth: 12 };
  s.fixtures = autoPatch(
    ['Left', 'Right'].map((name, i) =>
      fixture('moving_head', 'truss', 0.4 + 0.2 * i, 0.2, 0.5, {
        id: prefix + i,
        name,
        circuit: 'Rail 1',
        watts: 120,
        cable: 8,
      }),
    ),
  );
  s.set = [
    {
      ...createPiece('truss', s.venue),
      name: 'Header',
      hung: [prefix + '1', prefix + '0'],
      y: 8.3,
    },
  ];
  return validateShow(s);
}

it('accepts venue-grounded assemblies with child housings and rejects duplicate or circular attachments', () => {
  const s = rig();
  const p = s.set![0];
  const second = createPiece('house', s.venue);
  expect(() => validateShow({ ...s, set: [p, { ...second, fixtureId: 'a0' }] })).not.toThrow();
  expect(() => validateShow({ ...s, set: [p, { ...second, hung: ['a0'] }] })).toThrow(/once/);
  expect(() => validateShow({ ...s, set: [{ ...p, fixtureId: 'a0' }] })).toThrow(/fixture-relative/i);
  for (const hung of [[], ['a1', 'a1'], [''], [0], null, {}, 'a1', Array(8193).fill('a1')])
    expect(() => validateShow({ ...s, set: [{ ...p, hung: hung as string[] }] })).toThrow(/hanging fixture/i);
});

it('preserves links after a patch reorder and flags missing fixtures without retargeting another light', () => {
  const s = rig();
  const next = mergeRig(s, [s.fixtures[1], s.fixtures[0]]);
  expect(next.set).toEqual(s.set);
  expect(parseRows(hangingPositionsCsv(next)!)[1][4]).toBe('1');
  const lost = mergeRig(next, [next.fixtures[1]]);
  expect(lost.set).toEqual(s.set);
  const review = preflight(lost, buildPatch(lost.fixtures)).find(
    (i) => i.title === 'Set pieces have missing fixtures',
  );
  expect(review).toMatchObject({
    severity: 'review',
    detail: expect.stringContaining('Header (1 missing)'),
  });
  expect(() => hangingPositionsCsv(lost)).toThrow(/Header/);
  for (const kind of ['rig', 'set', 'show'] as const)
    expect(() => exportBundle(lost, kind)).toThrow(/hanging fixture/);
  const transfer = applyTour(s, lost, {
    mode: 'identity',
    roles: {},
    pins: {},
  });
  expect(transfer.warnings.join(' ')).toContain('missing hanging fixtures');
});

it('remaps set-only links in hang order without moving the destination patch', () => {
  const src = rig(),
    dst = rig('b');
  dst.fixtures[1].x = 0.7;
  const packet = parseBundle(exportBundle(src, 'set'));
  if (packet.kind !== 'set') throw Error();
  const before = structuredClone(packet);
  expect(packet.refs.map((f) => f.id)).toEqual(['a0', 'a1']);
  const linked = importBundle(dst, packet);
  expect(linked.fixtures).toEqual(dst.fixtures);
  expect(linked.set![0].hung).toEqual(['b1', 'b0']);
  expect(() => importBundle(dst, packet, { mode: 'append' })).toThrow(/already hanging/);
  expect(() => importBundle(dst, { ...packet, refs: packet.refs.slice(1) })).toThrow(/hanging fixture/);
  const unmatched = mergeRig(dst, [dst.fixtures[1]]);
  expect(() => importBundle(unmatched, packet)).toThrow(/missing fixture/i);
  const warnings: string[] = [];
  const partial = importBundle(unmatched, packet, {
    reconcile: 'omit',
    warnings,
  });
  expect(partial.set![0].hung).toEqual(['b1']);
  expect(warnings.join(' ')).toContain('1 unmatched');
  const none = importBundle(createShow('blank'), packet, { reconcile: 'omit' });
  expect(none.set![0]).not.toHaveProperty('hung');
  expect(packet).toEqual(before);
});

it('binds a copied rig to the new lights and maintains separate links after set list alignment', () => {
  const src = rig();
  const packet = parseBundle(exportBundle(src, 'rig'));
  const next = importBundle(src, packet, { mode: 'append' });
  expect(next.set![1].id).not.toBe(src.set![0].id);
  expect(next.set![1].hung).toEqual([next.fixtures[3].id, next.fixtures[2].id]);
  expect(next.set![0].hung).toEqual(['a1', 'a0']);
  const second = rig('b');
  const list = {
    ...emptySet(),
    items: [createSetItem(src), createSetItem(second)],
  };
  const aligned = alignSetRig(parseSet(serializeSet(list)));
  expect(aligned.items[1].show.set![0].hung).toEqual(['a1', 'a0']);
  expect(list.items[1].show.set![0].hung).toEqual(['b1', 'b0']);
  expect(applyTour(src, second, { mode: 'spread', roles: {}, pins: {} }).show.set).toEqual(second.set);
});

it('reports membership changes even with identical world coordinates', () => {
  const s = rig(),
    changed = structuredClone(s);
  changed.set![0].hung = ['a0'];
  const report = compareRehearsals(s, changed);
  expect(report.rows.filter((r) => r.field === 'Hanging position')).toMatchObject([
    { before: 'Header · #2', after: 'Header · #1' },
    { before: 'Header · #1', after: 'Detached' },
  ]);
  expect(report.rows.find((r) => r.field === 'Hanging fixtures')).toMatchObject({
    area: 'Set',
    before: '2',
    after: '1',
  });
});

it('reopens the production ZIP and lists member offsets, fixture order and entered power data for the crew', async () => {
  const before = rig();
  const show = moveHung(before, [{ ...before.set![0], name: '=test', yaw: 90 }]);
  const csv = hangingPositionsCsv(show)!;
  expect(hangingPositionsCsv(show, 128)).toBeUndefined();
  expect(hangingPositionsCsv(createShow('blank'))).toBe('');
  const rows = parseRows(csv);
  expect(rows).toHaveLength(3);
  expect(rows[1].slice(1, 7)).toEqual(["'=test", show.set![0].id, '1', '2', 'Right', 'a1']);
  expect(rows[1].slice(10, 16)).toEqual(['10', '8', '4', '2', '-0.3', '0']);
  expect(rows[2].slice(18)).toEqual(['Rail 1', '120', '8']);
  const zip = productionZip(show);
  expect(strFromU8(unzipSync(zip)['lighting/hanging-positions.csv'])).toBe(csv.slice(1));
  const restored = importBundle(createShow('blank'), await readBundle(new Blob([zip])));
  expect(restored.set).toEqual(show.set);
  expect(restored.fixtures).toEqual(show.fixtures);
  const movedBack = moveHung(restored, before.set!);
  expect(hangingPositionsCsv(movedBack)).toBe(hangingPositionsCsv(before));
});
