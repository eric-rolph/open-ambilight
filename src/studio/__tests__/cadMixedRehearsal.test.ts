import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { projectWallFrame } from '../../walls/demo';
import { wallLayout } from '../../walls/panelPlot';
import { arrange } from '../../walls/score';
import { attributeSource } from '../attributeSource';
import { cadChannel } from '../cadChannels';
import { reviewPairs, type PairingDecisions } from '../cadPairing';
import { activeFixtureIds, prepareProduction, virtualReplacements } from '../cadProduction';
import { readCadReview, saveCadReview } from '../cadReviewFile';
import { cadTimeline } from '../cadTimeline';
import { reviseWall } from '../cadWallSource';
import { moveHung } from '../hanging';
import { History } from '../history';
import { validateShow, type Show } from '../model';
import { stableUuid } from '../mvr';
import { applyCadRevision, defaultCad } from '../mvrCad';
import { inspectMvr } from '../mvrScene';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { exportPortablePlot, scenicPieceId } from '../portablePlot';
import { createShow, fixture } from '../presets';
import { fieldKept, fieldSource } from '../programFields';
import { bindWall, projectWall } from '../projectWall';
import { createPiece } from '../scenic';
import { serializeTourShow } from '../tourShow';
import { editTrackingBatch } from '../tracking';

const mode = (key: string) => factory.find(p => p.catalog === key)!;
const newcomer = stableUuid('guest rail');
const archive = (s: Show) => exportPortablePlot(s.fixtures, s.venue, s.set);

function festival() {
  const s = createShow('blank');
  s.master = 1;
  s.duration = 16;
  s.cues = s.cues.slice(0, 4).map((cue, i) => ({ ...cue, time: 4 * i, fade: 0 }));
  const key = fixture('moving_head', 'truss', .5, .2, .5, {
    id: 'key', name: 'Key', mvr: {
      sourceId: 'key', focusPoint: {
        uuid: stableUuid('solo'), name: 'Solo', world: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
      },
    },
  });
  s.fixtures = [
    applyPersonality(key, mode('rivale-65'), true),
    fixture('strip', 'rim', .5, .45, .4, { id: 'rail', ledCount: 3, dmxChannel: 66 }),
    ...['left', 'right'].map((id, i) => fixture('matrix', 'center', .35 + i * .3, .5, .9,
      { id, name: id, ledCount: 16, dmxChannel: 75 + i * 48 })),
    fixture('spot', 'floor', .75, .9, .2, { id: 'retire', dmxChannel: 171 }),
  ];
  s.set = ['front', 'rear'].map((id, i) => ({
    ...createPiece('truss', s.venue), id, name: 'Pod', ...(i ? {} : { hung: ['key', 'retire'] }),
  }));
  s.beatOffset = 0;
  s.beatSha256 = '2'.repeat(64);
  return prepareProduction(s, new Map(), 'prism').show;
}

// Synthetic CAD return without Studio metadata. The first fixture inherits a
// 250 mm translation through a group on another truss, with both pods named alike.
function drawing(source: Show, chart: string) {
  const s = structuredClone(source);
  s.fixtures[0] = applyPersonality(s.fixtures[0], mode(chart), true);
  s.fixtures[0].mvr!.focusPoint!.world[9] = 450;
  s.fixtures[2].x -= .1;
  s.fixtures[4] = { ...s.fixtures[1], id: newcomer, dmxChannel: 201 };
  const files = unzipSync(exportPortablePlot(s.fixtures, s.venue));
  const scene = 'GeneralSceneDescription.xml';
  files[scene] = strToU8(strFromU8(files[scene])
    .replace(/<UserData>.*?<\/UserData>/s, '')
    .replace(/<Fixture .*?<\/Fixture>/s, node =>
      '<Truss uuid="' + scenicPieceId('rear') + '" name="Pod"><ChildList>' +
      '<GroupObject uuid="' + stableUuid('clamp') + '" name="Clamp">' +
      '<Matrix>{1,0,0}{0,1,0}{0,0,1}{250,0,0}</Matrix><ChildList>' + node +
      '</ChildList></GroupObject></ChildList></Truss>'));
  return zipSync(files);
}

