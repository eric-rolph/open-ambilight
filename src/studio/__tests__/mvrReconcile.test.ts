import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { createShow, fixture } from '../presets';
import { exportPortablePlot } from '../portablePlot';
import { inspectMvr } from '../mvrScene';
import { applyCadRevision, defaultCad, deliveryEvidence } from '../mvrCad';
import { along, axes } from '../heads';
import { productionNightfall } from '../nightfallRig';
import { sampleCadCue } from '../mvrCadPreview';
import type { Show } from '../model';

function rig() {
  const show = createShow('blank');
  show.cues = show.cues.slice(0, 1);
  show.fixtures = [fixture('moving_head', 'truss', 0.5, 0.15, 0.4, { id: 'abc', name: 'Key' })];
  show.cues[0].focus = { abc: { pan: 0, tilt: 0 } };
  return show;
}
function plot(show: Show, external = false) {
  const bytes = exportPortablePlot(show.fixtures, show.venue, show.set);
  if (!external) return bytes;
  const map = unzipSync(bytes);
  const key = 'GeneralSceneDescription.xml';
  map[key] = strToU8(strFromU8(map[key]).replace(/<UserData>.*?<\/UserData>/s, ''));
  return zipSync(map, { level: 1 });
}
async function studies(original: Show, local: Show, returned: Show) {
  const base = await inspectMvr(plot(original), local.venue, local);
  const data = await inspectMvr(plot(returned, true), local.venue, local);
  return { base, data };
}

