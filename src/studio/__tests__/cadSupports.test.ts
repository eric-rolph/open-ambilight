import { expect, it } from 'vitest';
import { createPiece } from '../scenic';
import { createShow, fixture } from '../presets';
import { inspectMvr, type MvrStudy } from '../mvrScene';
import { exportPortablePlot, scenicPieceId } from '../portablePlot';
import { applyCadRevision, defaultCad, deliveryEvidence } from '../mvrCad';
import { saveCadReview, readCadReview } from '../cadReviewFile';
import { moveHung } from '../hanging';
import { stableUuid } from '../mvr';
import { supportIndex } from '../cadSupports';
import { mvrDraft, sceneGroups, groupKey } from '../mvrDraft';
import { localPieceId } from '../mvrHangs';
import { compareMvr } from '../mvrCompare';

async function rehearsal() {
  const s = createShow('blank');
  s.fixtures = ['a', 'b', 'c'].map((id, i) =>
    fixture('moving_head', 'truss', 0.3 + i * 0.2, 0.2, 0.4, { id, name: id, dmxChannel: 1 + i * 10 }),
  );
  s.set = ['alpha', 'beta', 'gamma'].map((id, i) => ({
    ...createPiece('truss', s.venue),
    id,
    name: 'Pod',
    hung: i === 0 ? ['a', 'c'] : i === 1 ? ['b'] : undefined,
  }));
  const base = await inspectMvr(exportPortablePlot(s.fixtures, s.venue, s.set), s.venue, s);
  const incoming = structuredClone(base);
  delete incoming.rig!.deliveredHangs;
  function attach(i: number, key: string) {
    // Siblings share an immutable parsed path. Fork it before moving one row.
    incoming.rig!.cadParents![i] = incoming.rig!.cadParents![i].concat(
      { kind: 'Truss', uuid: scenicPieceId(key), name: 'Another name' },
      { kind: 'GroupObject', name: 'Pod' },
    );
  }
  return { s, base, incoming, attach, options: { ...defaultCad, base, hang: true } };
}

it('swaps memberships in place, preserving pose, unrelated order, and the entire score', async () => {
  const { s, incoming, attach, options } = await rehearsal();
  attach(0, 'beta');
  attach(1, 'alpha');
  const original = structuredClone(s);
  const plan = applyCadRevision(s, incoming, options);
  expect(plan.differences.map((d) => [d.field, d.branch, d.before, d.after])).toEqual([
    ['hang', 'returned', 'Pod · set 1', 'Pod · set 2'],
    ['hang', 'returned', 'Pod · set 2', 'Pod · set 1'],
  ]);
  expect(plan).toMatchObject({
    changed: 2,
    unresolved: 0,
    impact: { cues: 0, steps: 0, rows: [], adjusted: 0 },
  });
  expect(plan.show.set!.map((p) => p.hung)).toEqual([['c', 'b'], ['a'], undefined]);
  expect(plan.show.fixtures).toEqual(s.fixtures);
  expect(plan.show.cues).toEqual(s.cues);
  const moved = moveHung(
    plan.show,
    plan.show.set!.map((p, i) => (i === 1 ? { ...p, x: p.x + 0.1 } : p)),
  );
  expect(moved.fixtures[0].x).toBeGreaterThan(s.fixtures[0].x);
  expect(moved.fixtures.slice(1)).toEqual(s.fixtures.slice(1));
  expect(s).toEqual(original);
});

it('protects a changed local hang even with an exact position match, including resume and explicit exclusion', async () => {
  const { s, base, incoming, attach, options } = await rehearsal();
  s.set![0].hung = ['c'];
  s.set![2].hung = ['a'];
  attach(0, 'beta');
  expect(applyCadRevision(s, incoming)).toMatchObject({ changed: 0, unresolved: 0 });
  expect(applyCadRevision(s, incoming, options)).toMatchObject({ changed: 0, unresolved: 1 });
  const choices = { ...options, decisions: new Map([['0/hang', 'returned' as const]]) };
  expect(applyCadRevision(s, incoming, { ...choices, excluded: new Set([0]) }).changed).toBe(0);
  const saved = await saveCadReview(s, incoming, choices);
  const resumed = await readCadReview(saved, s, incoming, base);
  const after = applyCadRevision(s, incoming, { ...resumed, base });
  expect(after.show.set![1].hung).toEqual(['b', 'a']);
  expect(after.show.set![2]).not.toHaveProperty('hung');
  incoming.rig!.cadParents![0][1].uuid = scenicPieceId('alpha');
  await expect(readCadReview(saved, s, incoming, base)).rejects.toThrow(/same returned MVR/);
  expect(applyCadRevision(s, incoming, options).differences[0]).toMatchObject({
    branch: 'studio',
    selected: false,
  });
});