function program(source: Show) {
  const h = new History(structuredClone(source));
  const s = h.show;
  s.fixtures[0].mvr!.focusPoint!.world[9] = 150;
  s.cues[0].focus.key = { pan: 12, tilt: 6 };
  s.cues[1].fade = 1.25;
  const [a, b] = arrange();
  s.wallScore = bindWall(s, {
    format: 'open-ambilight/walls-1', mask: 1, mix: 60, mesh: true,
    scenes: [{ ...a, pinned: true }, { ...b, time: 4.625, transition: 'dip' }],
  });
  const at = { id: 'rail', owner: 'operator', index: 0, operation: 'track' } as const;
  s.cues = editTrackingBatch(s.cues, [
    { ...at, id: 'key', attr: 'fixedGobo', value: 'rivale-65:2' },
    { ...at, attr: 'cell:2:color', value: '#00ff00' },
    { ...at, attr: 'cell:2:level', value: 1 },
    { ...at, attr: 'cell:2:color', value: '#0000ff', operation: 'only', index: 1 },
    { ...at, attr: 'cell:2:level', value: .6, operation: 'only', index: 1 },
  ]);
  h.commit('operator');
  return h.show;
}

function protectedFields(s: Show, chart: string) {
  const [key, rail] = s.fixtures;
  expect(s.cues[0].focus.key).toEqual({ pan: 12, tilt: 6 });
  expect(s.cues[1].fade).toBe(1.25);
  for (const [cue, field] of [[s.cues[0], 'focus'], [s.cues[1], 'fade']] as const) {
    expect(fieldSource(cue, field)).toBe('operator');
    expect(fieldKept(cue, field)).toBe(true);
  }
  expect(attributeSource(s, 2, key, 'fixedGobo')).toMatchObject({
    protected: true, effective: { owner: 'operator', index: 0, value: chart + ':2' },
  });
  for (const [i, kind, color, level] of [[1, 'move', '#0000ff', .6], [2, 'restore', '#00ff00', 1]] as const)
    for (const [field, value] of [['cell:2:color', color], ['cell:2:level', level]] as const)
      expect(attributeSource(s, i, rail, field)).toMatchObject({
        protected: true, effective: { owner: 'operator', index: i, kind, value },
      });
}

