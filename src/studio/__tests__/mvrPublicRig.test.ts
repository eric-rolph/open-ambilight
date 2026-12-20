import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { withRigging } from '../cadSupports';
import { kineticAt, kineticToPsnTrackers } from '../kineticRig';
import { History } from '../history';
import { nightfallShowcase } from '../nightfallShowcase';
import { hang, moveHung } from '../hanging';
import { validateShow, type RigFrame, type Show } from '../model';
import { importMvr, readMvrDocument, rollBasis, stableUuid } from '../mvr';
import { applyCadRevision, defaultCad } from '../mvrCad';
import { compareMvr } from '../mvrCompare';
import { mvrDraft, sceneGroups } from '../mvrDraft';
import { inspectMvr } from '../mvrScene';
import { exportPortablePlot, scenicPieceId } from '../portablePlot';
import { createShow, fixture } from '../presets';
import { createPiece } from '../scenic';

const scene = 'GeneralSceneDescription.xml';
const clamp = stableUuid('clamp');
const options = { ...defaultCad, hang: true };
const pack = (s: Show) => exportPortablePlot(s.fixtures, s.venue, s.set);
const strip = (xml: string) => xml.replace(/<UserData>.*?<\/UserData>/s, '');
function edit(s: Show, change: (xml: string) => string) {
  const files = unzipSync(pack(s));
  files[scene] = strToU8(change(strFromU8(files[scene])));
  return zipSync(files);
}

function setup() {
  const s = createShow('blank');
  const ids = ['a', 'free', 'b'];
  const path: RigFrame[] = [
    { kind: 'GroupObject', name: 'House', uuid: stableUuid('outer'), world: [...rollBasis(22), 0, 0, 0] },
    { kind: 'Truss', name: 'Bridge', uuid: scenicPieceId('truss'), world: [...rollBasis(17), 0, 0, 2300] },
    { kind: 'GroupObject', name: 'Pod & mount', uuid: clamp, world: [...rollBasis(8), 3812.3, -17821.1, 13897.25] },
  ];
  s.set = [{ ...createPiece('truss', s.venue), name: 'Bridge', id: 'truss', hung: ['b', 'a'] }];
  s.fixtures = ids.map((id, i) => {
    const f = fixture('moving_head', 'truss', 0.4 + i * 0.1, 0.4, 0.4, { id, name: id, dmxChannel: 1 + i * 16 });
    return i === 1 ? f : withRigging(f, path);
  });
  return s;
}

it('round trips a rotated rig, mesh and nonadjacent siblings through both import routes at deck level', async () => {
  const s = setup();
  s.fixtures[0].y = 1;
  const bytes = pack(s);
  const doc = readMvrDocument(bytes, s.venue);
  expect(doc.floor).toBe(0);
  expect(doc.currentPlot).toBe(doc.deliveredPlot);
  expect(doc.deliveredHangs).toBeDefined();
  expect(importMvr(bytes, s.venue).fixtures.map(f => f.id)).toEqual(['a', 'free', 'b']);
  const data = await inspectMvr(bytes, s.venue, s);
  expect(data.sceneryErrors).toEqual([]);
  expect(data.items).toHaveLength(1);
  const flat = setup();
  flat.fixtures = flat.fixtures.map(f => withRigging(f));
  const reference = await inspectMvr(pack(flat), flat.venue);
  for (const key of ['x', 'y', 'z', 'width', 'height', 'depth'] as const)
    expect(data.items[0].source[key]).toBeCloseTo(reference.items[0].source[key], 6);
  expect(applyCadRevision(s, data, options)).toMatchObject({ changed: 0, unresolved: 0 });
  for (const [current, mode] of [[createShow('blank'), 'both'], [s, 'rig']] as const) {
    const { next } = mvrDraft(current, data, mode, new Set(sceneGroups(data).keys()));
    expect(next.set![0].hung).toEqual(['b', 'a']);
    expect(next.fixtures[0].mvr?.rigging?.at(-1)?.uuid).toBe(clamp);
    expect(compareMvr(s, pack(next)).totals.changed).toBe(0);
  }
});

