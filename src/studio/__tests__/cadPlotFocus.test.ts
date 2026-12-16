import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { adoptPlotFocus, plotFocusConflict, plotFocusEqual, plotFocusLabel } from '../cadPlotFocus';
import { applyCadRevision, defaultCad } from '../mvrCad';
import { lightingLayerId, readMvrDocument, stableUuid } from '../mvr';
import { inspectMvr } from '../mvrScene';
import { exportPortablePlot, sceneryLayerId, scenicPieceId } from '../portablePlot';
import { createShow } from '../presets';
import { createPiece } from '../scenic';
import { fieldKept, recordEdits } from '../programFields';
import type { MvrFocusPoint, Show } from '../model';

const scene = 'GeneralSceneDescription.xml';
const a = stableUuid('Focus A'),
  b = stableUuid('Focus B');
const name = 'Bridge & stairs';
const world = [0, 1, 0, -1, 0, 0, 0, 0, 1, 1000, 600, 50];
const target = (uuid = a): MvrFocusPoint => ({ uuid, name, world: [...world] });

function production() {
  const show = createShow('arena');
  show.fixtures = show.fixtures.slice(0, 3);
  for (const [i, fixture] of show.fixtures.entries()) {
    fixture.focus = 'Soloist ' + (i + 1);
    fixture.mvr = { sourceId: fixture.id, focusPoint: target(i === 2 ? b : a) };
  }
  const prior = structuredClone(show.cues);
  show.cues[0].focus[show.fixtures[0].id] = { pan: 28, tilt: 12 };
  recordEdits({ cues: prior }, show, 'operator');
  return show;
}

function archive(show: Show) {
  return exportPortablePlot(show.fixtures, show.venue, show.set);
}

// A CAD editor stripped Studio metadata and nested the shared target under a
// rotated transform. Its local X displacement becomes world Y in millimetres.
function returned(source: Uint8Array, position: number) {
  const files = unzipSync(source);
  const xml = strFromU8(files[scene])
    .replace(/<UserData>.*?<\/UserData>/s, '')
    .replace(
      /<FocusPoint .*?<\/FocusPoint>/,
      `<GroupObject uuid="${stableUuid('group')}"><Matrix>{0,1,0}{-1,0,0}{0,0,1}{1000,500,0}</Matrix><ChildList><FocusPoint uuid="${a.toUpperCase()}" name="Bridge &amp; stairs"><Matrix>{1,0,0}{0,1,0}{0,0,1}{${position},0,50}</Matrix></FocusPoint></ChildList></GroupObject>`,
    );
  return zipSync({ ...files, [scene]: strToU8(xml) });
}