it('reconciles a nested truss, a disputed mark and a changed rig without losing operator edits', async () => {
  const source = festival();
  const edits = program(source);
  const local = prepareProduction(edits, new Map(), 'ice').show;
  protectedFields(local, 'rivale-65');
  expect(local.cues[2].layers).not.toEqual(edits.cues[2].layers);
  const history = new History(local);
  const before = serializeTourShow(local);
  const base = await inspectMvr(archive(source), local.venue, local);
  const incoming = drawing(source, 'rivale-42');
  const revised = await inspectMvr(incoming, local.venue, local);
  expect(revised.fixtureErrors).toEqual([]);
  const pairing: PairingDecisions = {
    picks: new Map<number, number | 'add'>([[0, 0], [4, 'add']]), retain: false,
    templates: new Map([[4, 1]]), supports: new Map([[4, 1]]), retire: new Set([4]),
  };
  const incompatible = await inspectMvr(drawing(source, 'rogue-r2x-wash-15'), local.venue, local);
  expect(incompatible.fixtureErrors).toEqual([]);
  expect(reviewPairs(local, incompatible, { picks: new Map(), retain: false }).exceptions[0])
    .toMatchObject({ incoming: 0, owner: 0, candidates: [] });
  expect(() => reviewPairs(local, incompatible, pairing)).toThrow(/verified/);
  const options = { ...defaultCad, base, pairing, plotFocus: true, hang: true, reaim: true };
  const conflict = applyCadRevision(local, revised, options);
  expect(conflict.unresolved).toBe(1);
  expect(conflict.differences).toEqual(expect.arrayContaining([
    expect.objectContaining({ row: 0, field: 'plotFocus', branch: 'conflict', selected: false }),
    expect.objectContaining({ row: 0, field: 'hang', branch: 'returned', selected: true }),
    expect.objectContaining({ row: 0, field: 'xyz', branch: 'returned', selected: true }),
  ]));
  const settings = { ...options, decisions: new Map([['0/plotFocus', 'returned' as const]]) };
  const production = { choices: new Map(), style: 'velvet', originalLooks: new Set<string>(), wall: { mode: 'keep' as const } };
  await expect(saveCadReview(local, revised, options, production)).rejects.toThrow(/conflicts/);
  const file = await saveCadReview(local, revised, settings, production);
  const stale = structuredClone(local);
  stale.cues[1].fade = 1.5;
  await expect(readCadReview(file, stale, revised, base)).rejects.toThrow(/exact Studio show/);
  const restored = await readCadReview(file, local, revised, base);
  const revision = applyCadRevision(local, revised, { ...restored, base });
  expect(revision.unresolved).toBe(0);
  expect([...revision.requiredModes]).toEqual([['key', 'rivale-42']]);
  expect(revision.impact.rows[0]).toMatchObject({ index: 0, focuses: 1, skipped: 1 });
  const active = activeFixtureIds(local);
  const draft = restored.production!;
  const score = prepareProduction(revision.show, revision.requiredModes, draft.style, undefined, active);
  expect(score.show.cues[2].layers).not.toEqual(local.cues[2].layers);
  const result = reviseWall(local, score.show, draft.wall);
  expect(result.report).toMatchObject({ moved: 1, locked: 2, pinned: 1, changed: 0 });
  const next = result.show;
  expect(next.fixtures.map(f => f.id)).toEqual(['key', 'rail', 'left', 'right', newcomer]);
  expect(next.fixtures.map(f => f.enabled)).toEqual([false, true, true, true, false]);
  expect(next.set!.map(p => p.hung)).toEqual([undefined, [newcomer, 'key']]);
  expect(next.fixtures[0].mvr!.focusPoint!.world[9]).toBe(450);
  expect((next.fixtures[0].x - .5) * next.venue.width).toBeCloseTo(.25, 7);
  const lifted = moveHung(next, next.set!.map((p, i) => i ? { ...p, y: p.y + .5 } : p));
  expect((next.fixtures[0].y - lifted.fixtures[0].y) * next.venue.height).toBeCloseTo(.5, 7);
  expect(lifted.fixtures.slice(1, 4)).toEqual(next.fixtures.slice(1, 4));
  expect(wallLayout(next)).toEqual(wallLayout(local));
  expect(projectWall(next)).toEqual(projectWall(edits));
  protectedFields(next, 'rivale-42');

  const preview = virtualReplacements(active, next, score.auditionIds);
  expect(preview.fixtures.at(-1)!.enabled).toBe(false);
  const music = { audio: 'clock' as const, sensitivity: 1 };
  const timeline = cadTimeline(local, preview, 1, music, 0, true);
  expect(timeline.current.historyFrames).toBe(160);
  for (let i = 0; i <= 50; i++) {
    const sample = i ? timeline.next() : timeline.current;
    const packet = timeline.channels();
    expect(packet.at).toBeCloseTo(4 + i / 40, 9);
    expect(projectWallFrame(local, projectWall(local)!, packet.at))
      .toEqual(projectWallFrame(next, projectWall(next)!, packet.at));
    // Rivale fixed wheel detent 2 moves U1.035 → U1.024. The rail still
    // starts at 66, with the second emitter on U1.069–071.
    expect(cadChannel(packet, 34).from).toBe(24);
    expect(cadChannel(packet, 23).to).toBe(24);
    const cell = [68, 69, 70].map(slot => cadChannel(packet, slot));
    expect(cell.map(c => c.channel)).toEqual([69, 70, 71]);
    expect(cell.map(c => c.from)).toEqual(cell.map(c => c.to));
    if (i % 25 === 0) {
      const rgb = [[0, 255, 0], [0, 128, 77], [0, 0, 153]][i / 25];
      expect(cell.map(c => c.from)).toEqual(rgb);
      for (const frame of [sample.before, sample.after])
        expect([...frame.rgb.get('rail')!.slice(3, 6)]).toEqual(rgb);
    }
  }
  const restoredCell = cadTimeline(local, preview, 2, music, .75, true).channels();
  expect([68, 69, 70].map(slot => cadChannel(restoredCell, slot).to)).toEqual([0, 255, 0]);
  expect(serializeTourShow(history.show)).toBe(before);
  history.show = next;
  history.commit();
  const approved = serializeTourShow(history.show);
  history.move(false);
  expect(history.undoable).toBe(false);
  expect(serializeTourShow(history.show)).toBe(before);
  history.move(true);
  expect(serializeTourShow(history.show)).toBe(approved);
  const reopened = validateShow(JSON.parse(approved));
  protectedFields(reopened, 'rivale-42');
  for (const plot of [incoming, archive(reopened)]) {
    const again = await inspectMvr(plot, reopened.venue, reopened);
    const repeat = applyCadRevision(reopened, again, { ...defaultCad, hang: true, plotFocus: true });
    expect(repeat).toMatchObject({ changed: 0, unresolved: 0 });
    expect(repeat.show).toBe(reopened);
  }
});
