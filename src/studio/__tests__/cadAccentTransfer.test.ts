import { expect, it } from 'vitest';
import { cadChannel } from '../cadChannels';
import { activeFixtureIds, prepareProduction, readScoreStyle, virtualReplacements } from '../cadProduction';
import { readCadReview, saveCadReview } from '../cadReviewFile';
import { cadTimeline } from '../cadTimeline';
import { History } from '../history';
import { type Show, validateShow } from '../model';
import { applyCadRevision, defaultCad } from '../mvrCad';
import { sampleCadCue } from '../mvrCadPreview';
import { inspectMvr } from '../mvrScene';
import { buildPatch, encodeDmx } from '../patch';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture } from '../presets';
import { fieldKept, fieldSource } from '../programFields';
import { serializeTourShow } from '../tourShow';

const id = 'flash';
const index = 3;
const accent = { mode: 'strobe', rate: 13, duty: 0.36, tube: 0.72 } as const;
const drawing = (s: Show) => exportPortablePlot(s.fixtures, s.venue, s.set);
const style = (name: string) => readScoreStyle({ commands: ['rescore ' + name] });

// Independent of role lookup and the production encoder. Rate, duration and
// tube are CH6/16/13 on STRIKE and CH5/4/7 on JDC1, relative to start 41.
// 13 Hz maps to 128 in 6..250 (1..25 Hz) and 132 in 10..250 (0.5..25 Hz).
const strike = { slots: [6, 16, 13], values: [128, 92, 184] };
const jdc = { slots: [5, 4, 7], values: [132, 92, 184] };

function checkFrame(show: Show, reference: typeof strike) {
  const recall = sampleCadCue(show, { index }, 0.25);
  expect(recall.outputAim.get(id)?.strobe).toEqual(accent);
  const frame = encodeDmx(buildPatch(show.fixtures), recall.frame.rgb, false, recall.outputAim);
  // One universe. Skip the eight-byte header and two-byte universe number.
  expect([...frame.slice(8, 10)]).toEqual([0, 1]);
  expect(reference.slots.map(slot => frame[10 + 40 + slot - 1])).toEqual(reference.values);
}

it('carries an operator flash through two rescores, a three-way MVR move and a single reversible mode change', async () => {
  const rig = createShow('blank');
  rig.fixtures = [applyPersonality(
    fixture('spot', 'truss', 0.3, 0.2, 0.4, { id, name: 'Flash', dmxChannel: 41 }),
    factory.find(p => p.catalog === 'color-strike-m-30')!, true,
  )];
  const edit = new History(prepareProduction(rig, new Map(), 'prism').show);
  const base = await inspectMvr(drawing(edit.show), rig.venue, edit.show);
  const remote = structuredClone(edit.show);
  remote.fixtures[0].x = 0.55;
  edit.show.fixtures[0].x = 0.45;
  const layer = edit.show.cues[index].layers.find(l => l.target === 'truss')!;
  layer.strobe = { ...accent };
  edit.commit('operator');

  function checkSource(show: Show) {
    const lead = show.cues[index].layers.find(l => l.id === layer.id)!;
    expect(lead.strobe).toEqual(accent);
    expect(fieldSource(lead, 'strobe')).toBe('operator');
    expect(fieldKept(lead, 'strobe')).toBe(true);
    expect(fieldSource(lead, 'colors')).toBe('assistant');
    return lead.colors;
  }

  const local = prepareProduction(edit.show, new Map(), style('ice')).show;
  expect(checkSource(local)).not.toEqual(checkSource(edit.show));
  checkFrame(local, strike);
  const history = new History(local);
  const original = serializeTourShow(local);
  const active = activeFixtureIds(local);
  const study = await inspectMvr(drawing(remote), local.venue, local);
  const settings = { ...defaultCad, base };
  const conflict = applyCadRevision(local, study, settings);
  expect(conflict.unresolved).toBe(1);
  expect(conflict.differences[0]).toMatchObject({ field: 'xyz', branch: 'conflict', selected: false });
  const decisions = new Map([['0/xyz', 'returned' as const]]);
  const file = await saveCadReview(local, study, { ...settings, decisions }, {
    choices: new Map([[id, 'jdc1-normal-23']]), style: style('velvet'), originalLooks: new Set(),
  });
  const restored = await readCadReview(file, local, study, base);
  const revision = applyCadRevision(local, study, { ...restored, base });
  expect(revision.unresolved).toBe(0);
  const plan = restored.production!;
  const review = prepareProduction(revision.show, plan.choices, plan.style, undefined, active);
  const next = review.show;
  expect(next.fixtures[0].x).toBeCloseTo(0.55);
  expect(next.fixtures[0]).toMatchObject({ id, enabled: false, personality: { catalog: 'jdc1-normal-23' } });
  expect(checkSource(next)).not.toEqual(checkSource(local));

  const audition = (show: Show) => virtualReplacements(active, show, review.auditionIds);
  const preview = audition(next);
  checkFrame(preview, jdc);
  // Drive both players from the top through the preceding cues and fades.
  const run = cadTimeline(local, preview, index, { audio: 'clock', sensitivity: 1 }, 0.25, true);
  expect(run.current.historyFrames).toBe(1800);
  for (let tick = 0; tick < 4; tick++) {
    const sample = tick ? run.next() : run.current;
    const packet = run.channels();
    expect(packet.at).toBeCloseTo(52.5 + tick * 0.025);
    expect(sample.before.aim.get(id)?.strobe).toEqual(accent);
    expect(sample.after.aim.get(id)?.strobe).toEqual(accent);
    expect(strike.slots.map(n => cadChannel(packet, n - 1).from)).toEqual(strike.values);
    expect(jdc.slots.map(n => cadChannel(packet, n - 1).to)).toEqual(jdc.values);
  }
  expect(serializeTourShow(history.show)).toBe(original);
  history.show = next;
  history.commit();
  const approved = serializeTourShow(history.show);
  history.move(false);
  expect(history.undoable).toBe(false);
  expect(serializeTourShow(history.show)).toBe(original);
  checkSource(history.show);
  checkFrame(history.show, strike);
  history.move(true);
  expect(history.redoable).toBe(false);
  expect(serializeTourShow(history.show)).toBe(approved);

  const reopened = validateShow(JSON.parse(serializeTourShow(history.show)));
  checkSource(reopened);
  checkFrame(audition(reopened), jdc);
  // The audition must never enable the actual replacement, even after reload.
  expect(reopened.fixtures[0].enabled).toBe(false);
  const patch = buildPatch(reopened.fixtures);
  const white = new Map([[id, Uint8Array.of(255, 255, 255)]]);
  expect(encodeDmx(patch, white).slice(50, 73)).toEqual(new Uint8Array(23));
  // Supplying a previous aim must hold only the tilt axis. The shutter,
  // plate, duration and tube must all remain dark despite a stale accent.
  const held = encodeDmx(patch, white, false, new Map([[id, { pan: 0, tilt: 0, strobe: accent }]]));
  expect(held[50]).toBe(128);
  expect(held.slice(51, 73)).toEqual(new Uint8Array(22));
});