describe('Plot target ownership and export', () => {
  it('uses world distance, basis tolerance, labels and case-insensitive identity independently', () => {
    const {
      fixtures: [f, g, other],
    } = production();
    const p = g.mvr!.focusPoint!;
    p.uuid = a.toUpperCase();
    p.world[0] += 1e-6;
    p.world[9] += 0.0008;
    expect(plotFocusEqual(f, g)).toBe(true);
    expect(plotFocusEqual(f, other)).toBe(false);
    p.world[10] += 0.0008;
    expect(plotFocusEqual(f, g)).toBe(false);
    p.world = [...world];
    p.world[0] += 1.1e-6;
    expect(plotFocusEqual(f, g)).toBe(false);
    p.world = [...world];
    p.name = 'New mark';
    expect(plotFocusEqual(f, g)).toBe(false);
    expect(plotFocusLabel(g)).toContain('New mark');
    expect(plotFocusLabel(g)).toContain('1000, 600, 50 mm');
    expect(plotFocusLabel(g)).toContain(p.uuid);
  });

  it('never revives a copied label or target and preserves the local mount basis', () => {
    const {
      fixtures: [f, g, moved],
    } = production();
    g.mvr!.sourceId = f.id;
    g.mvr!.fixtureId = 'Parent number';
    g.mvr!.basis = world.slice(0, 9);
    expect(plotFocusEqual(f, g)).toBe(false);
    expect(plotFocusLabel(g)).not.toContain(name);
    const adopted = adoptPlotFocus(g, moved);
    expect(adopted.focus).toBe(g.focus);
    expect(adopted.mvr).toEqual({ sourceId: g.id, basis: world.slice(0, 9), focusPoint: target(b) });
    expect(adopted.mvr!.focusPoint!.world).not.toBe(moved.mvr!.focusPoint!.world);
    expect(adoptPlotFocus(adopted, g).mvr).toEqual({ sourceId: g.id, basis: world.slice(0, 9) });
    expect(g.mvr!.sourceId).toEqual(f.id);
  });

  it('keeps each local role on strict reload when a shared UUID has two case spellings', () => {
    const show = production();
    show.fixtures[1].mvr!.focusPoint!.uuid = a.toUpperCase();
    expect(plotFocusConflict(show)).toBeUndefined();
    const reloaded = readMvrDocument(archive(show), show.venue);
    expect(reloaded.fixtures.map((f) => f.focus)).toEqual(show.fixtures.map((f) => f.focus));
    expect(reloaded.fixtures.every((f, i) => plotFocusEqual(f, show.fixtures[i]))).toBe(true);
  });

  it('prevents split definitions even within comparison tolerance, plus collisions in the exported scene', () => {
    const show = production();
    const [one, two, three] = show.fixtures;
    two.mvr!.focusPoint!.world[10] += 0.0001;
    two.mvr!.focusPoint!.uuid = a.toUpperCase();
    expect(plotFocusEqual(one, two)).toBe(true);
    expect(plotFocusConflict(show)).toMatch(/shared/i);
    expect(() => archive(show)).toThrow(/conflicting/i);
    two.mvr!.focusPoint = target();
    two.mvr!.focusPoint!.name = 'Different';
    expect(plotFocusConflict(show)).toContain(two.name);
    two.mvr!.focusPoint = target();
    const platform = createPiece('box', show.venue);
    show.set = [platform];
    for (const id of [lightingLayerId, sceneryLayerId, scenicPieceId(platform.id), stableUuid(three.id)]) {
      one.mvr!.focusPoint = target(id.toUpperCase());
      expect(plotFocusConflict(show)).toMatch(/UUID/);
    }
    delete show.set;
    one.mvr!.focusPoint = target(sceneryLayerId);
    expect(plotFocusConflict(show)).toBeUndefined();
  });
});