it('reviews same-support hierarchy separately and preserves copied axes on explicit acceptance', async () => {
  const s = setup();
  const bytes = edit(s, strip);
  const priorBasis = [0, 1, 0, -1, 0, 0, 0, 0, 1];
  s.fixtures[0].mvr = { sourceId: 'original', basis: priorBasis };
  const data = await inspectMvr(bytes, s.venue, s);
  const review = applyCadRevision(s, data, { ...options, axes: false });
  expect(review.unresolved).toBe(1);
  expect(review.hangEdits).toHaveLength(0);
  expect(review.differences.find(d => d.field === 'hang')?.summary).toContain('hierarchy');
  const applied = applyCadRevision(s, data, { ...options, axes: false, decisions: new Map([['0/hang', 'returned']]) });
  expect(applied.show.set![0].hung).toEqual(['b', 'a']);
  expect(applied.show.fixtures[0].mvr?.basis).toEqual(priorBasis);
  expect(applied.show.fixtures[0].mvr?.rigging?.at(-1)?.uuid).toBe(clamp);
  expect(s.fixtures[0].mvr?.rigging).toBeUndefined();
});

it('preserves approved frames on missing IDs and rejects a stale manifest after a public rename', async () => {
  const s = setup();
  const base = await inspectMvr(pack(s), s.venue, s);
  const changed = await inspectMvr(edit(s, xml => xml.replace('uuid="' + clamp + '"', '')), s.venue, s);
  expect(changed.rig?.deliveredHangs).toBeUndefined();
  const result = applyCadRevision(s, changed, { ...options, base });
  expect(result.show).toBe(s);
  expect(result.supportNotes).toHaveLength(2);
  expect(result.supportNotes[0].text).toMatch(/group IDs/);
  const tampered = edit(s, xml => xml.replace('Pod &amp; mount', 'Pod 2'));
  expect(readMvrDocument(tampered, s.venue).deliveredHangs).toBeUndefined();
  expect(compareMvr(s, tampered).totals.changed).toBe(2);
});

it('rejects incompatible selections on shared groups, duplicate frames and reserved IDs', async () => {
  const s = setup();
  const base = await inspectMvr(pack(s), s.venue, s);
  const data = await inspectMvr(edit(s, xml => strip(xml).replace('Pod &amp; mount', 'Pod 2')), s.venue, s);
  expect(() => applyCadRevision(s, data, { ...options, base, excluded: new Set([2]) })).toThrow(/Conflicting CAD/);
  const applied = applyCadRevision(s, data, { ...options, base });
  expect(applied.changed).toBe(2);
  expect(applied.show.set![0].hung).toEqual(['b', 'a']);
  const f = s.fixtures[0];
  f.mvr!.rigging![2].uuid = stableUuid('free');
  expect(() => pack(s)).toThrow(/shares a UUID/);
  f.mvr!.rigging![2].uuid = stableUuid('outer');
  expect(() => validateShow(s)).toThrow();
});

it('moves public pivots with the Studio truss and forgets released clamps before relinking', async () => {
  const s = setup();
  const moved = moveHung(s, [{ ...s.set![0], x: s.set![0].x + 0.125 }]);
  const data = await inspectMvr(pack(moved), moved.venue, moved);
  const path = data.rig!.rigging![0]!;
  expect(path[0].world[9]).toBeCloseTo(0);
  expect(path[1].world[9]).toBeCloseTo(125);
  expect(path[2].world[9]).toBeCloseTo(3937.3);
  expect(compareMvr(moved, pack(moved)).totals.changed).toBe(0);
  const detached = hang(moved, 0, ['a'], 'detach');
  const relinked = hang(detached, 0, ['a'], 'link');
  expect(relinked.fixtures[0].mvr?.rigging).toBeUndefined();
  expect(relinked.fixtures[2].mvr?.rigging).toBeDefined();
  expect(readMvrDocument(pack(relinked), s.venue).deliveredHangs).toBeDefined();
});

