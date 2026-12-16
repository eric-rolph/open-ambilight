import { describe, expect, it } from 'vitest';
import { cadChannel } from '../cadChannels';
import { serializeNative } from '../fixtureStorage';
import { History } from '../history';
import { type Show, validateShow } from '../model';
import { recordingAnalysis } from '../nightfallRecording';
import { nightfallShowcase } from '../nightfallShowcase';
import { fieldSource, setKept, templateSources } from '../programFields';
import { compareScoreSample } from '../scoreSample';
import { buildPlan, planContext, UnchangedPlan } from '../showPlan';

const pos = { cue: 0, layer: 0, fixture: -1 };
const middle = 'cue "Open water" layer "Release · middle" phrase';
const strings = 'cue 1 layer "Strings · left"';
const shiftMark = strings + ' path mark 2 upstage 1 m';
const retime = middle + ' key 3 at 0.75';
const show = nightfallShowcase();
templateSources(show);

function sample(after: Show, time: number) {
  const { frame, slots, changed } = compareScoreSample(show, after, time, recordingAnalysis(time, 1), 'Motion');
  expect(frame.packet.count).toBe(40440);
  const roles = new Set<string>();
  for (let i = 0; i < frame.packet.count; i++) {
    const row = cadChannel(frame.packet, i);
    if (row.changed) roles.add(after.fixtures[row.afterOwner].personality!.channels[row.afterSlot].role);
  }
  return { roles, slots, ids: new Set([...changed].map(index => after.fixtures[index].id)) };
}