describe('Three-way plot target revision', () => {
  it('reviews nested targets independently of role, placement and protected cue focuses', async () => {
    const show = production();
    const original = structuredClone(show);
    const delivered = archive(show);
    const base = await inspectMvr(delivered, show.venue, show);
    const incoming = await inspectMvr(returned(delivered, 108), show.venue, show);
    expect(incoming.rig?.cadMatch).toBe(true);
    const review = applyCadRevision(show, incoming, { ...defaultCad, base, plotFocus: false });
    expect(review.changed).toBe(0);
    expect(review.differences.map((d) => [d.field, d.branch, d.selected])).toEqual([
      ['plotFocus', 'returned', false],
      ['plotFocus', 'returned', false],
    ]);
    const options = { ...defaultCad, base, plotFocus: true, reaim: true };
    const approved = applyCadRevision(show, incoming, options);
    expect(approved.focusConflict).toBeUndefined();
    expect(approved.changed).toBe(2);
    expect(approved.impact.rows).toHaveLength(0);
    const result = approved.show;
    expect(result.fixtures.map((f) => f.mvr!.focusPoint!.world[10])).toEqual([608, 608, 600]);
    expect(result.cues).toEqual(original.cues);
    expect(fieldKept(result.cues[0], 'focus')).toBe(true);
    expect(result.fixtures.map((f) => f.focus)).toEqual(original.fixtures.map((f) => f.focus));
    const reloaded = readMvrDocument(archive(result), result.venue);
    expect(reloaded.fixtures.map((f) => f.mvr!.focusPoint)).toEqual(
      result.fixtures.map((f) => f.mvr!.focusPoint),
    );
    expect(reloaded.fixtures.map((f) => f.focus)).toEqual(original.fixtures.map((f) => f.focus));
    expect(applyCadRevision(result, incoming, options).changed).toBe(0);
    expect(show).toEqual(original);
  });

  it('blocks a partial move of a shared mark and keeps both linked rows available for review', async () => {
    const show = production();
    const delivered = archive(show);
    const base = await inspectMvr(delivered, show.venue, show);
    const incoming = await inspectMvr(returned(delivered, 120), show.venue, show);
    const result = applyCadRevision(show, incoming, {
      ...defaultCad,
      base,
      plotFocus: true,
      excluded: new Set([1]),
    });
    expect(result.focusConflict).toMatch(/shared/i);
    expect(result.differences.map((d) => d.selected)).toEqual([true, false]);
    expect(result.show).toBe(show);
  });

  it('checks a retained fixture missing from CAD and accepts a distinct target for its former partner', async () => {
    const show = production();
    const base = await inspectMvr(archive(show), show.venue, show);
    const cad = structuredClone(show);
    cad.fixtures.splice(1, 1);
    const moved = cad.fixtures[0].mvr!.focusPoint!;
    moved.world[9] += 500;
    const options = { ...defaultCad, base, plotFocus: true, pairing: { picks: new Map(), retain: true } };
    const partial = await inspectMvr(archive(cad), show.venue, show);
    const blocked = applyCadRevision(show, partial, options);
    expect(blocked.focusConflict).toMatch(/shared/i);
    expect(blocked.show).toBe(show);
    moved.uuid = stableUuid('separate apron mark');
    const split = await inspectMvr(archive(cad), show.venue, show);
    const approved = applyCadRevision(show, split, options);
    expect(approved.focusConflict).toBeUndefined();
    expect(approved.show.fixtures[0].mvr!.focusPoint).toEqual(moved);
    expect(approved.show.fixtures.slice(1)).toEqual(show.fixtures.slice(1));
    const reopened = readMvrDocument(archive(approved.show), show.venue);
    expect(reopened.fixtures.map((f) => f.mvr!.focusPoint!.uuid)).toEqual([moved.uuid, a, b]);
  });

  it('keeps local-only plot labels and treats identical edits as already reconciled', async () => {
    const show = production();
    const base = await inspectMvr(archive(show), show.venue, show);
    show.fixtures[2].mvr!.focusPoint!.name = 'Director’s mark';
    const options = { ...defaultCad, base, plotFocus: true };
    const local = applyCadRevision(show, base, options);
    expect(local.differences).toMatchObject([{ row: 2, branch: 'studio', selected: false }]);
    expect(local.show).toBe(show);
    const same = await inspectMvr(archive(show), show.venue, show);
    const both = applyCadRevision(show, same, options);
    expect(both.differences).toHaveLength(0);
    expect(both.changed).toBe(0);
  });

  it('asks about a conflicting reassignment and can adopt a deletion without disturbing local notes', async () => {
    const show = production();
    const base = await inspectMvr(archive(show), show.venue, show);
    const cad = structuredClone(show);
    cad.fixtures[0].mvr!.focusPoint = target(b);
    delete cad.fixtures[1].mvr!.focusPoint;
    const incoming = await inspectMvr(archive(cad), show.venue, show);
    expect(incoming.rig?.cadBase).toBe(true);
    show.fixtures[0].mvr!.focusPoint = target(stableUuid('director mark'));
    const options = { ...defaultCad, plotFocus: true, base };
    const conflict = applyCadRevision(show, incoming, options);
    expect(conflict.unresolved).toBe(1);
    expect(conflict.differences[0]).toMatchObject({
      field: 'plotFocus',
      branch: 'conflict',
      selected: false,
    });
    const approved = applyCadRevision(show, incoming, {
      ...options,
      decisions: new Map([['0/plotFocus', 'returned']]),
    });
    expect(approved.unresolved).toBe(0);
    expect(approved.show.fixtures[0].mvr!.focusPoint).toEqual(target(b));
    expect(approved.show.fixtures[1].mvr?.focusPoint).toBeUndefined();
    const reloaded = readMvrDocument(archive(approved.show), show.venue);
    expect(reloaded.fixtures.map((f) => f.mvr?.focusPoint?.uuid)).toEqual([b, undefined, b]);
    expect(reloaded.fixtures.map((f) => f.focus)).toEqual(show.fixtures.map((f) => f.focus));
    expect(approved.show.cues).toEqual(show.cues);
  });
});
