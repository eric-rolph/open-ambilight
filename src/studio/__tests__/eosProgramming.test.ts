import { expect, it } from 'vitest';
import { combinedEos } from '../eosCombined';
import { reviewEosTargets, saveEosTargets, scanEosTargets } from '../eosTargets';
import { eosInventory } from '../eosReturn';
import { validateCueStack } from '../model';
import { createShow, fixture } from '../presets';
import type { CuePart } from '../transition';

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const source =
  '\ufeffSTART_TARGETS\r\n' +
  'TARGET_TYPE,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL,FOLLOW,CUE_NOTES,LINK,OTHER\r\n' +
  '1,3,1,,Intro,"F3.0000",,,A\n' +
  '1,3,2,2,"Outer, right",,Part note,,B\r\n' +
  '1,3,2,,Verse,F2.5,,,C\r\n' +
  '1,3,2,1,Roof,,,,D\n' +
  '1,3,3,,Build,,,,E\n' +
  '1,4,3,,Other,F3,,,Other\nEND_TARGETS\r\n' +
  'START_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n1,Dimmer,1/1\nEND_CHANNELS\n' +
  'START_CUSTOM\nKEY,VALUE\nOriginal,"A,B"\nEND_CUSTOM\n';

function rig() {
  const show = createShow('blank');
  show.cues = show.cues.slice(0, 3).map((q) => ({ ...q, notes: '', trigger: undefined }));
  show.fixtures = [
    fixture('spot', 'truss', 0.5, 0.5, 0.5, {
      profile: 'dimmer',
      dmxChannel: 4,
      dmxUniverse: 2,
      id: 'f',
    }),
  ];
  const part: CuePart = {
    number: 1,
    name: 'Deck',
    fixtures: ['f'],
    lanes: ['up'],
    delay: 2,
    duration: 5,
    ease: 'hold',
  };
  show.cues[1].transition = {
    parts: [part, { ...part, number: 2, name: 'Door "west"', lanes: ['down'] }],
  };
  show.cues[1].trigger = { kind: 'time', value: 2.75 };
  show.cues[2].trigger = { kind: 'time', value: 1.5 };
  return show;
}

const choices = (show = rig(), csv = source) =>
  scanEosTargets(bytes(csv), show)!.tracks.filter((opt) => opt.listId === '3');
const expected = source
  .replace('"F3.0000"', '"F2.75"')
  .replace('F2.5', 'F1.5')
  .replace('Roof', 'Deck')
  .replace('"Outer, right"', '"Door ""west"""');

it('maps outgoing follow clocks to the following Studio cue and parts by number, never CSV position', () => {
  const show = rig(),
    original = structuredClone(show),
    file = bytes(source);
  const [plain, labels, follows, all] = choices(show);
  expect(choices(show)).toHaveLength(4);
  expect(saveEosTargets(show, file, plain.name)).toEqual(file);
  expect(reviewEosTargets(show, file, plain.name).changed).toBe(0);
  expect(reviewEosTargets(show, file, labels.name).changed).toBe(1);
  expect(reviewEosTargets(show, file, follows.name).changed).toBe(2);
  const review = reviewEosTargets(show, file, all.name);
  expect(review.changed).toBe(2);
  expect(review.preview[1].after).toContain('From 3/1 GO + 3 s');
  expect(review.preview[1].after).toContain('Part 2 · Outer, right');
  expect(review.show.cues.map((c) => c.trigger)).toEqual([
    undefined,
    { kind: 'time', value: 3 },
    { kind: 'time', value: 2.5 },
  ]);
  const parts = review.show.cues[1].transition!.parts!;
  expect(parts).toEqual(
    show.cues[1].transition!.parts!.map((p, i) => ({ ...p, name: i ? 'Outer, right' : 'Roof' })),
  );
  validateCueStack(review.show);
  expect(saveEosTargets(review.show, file, all.name)).toEqual(file);
  const copy = saveEosTargets(show, file, all.name);
  expect(text(copy)).toBe(expected);
  expect(reviewEosTargets(show, copy, all.name).changed).toBe(0);
  expect(show).toEqual(original);
  const patch = combinedEos(show, file)
    .find((a) => a.label.includes(all.name))!
    .prepare();
  expect(text(patch.data)).toBe(expected.replace('Dimmer,1/1', 'Dimmer,2/4'));
  expect(patch.notes.join(' ')).toMatch(/advance Studio automatically/);
  expect(new Map(eosInventory(patch.data).rows).get('Cue 3/2 / Part 1')).toContainEqual(['LABEL', 'Deck']);
});

it('imports explicit follow timings into manual destinations without making new desk automation', () => {
  const show = rig();
  delete show.cues[1].trigger;
  delete show.cues[2].trigger;
  const pick = choices(show).find((o) => o.follows)!;
  const review = reviewEosTargets(show, bytes(source), pick.name);
  expect(review.changed).toBe(2);
  expect(review.warnings.join(' ')).toMatch(/2 manual/);
  expect(text(saveEosTargets(show, bytes(source), pick.name))).toBe(source);
  const gap = source.replace('F2.5', '');
  const later = choices(show, gap).find((o) => o.follows)!;
  expect(reviewEosTargets(show, bytes(gap), later.name).show.cues[2].trigger).toBeUndefined();
});

it.each([
  source.replace('F2.5', 'H2.5'),
  source.replace('F2.5', 'F-1'),
  source.replace('F2.5', 'F0'),
  source.replace('F2.5', 'F2.555'),
  source.replace('F2.5', 'F7201'),
  source.replace('F2.5,,,C', 'F2.5,,3,C'),
  source.replace('Roof,,,,D', 'Roof,F1,,,D'),
  source.replace('Build,,,,E', 'Build,F1,,,E'),
  source.replace('1,3,3,,Build', '1,3,3.5,,Build'),
  source.replace('1,3,3,,Build,,,,E\n', ''),
  source.replace('1,3,3,,Build,,,,E\n', '1,3,4,,Build,,,,E\n'),
])('keeps ambiguous timed follows opaque %#', (file) => {
  expect(choices(rig(), file).some((t) => t.follows)).toBe(false);
});

it.each([
  source.replace('2,1,Roof', '2,2,Roof'),
  source.replace('2,1,Roof', '2,0,Roof'),
  source.replace('2,1,Roof', '2,3,Roof'),
  source.replace('2,1,Roof', '4,1,Roof'),
  source.replace('1,3,2,1,Roof,,,,D\n', ''),
])('withholds part names when the exact set cannot be reconciled %#', (file) => {
  expect(choices(rig(), file).some((t) => t.partLabels)).toBe(false);
});

it('rechecks stale selections, rejects unsafe part names and preserves other Studio trigger kinds', () => {
  const show = rig(),
    file = bytes(source);
  const all = choices(show)[3].name;
  show.cues[2].trigger = { kind: 'follow', value: 5 };
  expect(choices(show).some((t) => t.follows)).toBe(false);
  expect(() => saveEosTargets(show, file, all)).toThrow();
  const label = choices(show)[1].name;
  show.cues[1].transition!.parts![0].name = '=TEST';
  expect(() => saveEosTargets(show, file, label)).toThrow(/spreadsheet/);
  expect(() => reviewEosTargets(show, bytes(source.replace('Roof', 'a'.repeat(65))), label)).toThrow(
    /label/,
  );
  show.cues[1].transition!.parts!.pop();
  expect(() => saveEosTargets(show, file, label)).toThrow();
});
