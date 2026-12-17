import { expect, it } from 'vitest';
import { chooseProductionCues, prepareProduction, productionChanges } from '../cadProduction';
import { leadOf } from '../figures';
import type { Cue } from '../model';
import { recordEdits, fieldSource } from '../programFields';
import { nightfallRecordingShow, recordingMap } from '../nightfallRecording';

const body = (cue: Cue) => cue.layers[leadOf(cue)].colors[1];
const score = () => [{ end: 6, style: 'velvet' }, { end: 32, style: 'prism' }] as const;
const draft = (show: ReturnType<typeof nightfallRecordingShow>) =>
  prepareProduction(show, new Map(), '', recordingMap(), undefined, [...score()]);

it('follows a held drop across all earlier pickup cues without rewriting the reviewed draft', () => {
  const source = nightfallRecordingShow();
  source.cues[6].layers[leadOf(source.cues[6])].colors[1] = '#123456';
  const review = structuredClone(draft(source)); // Worker → editor.
  const before = structuredClone(review.show.cues);
  const future = body(before[6]);
  expect(future).not.toBe('#123456');
  const held = chooseProductionCues(review, new Set([6]));
  expect(held.cues[6]).toEqual(review.equipment.cues[6]);
  const pickups = held.cues.slice(0, 6).flatMap(c => c.layers.filter(l => l.name === 'Pickup · cue 7'));
  expect(pickups.length).toBeGreaterThan(1);
  for (const layer of pickups) expect(layer.colors).toEqual(['#123456', layer.colors[1], '#123456']);
  expect(held.cues.slice(7)).toEqual(before.slice(7));
  const changes = productionChanges(review, held);
  const displayed = changes.flatMap(row => row.fields).filter(field => field.label.includes('Pickup · cue 7 / New layer'));
  expect(displayed).toHaveLength(pickups.length);
  for (const row of displayed) {
    expect(row.after).toContain('#123456');
    expect(row.after).not.toContain(future);
  }
  // The inspector retains the excluded proposal at the rejected cue.
  expect(changes.find(row => row.cue === 6)).toEqual(review.changes.find(row => row.cue === 6));
  const heldBoth = chooseProductionCues(review, new Set([2, 6]));
  expect(heldBoth.cues[2]).toEqual(source.cues[2]);
  expect(heldBoth.cues[3]).toEqual(held.cues[3]);
  expect(chooseProductionCues(review, new Set()).cues).toEqual(before);
});

it('follows only generated color stops, keeping pinned colors, level trims and unrelated layers', () => {
  const source = nightfallRecordingShow();
  const before = structuredClone(source.cues);
  const pickup = (index: number) => source.cues[index].layers.find(l => l.name === 'Pickup · cue 7')!;
  const pinned = pickup(2), trimmed = pickup(3);
  pinned.colors = ['#123456', '#abcdef', '#654321'];
  trimmed.level = 0;
  // A hand-written layer with exactly the same name is not a generated pickup.
  const other = structuredClone(trimmed);
  other.id = 'manual-copy';
  other.target = 'all';
  other.mask = [source.fixtures[0].id];
  source.cues[3].layers.unshift(other);
  recordEdits({ cues: before }, source, 'operator');
  const review = draft(source);
  const held = chooseProductionCues(review, new Set([6]));
  const find = (cue: number, id: string) => held.cues[cue].layers.find(l => l.id === id)!;
  expect(find(2, pinned.id).colors).toEqual(pinned.colors);
  expect(find(3, other.id)).toMatchObject({ ...other, keepColor: true });
  expect(find(3, other.id)).toEqual(review.show.cues[3].layers.find(l => l.id === other.id));
  const resolved = find(3, trimmed.id);
  expect(resolved.level).toBe(0);
  expect(fieldSource(resolved, 'level')).toBe('operator');
  expect(fieldSource(resolved, 'colors')).toBe('assistant');
  expect(resolved.colors[0]).toBe(body(source.cues[6]));
  expect(resolved.colors[2]).toBe(body(source.cues[6]));
  expect(resolved.colors[0]).not.toBe(body(review.show.cues[6]));
});

it('anticipates the actual lead color when the operator has protected the destination palette', () => {
  const source = draft(nightfallRecordingShow()).show;
  const before = structuredClone(source.cues);
  const lead = source.cues[6].layers[leadOf(source.cues[6])];
  lead.colors[1] = '#a1b2c3';
  recordEdits({ cues: before }, source, 'operator');
  const review = draft(source);
  expect(body(review.show.cues[6])).toBe('#a1b2c3');
  const pickups = review.pickups.filter(p => p.target === 6);
  expect(pickups.length).toBeGreaterThan(0);
  for (const {source: i, layer} of pickups)
    expect(review.show.cues[i].layers[layer].colors[0]).toBe('#a1b2c3');
  const held = chooseProductionCues(review, new Set([6]));
  expect(productionChanges(review, held)).toBe(review.changes);
});