describe('three-way CAD reconciliation', () => {
  it('accepts independent edits, protects local edits and requires a choice for divergent edits', async () => {
    const original = rig(),
      local = rig(),
      returned = rig();
    Object.assign(local.fixtures[0], { name: 'Local', x: 0.45, rotation: 20 });
    Object.assign(returned.fixtures[0], { x: 0.55, dmxChannel: 51 });
    const { base, data } = await studies(original, local, returned);
    const options = { ...defaultCad, base, name: true, patch: true };
    const plan = applyCadRevision(local, data, options);
    expect(plan.unresolved).toBe(1);
    expect(plan.differences.map((d) => [d.field, d.branch, d.selected])).toEqual([
      ['xyz', 'conflict', false],
      ['axes', 'studio', false],
      ['name', 'studio', false],
      ['patch', 'returned', true],
    ]);
    expect(plan.show.fixtures[0]).toMatchObject({
      x: 0.45,
      rotation: 20,
      name: 'Local',
      dmxChannel: 51,
      enabled: false,
    });
    const solved = applyCadRevision(local, data, {
      ...options,
      decisions: new Map([
        ['0/xyz', 'returned'],
        ['0/name', 'returned'],
      ]),
    });
    expect(solved.unresolved).toBe(0);
    expect(solved.show.fixtures[0]).toMatchObject({ name: 'Key', rotation: 20, dmxChannel: 51 });
    expect(solved.show.fixtures[0].x).toBeCloseTo(0.55);
    expect(local.fixtures[0]).toMatchObject({ name: 'Local', x: 0.45, rotation: 20, enabled: true });
    expect(applyCadRevision(local, data, { ...options, excluded: new Set([0]) })).toMatchObject({
      changed: 0,
      unresolved: 0,
    });
  });
  it('distinguishes two delivered revisions even when all UUIDs, modes and addresses match', async () => {
    const show = rig(),
      original = plot(show);
    const key = 'GeneralSceneDescription.xml';
    const files = unzipSync(original);
    const base = await inspectMvr(original, show.venue, show);
    expect(base.rig?.deliveredPlot).toBeTruthy();
    expect(base.rig?.currentPlot).toBe(base.rig?.deliveredPlot);
    files[key] = strToU8(strFromU8(files[key]).replace('name="Key"', 'name="Key from CAD"'));
    const incoming = await inspectMvr(zipSync(files), show.venue, show);
    expect(deliveryEvidence(incoming, base)).toBe('matched');
    const stale = structuredClone(show);
    stale.fixtures[0].x += 0.02;
    const older = await inspectMvr(plot(stale), show.venue, show);
    expect(older.rig?.cadBase).toBe(true);
    expect(deliveryEvidence(incoming, older)).toBe('mismatch');
    expect(() => applyCadRevision(show, incoming, { ...defaultCad, base: older })).toThrow(
      /different lighting revision/,
    );
    const selected = applyCadRevision(show, incoming, { ...defaultCad, base, name: true });
    expect(selected.show.fixtures[0].name).toBe('Key from CAD');
    expect(deliveryEvidence(base, older)).toBe('unconfirmed');
    const stripped = await inspectMvr(plot(stale, true), show.venue, show);
    expect(deliveryEvidence(stripped, base)).toBe('unconfirmed');
    expect(deliveryEvidence(incoming, stripped)).toBe('mismatch');
  });
  it('refuses to treat an unrelated or misaligned original as the common ancestor', async () => {
    const original = rig(),
      local = rig(),
      returned = rig();
    original.fixtures[0].id = 'other';
    const { base, data } = await studies(original, local, returned);
    expect(() => applyCadRevision(local, data, { ...defaultCad, base })).toThrow(/original/i);
    expect(() => applyCadRevision(local, data, { ...defaultCad, base: { ...data, floor: 12 } })).toThrow(
      /original/i,
    );
  });
  it('supports intact Studio metadata in both archives and auditions isolated playback steps', async () => {
    const original = rig(),
      local = rig(),
      returned = rig();
    local.executors = [
      {
        id: 'solo',
        slot: 4,
        name: 'Recall',
        mode: 'manual',
        beat: 1,
        level: 1,
        attack: 0,
        release: 0,
        blend: 'replace',
        motion: true,
        exclusive: 0,
        steps: [structuredClone(local.cues[0])],
      },
    ];
    returned.fixtures[0].depth = 0.45;
    const base = await inspectMvr(plot(original), local.venue, local);
    const data = await inspectMvr(plot(returned), local.venue, local);
    expect(data.rig?.cadBase).toBe(true);
    expect(data.rig?.cadMatch).toBeFalsy();
    const plan = applyCadRevision(local, data, { ...defaultCad, base, reaim: true });
    expect(plan.impact).toMatchObject({ steps: 1, cues: 1, adjusted: 2 });
    expect(plan.show.executors?.[0].steps[0].focus.abc.tilt).toBeGreaterThan(0);
    const row = plan.impact.rows[1];
    expect(row.slot).toBe(4);
    const before = sampleCadCue(local, row, 0.5),
      after = sampleCadCue(plan.show, row, 0.5);
    expect(before.age).toBe(after.age);
    expect(before.frame.rgb.get('abc')).toEqual(after.frame.rgb.get('abc'));
    expect(local.executors[0].steps[0].focus.abc.tilt).toBe(0);
  });
  it('leaves a local-only position alone and does not manufacture a conflict for identical concurrent edits', async () => {
    const original = rig(),
      local = rig(),
      returned = rig();
    local.fixtures[0].x = 0.45;
    returned.fixtures[0].name = local.fixtures[0].name = 'Both';
    const { base, data } = await studies(original, local, returned);
    const plan = applyCadRevision(local, data, { ...defaultCad, base, name: true });
    expect(plan.show).toBe(local);
    expect(plan.unresolved).toBe(0);
    expect(plan.differences).toHaveLength(1);
    expect(plan.differences[0]).toMatchObject({ field: 'xyz', branch: 'studio', selected: false });
  });
  it('keeps the deck hit for an eligible move without changing locked or carried focuses', async () => {
    const original = rig(),
      local = rig(),
      returned = rig();
    returned.fixtures[0].x = 0.56;
    const c = local.cues[0];
    local.cues.push(
      { ...structuredClone(c), id: 'locked', time: 3, program: { pinned: ['focus'] } },
      {
        ...structuredClone(c),
        id: 'carried',
        time: 6,
        tracking: { abc: { pan: { kind: 'move', owner: 'operator', value: 23 } } },
      },
    );
    const { base, data } = await studies(original, local, returned);
    const passive = applyCadRevision(local, data, { ...defaultCad, base });
    expect(passive.show.cues).toEqual(local.cues);
    const plan = applyCadRevision(local, data, { ...defaultCad, base, reaim: true });
    expect(plan.impact).toMatchObject({ adjusted: 1, skipped: 2, cues: 3 });
    const f = plan.show.fixtures[0];
    const ray = axes(f, plan.show.cues[0].focus.abc).ray;
    const hit = along(f, local.venue, ray, ((1 - f.y) * local.venue.height) / ray.y);
    expect(hit.x).toBeCloseTo(0.5, 7);
    expect(hit.depth).toBeCloseTo(0.4, 7);
    expect(plan.show.cues.slice(1)).toEqual(local.cues.slice(1));
    expect(local.cues[0].focus.abc).toEqual({ pan: 0, tilt: 0 });
  });
  it('reconciles 400 fixtures by identity across a reordered tour return', async () => {
    const original = productionNightfall(false, 'redrocks'),
      local = structuredClone(original),
      returned = structuredClone(original);
    local.fixtures[0].name = 'Keep me';
    returned.fixtures[1].x += 0.01;
    returned.fixtures.reverse();
    const { base, data } = await studies(original, local, returned);
    const result = applyCadRevision(local, data, { ...defaultCad, base, name: true });
    expect(result).toMatchObject({ changed: 1, unresolved: 0, matched: 400 });
    expect(result.show.fixtures[0].name).toBe('Keep me');
    expect(result.show.fixtures[1].x).toBeCloseTo(local.fixtures[1].x + 0.01);
    expect(result.show.cues).toEqual(local.cues);
    expect(result.impact.cues).toBeGreaterThan(0);
  }, 20000);
});