it('retains all four Nightfall pod motions and wall parents through a full return and a set-only reload', async () => {
  const s = nightfallShowcase('redrocks');
  const original = JSON.stringify(s);
  const data = await inspectMvr(pack(s), s.venue, s);
  const pods = s.set!.filter(p => p.kinetic);
  expect(pods).toHaveLength(4);
  const names = new Map(pods.map((p) => [p.id, 'mvr-' + scenicPieceId(p.id)]));
  const selected = new Set(sceneGroups(data).keys());
  for (const mode of ['both', 'set'] as const) {
    const draft = mvrDraft(s, data, mode, selected);
    expect(draft.motionLinks).toBe(4);
    const next = draft.next;
    for (const p of pods) {
      const match = next.set!.find(n => n.id === p.id)!;
      expect(match.kinetic).toEqual(p.kinetic);
      expect(match.hung).toEqual(p.hung);
    }
    for (const wall of s.wallSurfaces!.filter(w => w.parentPieceId))
      expect(next.wallSurfaces!.find(w => w.id === wall.id)!.parentPieceId).toBe(wall.parentPieceId);
    for (const cue of s.cues) {
      const time = cue.time + 0.65;
      const a = kineticAt(s, time), b = kineticAt(next, time);
      expect(b.deltas).toEqual(a.deltas);
      expect(kineticToPsnTrackers(b, next.venue)).toEqual(kineticToPsnTrackers(a, s.venue));
      for (const p of pods) for (const id of p.hung ?? []) {
        const left = a.fixtures.find(f => f.id === id)!;
        const right = b.fixtures.find(f => f.id === id)!;
        for (const key of ['x', 'y', 'depth'] as const)
          expect(right[key]).toBeCloseTo(left[key], 6);
      }
    }
  }
  const missing = { ...data, items: data.items.filter(o => o.source.id !== names.get(pods[0].id)) };
  expect(() => mvrDraft(s, missing, 'both', selected)).toThrow(/Missing motion or video wall parent/);
  expect(JSON.stringify(s)).toBe(original);
  expect(data.items.some(o => o.source.kinetic || o.source.hung)).toBe(false);
}, 30000);

it('preserves a rotated hoist pivot, tracker index and released motion after operator commit', async () => {
  const s = setup();
  const pod = s.set![0];
  pod.yaw = 45;
  pod.kinetic = { motion: 'static' };
  s.set!.unshift(createPiece('box', s.venue));
  s.cues[0].kinetic = { truss: { roll: 30 } };
  s.cues[0].program = { origin: 'assistant', released: ['kinetic'] };
  const data = await inspectMvr(pack(s), s.venue, s);
  const selected = new Set(sceneGroups(data).keys());
  for (const mode of ['both', 'set'] as const) {
    const h = new History(s);
    h.show = mvrDraft(s, data, mode, selected).next;
    h.commit('operator');
    expect(h.show.cues[0].program).toEqual(s.cues[0].program);
    const a = kineticAt(s, 0), b = kineticAt(h.show, 0);
    expect(kineticToPsnTrackers(b, h.show.venue)).toEqual(kineticToPsnTrackers(a, s.venue));
    expect(b.fixtures[0].x).toBeCloseTo(a.fixtures[0].x, 9);
    expect(b.fixtures[0].y).toBeCloseTo(a.fixtures[0].y, 9);
    expect(b.fixtures[0].depth).toBeCloseTo(a.fixtures[0].depth, 9);
  }
  const changed = structuredClone(s);
  changed.set![1].yaw = 50;
  expect(() => mvrDraft(changed, data, 'both', selected)).toThrow(/review its pivot/);
  const partial = { ...data, items: data.items.filter(i => i.source.id === 'mvr-' + scenicPieceId(pod.id)) };
  expect(() => mvrDraft(s, partial, 'both', selected)).toThrow(/renumber motion trackers/);
  const external = await inspectMvr(edit(s, strip), s.venue, s);
  expect(mvrDraft(s, external, 'both', selected).detached).toBe(2);
  expect(mvrDraft(s, external, 'both', selected, false, undefined, true).detached).toBe(0);
});