it('keeps the nearest unknown parent, never grants a more distant parent or infers a detach from flat XML', async () => {
  const { s, base, incoming, attach, options } = await rehearsal();
  expect(applyCadRevision(s, incoming, options).changed).toBe(0);
  attach(0, 'beta');
  const parents = incoming.rig!.cadParents![0];
  parents.push({ kind: 'SceneObject', name: 'Pod' });
  const unknown = applyCadRevision(s, incoming, options);
  expect(unknown.supportNotes[0].text).toMatch(/ambiguous/);
  expect(unknown.differences).toHaveLength(0);
  parents.pop();
  delete base.rig!.deliveredHangs;
  expect(applyCadRevision(s, incoming, options)).toMatchObject({ changed: 0, unresolved: 1 });
  s.set![1].fixtureId = 'a';
  expect(applyCadRevision(s, incoming, options).supportNotes[0].text).toMatch(/Anchor/);
});

it('rejects a different original with the same plot hash and honors an explicit release on a fresh export', async () => {
  const { s, base, incoming, attach, options } = await rehearsal();
  attach(0, 'beta');
  const copy = structuredClone(s);
  copy.set![0].hung = ['c'];
  const released = await inspectMvr(exportPortablePlot(copy.fixtures, copy.venue, copy.set), s.venue, s);
  expect(released.rig!.currentPlot).toBe(base.rig!.currentPlot);
  expect(deliveryEvidence(incoming, released)).toBe('mismatch');
  expect(() => applyCadRevision(s, incoming, { ...options, base: released })).toThrow(
    /different lighting revision/,
  );
  const detached = applyCadRevision(s, released, options);
  expect(detached.show.set![0].hung).toEqual(['c']);
  expect(detached.differences[0].after).toBe('No support');
});

it('recognizes imported aliases but rejects collisions with a Studio piece', async () => {
  const { s } = await rehearsal();
  const uuid = scenicPieceId('beta');
  s.set![0].id = 'mvr-' + uuid;
  const data: Pick<NonNullable<MvrStudy['rig']>, 'cadParents'> = {
    cadParents: [[{ kind: 'Truss', uuid, name: 'Pod' }]],
  };
  expect(supportIndex(s).drawing(data, 0, stableUuid('a'))?.problem).toMatch(/ambiguous/);
  s.set![1].id = 'different';
  expect(supportIndex(s).drawing(data, 0, stableUuid('a'))?.piece).toBe(0);
});

it('restores ordered links in a fresh production and retains public scene identities through two exchanges', async () => {
  const { s } = await rehearsal();
  s.set![0].hung = ['c', 'a'];
  const original = structuredClone(s);
  const plot = exportPortablePlot(s.fixtures, s.venue, s.set);
  const data = await inspectMvr(plot, s.venue);
  const load = (d: MvrStudy) => mvrDraft(createShow('blank'), d, 'both', new Set(sceneGroups(d).keys()));
  const first = load(data);
  expect(first.links).toEqual({ restored: 3, available: 3, missing: 0 });
  expect(first.next.set!.map((p) => p.hung)).toEqual([['c', 'a'], ['b'], undefined]);
  const roundtrip = exportPortablePlot(first.next.fixtures, first.next.venue, first.next.set);
  const again = await inspectMvr(roundtrip, s.venue, s);
  const second = load(again);
  expect(second.next.set!.map((p) => p.id)).toEqual(first.next.set!.map((p) => p.id));
  expect(second.next.set!.map((p) => p.hung)).toEqual(first.next.set!.map((p) => p.hung));
  expect(again.rig!.deliveredHangs).toEqual(data.rig!.deliveredHangs);
  expect(compareMvr(s, roundtrip).totals.changed).toBe(0);
  expect(applyCadRevision(s, again).changed).toBe(0);
  expect(s).toEqual(original);
});

it('restores only included supports and requires opt-in to infer links from external nesting', async () => {
  const { base, incoming, attach } = await rehearsal();
  const blank = createShow('blank');
  base.items[0].category = 'selected';
  const partial = mvrDraft(blank, base, 'both', new Set([groupKey(base.items[0])]));
  expect(partial.links).toEqual({ restored: 2, available: 2, missing: 1 });
  expect(partial.next.set![0].hung).toEqual(['a', 'c']);
  expect(base.items[0].source.hung).toBeUndefined();
  attach(0, 'beta');
  const all = new Set(sceneGroups(incoming).keys());
  const preview = mvrDraft(blank, incoming, 'both', all);
  expect(preview.links).toEqual({ restored: 0, available: 1, missing: 0 });
  const linked = mvrDraft(blank, incoming, 'both', all, false, undefined, true);
  expect(linked.next.set![1].hung).toEqual(['a']);
  expect(preview.next.set![1].hung).toBeUndefined();
  expect(linked.next.fixtures).toEqual(preview.next.fixtures);
  expect(mvrDraft(blank, incoming, 'both', all, true, undefined, true).next.set![1].hung).toBeUndefined();
  expect(mvrDraft(blank, base, 'set', new Set(sceneGroups(base).keys())).next.set![0].hung).toBeUndefined();
});

it('accepts the historic hashed mesh alias but refuses duplicate exported support IDs', async () => {
  const { s } = await rehearsal();
  const p = s.set![0];
  p.id = 'mvr-' + scenicPieceId('beta');
  const key = stableUuid('a').toLowerCase();
  expect(supportIndex(s).drawing({ deliveredHangs: { [key]: localPieceId(p.id) } }, 0, key)?.piece).toBe(0);
  expect(() => exportPortablePlot(s.fixtures, s.venue, s.set)).toThrow(/shares a UUID/);
});