describe('Show Assistant · Nightfall motion', () => {
  it('sends a short capability summary for only requested tracks and preserves draft order', () => {
    const selected = { ...pos, cue: 6, layer: 1 };
    const draft = 'cue 1 layer 2 path mirror';
    const source = structuredClone(show);
    source.cues[6].layers[1].name = 'Private label';
    const brief = 'cue 7 layer 2 phrase key 3 level softer';
    const summary = planContext(source, selected, '', brief);
    expect(summary.length).toBeLessThan(800);
    expect(summary).toContain('Motion cue 7 layer 2 path 0 phrase 25 beats 16 keep none levels 8,8,100,');
    expect(summary).toContain('Enabled targets 16 (pan 16, tilt 16, zoom 16');
    expect(summary).not.toMatch(/Private label|night-amphitheatre|Timing edits|Motion cue 1 /);
    const combined = planContext(source, selected, draft, brief);
    expect(combined.match(/^Motion cue \d+ layer \d+/gm)).toEqual(['Motion cue 7 layer 2', 'Motion cue 1 layer 2']);
    expect(combined.endsWith('\nPrevious draft:\n' + draft)).toBe(true);
    expect(planContext(source, selected, '', 'cue 7 rename Last phrase')).toContain('Timing edits');
  });

  it('retimes and softens one named release, leaving the other banks and later bars intact', () => {
    const original = serializeNative(show);
    const plan = buildPlan(show, pos, retime + '\n' + middle + ' key 3 level 35%');
    expect(plan.position).toMatchObject({ cue: 6, layer: 1 });
    const edited = plan.show.cues[6].layers[1];
    expect(fieldSource(edited, 'choreography')).toBe('assistant');
    const expected = structuredClone(show.cues[6].layers[1].choreography!);
    Object.assign(expected.keys[2], { at: .75, level: .35 });
    expect(edited.choreography).toEqual(expected);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0].fields).toMatchObject([
      { label: expect.stringContaining('Motion key 3 · Beat'), before: '0.5 beats', after: '0.75 beats' },
      { label: expect.stringContaining('Intensity'), before: '100%', after: '35%' },
    ]);
    const time = show.cues[6].time + .75 * 60 / show.bpm;
    for (const step of plan.steps) expect(step.previewTime).toBeCloseTo(time, 9);
    const { roles, ids } = sample(plan.show, time);
    expect(roles).toContain('dimmer');
    expect(roles).toContain('zoom');
    expect(ids.size).toBe(16);
    expect(ids).toEqual(new Set(edited.mask));
    expect(sample(plan.show, time + 4 * 60 / show.bpm).slots).toBe(0);
    expect(serializeNative(show) === original).toBe(true);
  });

  it('moves one focus mark in metres and changes only the six selected heads’ pan and tilt', () => {
    const plan = buildPlan(show, pos, shiftMark);
    const before = show.cues[0].layers[2], after = plan.show.cues[0].layers[2];
    expect(fieldSource(after, 'focusPath')).toBe('assistant');
    expect(fieldSource(after, 'choreography')).toBe('template');
    expect(after.choreography).toEqual(before.choreography);
    expect(plan.changes[0].fields).toMatchObject([
      { label: expect.stringContaining('Focus mark 2'), before: '10.08 m', after: '11.08 m' },
    ]);
    const time = before.focusPath!.keys[1].time;
    expect(plan.steps[0].previewTime).toBeCloseTo(time, 9);
    const { roles, ids } = sample(plan.show, time);
    expect(roles).toEqual(new Set(['pan', 'panFine', 'tilt', 'tiltFine']));
    expect(ids.size).toBe(6);
    expect(ids).toEqual(new Set(before.mask));
  });

  it('previews intensity on the beat and keyed zoom on the arc’s slower movement clock', () => {
    const plan = buildPlan(show, pos, strings + ' phrase key 2 level 30%\n' + strings + ' phrase key 2 zoom 8');
    const beat = 60 / show.bpm;
    expect(plan.steps[0].previewTime).toBeCloseTo(beat, 9);
    expect(plan.steps[1].previewTime).toBeCloseTo(beat / (show.cues[0].arc!.motion / 100), 9);
    expect(plan.show.cues[0].layers[2].choreography!.keys[1]).toMatchObject({ level: .3, zoom: 8 });
  });

  it('holds the preview at the first selected mark and refuses partially matched cue ranges', () => {
    const pair = shiftMark.replace('cue 1', 'cue 1-2');
    const plan = buildPlan(show, pos, pair);
    expect(plan.changes.map(change => change.cue)).toEqual([0, 1]);
    expect(plan.steps[0].freezePreview).toBe(true);
    expect(plan.steps[0].previewTime).toBe(show.cues[0].layers[2].focusPath!.keys[1].time);
    expect(() => buildPlan(show, pos, pair.replace('1-2', '1-3'))).toThrow(/no matching.*cue 3/i);
    const locked = structuredClone(show);
    locked.cues[1].arc!.locked = true;
    expect(() => buildPlan(locked, pos, pair)).toThrow(/Protected/);
    expect(locked.cues[0]).toEqual(show.cues[0]);
  });

  it('can still key intensity when Song arc holds movement and keyed zoom is unavailable', () => {
    const held = structuredClone(show);
    held.cues[0].arc!.motion = 0;
    expect(() => buildPlan(held, pos, strings + ' phrase key 2 zoom 8')).toThrow(/motion at zero/i);
    const plan = buildPlan(held, pos, strings + ' phrase key 2 level 50%');
    expect(plan.steps[0].previewTime).toBeCloseTo(60 / show.bpm, 9);
    expect(plan.show.cues[0].layers[2].choreography!.keys[1].level).toBe(.5);
  });

  it('keeps a mixed path and phrase proposal together across export, reopen and a single undo', () => {
    const history = new History(structuredClone(show));
    const plan = buildPlan(history.show, pos, [
      shiftMark, middle + ' over 8 beats', middle + ' once', middle + ' key 3 ease hold',
    ].join('\n'));
    const phrase = plan.show.cues[6].layers[1].choreography!;
    expect(phrase).toMatchObject({ beats: 8, loop: false });
    expect(phrase.keys[2]).toMatchObject({ at: .25, ease: 'hold' });
    expect(phrase.keys.at(-1)!.at).toBe(8);
    const saved = serializeNative(plan.show);
    history.show = validateShow(JSON.parse(saved));
    history.commit();
    history.move(false);
    expect(serializeNative(history.show) === serializeNative(show)).toBe(true);
    expect(history.undoable).toBe(false);
    history.move(true);
    expect(serializeNative(history.show) === saved).toBe(true);
  });

  it('honors operator-owned, pinned, locked, legacy and unavailable focus paths', () => {
    const source = structuredClone(show);
    const layer = source.cues[0].layers[2];
    delete layer.program;
    expect(() => buildPlan(source, pos, shiftMark)).toThrow(/Protected focus path/);
    layer.program = { fields: { focusPath: 'operator' } };
    expect(() => buildPlan(source, pos, shiftMark)).toThrow(/Protected focus path/);
    setKept(layer, 'focusPath', false);
    expect(buildPlan(source, pos, shiftMark).changes).toHaveLength(1);
    for (const id of layer.mask!) source.cues[0].focus[id] = { pan: 0, tilt: 0 };
    expect(() => buildPlan(source, pos, shiftMark)).toThrow(/available moving heads/);
    const release = source.cues[6].layers[1];
    setKept(release, 'choreography', true);
    expect(() => buildPlan(source, pos, retime)).toThrow(/Protected choreography/);
    setKept(release, 'choreography', false);
    source.cues[6].arc!.locked = true;
    expect(() => buildPlan(source, pos, retime)).toThrow(/Protected/);
  });

  it('rejects a bad second step without retaining the first change or its authorship', () => {
    const source = structuredClone(show);
    const original = serializeNative(source);
    for (const [invalid, reason] of [
      [middle + ' key 3 at 0.36', /between beats/],
      [middle + ' key 1 at 0.1', /endpoints/],
      [middle + ' key 25 ease hold', /outgoing/],
      [middle + ' key 3 level 0.4', /%/],
      [middle + ' key 3 zoom 60', /Zoom beyond model range/],
      [strings + ' path mark 2 left 90 m', /stage/],
      [strings + ' path mark 2 at 0 s', /0.01 s/],
    ] as const) {
      expect(() => buildPlan(source, pos, shiftMark + '\n' + invalid)).toThrow(reason);
    }
    expect(() => buildPlan(source, pos, retime + '\n' + middle + ' key 3 at 0.5')).toThrow(UnchangedPlan);
    expect(serializeNative(source) === original).toBe(true);
  });
});
