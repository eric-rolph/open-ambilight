import { expect, it } from 'vitest';
import { reaperGuards } from '../reaperArrangement';
import { checkReturn, previewFields } from '../nativeReturn';
import { traceEdits } from '../nativeLineage';
import { createShow } from '../presets';
import { exportReaper, reaperTimeline } from '../reaperExchange';

const drum = `  <TRACK {DRUM}
    NAME "Drum track"
    TRACKID {DRUM}
    VOLPAN 1 0 -1 -1 1
    MAINSEND 0 0
    <ITEM
      POSITION 4
      LENGTH 3
      IGUID {DRUM-ITEM}
      GUID {TAKE}
      PLAYRATE 1 1 0 -1 0 0.0025
      SOFFS 0
      <SOURCE WAVE
        FILE "Private/Drum track.wav"
      >
    >
    <FXCHAIN
      <SOURCE WAVE
        FILE "excluded.wav"
      >
    >
  >`;
const bus = `  <TRACK {BUS}
    NAME Bus
    TRACKID {BUS}
    AUXRECV 0 0 0.25 -0.5 0 0 0 0 0 -1:U 0 -1 ''
    MAINSEND 1 0
  >`;
const rpp = `<REAPER_PROJECT 0.1 "7.86/win64" 1234 0
  PROJOFFS 3600 0 0
  TEMPO 120 4 4 0
  <TEMPOENVEX
    ACT 1 -1
    PT 4.000000000000 120.0000000000 1 262147 0 1 0 "" 0 41 0 ABB
  >
  MARKER 1 0 "Start" 0
${drum}
${bus}
>`;
function inventory(source: string) {
  const bytes = new TextEncoder().encode(source);
  reaperTimeline(bytes);
  return reaperGuards(bytes);
}

it('keeps the same guards across native formatting, empty automation switches and unrelated changes', () => {
  const after = rpp
    .replace('1234', '5678')
    .replace('ACT 1', 'ACT 0')
    .replace('excluded.wav', 'elsewhere.wav')
    .replace('4.000000000000', '4')
    .replace('120.0000000000', '120.0')
    .replace('NAME Bus', 'NAME "Bus"')
    .replace('MAINSEND 0', 'LANEREC -1 -1 -1 0\n    MAINSEND 0')
    .replaceAll('\n', '\r\n');
  expect(inventory('\ufeff' + after)).toEqual(inventory(rpp));
  const rows = inventory(rpp);
  expect(new Map(rows).size).toBe(rows.length);
  for (const [label] of rows) {
    expect(label).toMatch(/^Settings \/ /);
    expect(label).not.toMatch(/Private|Drum|wav|\{/);
  }
});

it.each([
  ['3600', '3599'],
  ['TEMPO 120', 'TEMPO 121'],
  ['262147', '262148'],
  ['PT 4.', 'PT 3.'],
  ['120.0000', '122.0000'],
  ['{DRUM}', '{NEW}'],
  ['TRACKID {BUS}', 'TRACKID {B}'],
  ['NAME Bus', 'NAME Other'],
  ['{TAKE}', '{DIFFERENT}'],
  ['{DRUM-ITEM}', '{REPLACED}'],
  ['POSITION 4', 'POSITION 4.001'],
  ['SOFFS 0', 'SOFFS 1'],
  ['LENGTH 3', 'LENGTH 2'],
  ['PLAYRATE 1', 'PLAYRATE 2'],
  ['Private/Drum track.wav', 'Private/New take.wav'],
  ['AUXRECV 0', 'AUXRECV 1'],
  ['0.25 -0.5', '0.25 0.5'],
  ['MAINSEND 0', 'MAINSEND 1'],
  ['VOLPAN 1', 'VOLPAN 0.7'],
  [drum + '\n' + bus, bus + '\n' + drum],
])('notices an arrangement change in %s', (from, to) => {
  expect(inventory(rpp.replace(from, to))).not.toEqual(inventory(rpp));
});

it('ignores a default ruler and trailing tempo mode when REAPER expands a sparse Studio project', () => {
  expect(inventory(rpp.replace('3600', '0'))).toEqual(
    inventory(rpp.replace('PROJOFFS 3600 0 0', '').replace('120 4 4 0', '120 4 4')),
  );
});

it('redacts native paths and track names while identifying preserved and external edits', () => {
  const b = (text: string) => new TextEncoder().encode(text);
  const studio = rpp.replace('Private/Drum track.wav', 'Media/New path.wav');
  const native = studio.replace('Drum track', 'Other private name');
  const result = checkReturn(createShow(), 'rpp', b(rpp), b(native));
  expect(result.issues).toEqual([
    'Settings / Track 1 / NAME · changed',
    'Settings / Track 1 / Item 1 / WAVE · changed',
  ]);
  expect(result[previewFields]).toBeUndefined();
  const trace = traceEdits('rpp', b(rpp), b(studio), b(native));
  expect(trace.counts).toEqual({ retained: 1, external: 1, reverted: 0, diverged: 0 });
  expect(JSON.stringify(trace)).not.toMatch(/private|[.]wav|Drum track/i);
});

it('compares trackless Studio exports against an expanded ruler without adding guards to marker totals', () => {
  const show = createShow();
  const original = exportReaper(show);
  const expanded = new TextDecoder()
    .decode(original)
    .replace('TIMELOCKMODE', 'PROJOFFS 0 0 0\n  TIMELOCKMODE');
  const result = checkReturn(show, 'rpp', original, new TextEncoder().encode(expanded));
  expect(result.issues).toEqual([]);
  expect(result.expected).toBe(show.cues.length);
});

it('reports guarded changes even in arrangements without markers', () => {
  const encode = (text: string) => new TextEncoder().encode(text);
  const source = rpp.replace('  MARKER 1 0 "Start" 0', '');
  const result = checkReturn(
    createShow(),
    'rpp',
    encode(source),
    encode(source.replace('TEMPO 120', 'TEMPO 121')),
  );
  expect(result.expected).toBe(0);
  expect(result.issues).toHaveLength(1);
  expect(result.issues[0]).toMatch(/tempo/i);
});

it('detects alternate take selection and master rate, ignoring item selection in the editor', () => {
  const source = rpp
    .replace('IGUID', 'SEL 0\n    IGUID')
    .replace('    <SOURCE WAVE', '    TAKE SEL\n    GUID {OTHER}\n    <SOURCE WAVE');
  expect(inventory(source.replace('SEL 0', 'SEL 1'))).toEqual(inventory(source));
  expect(inventory(source.replace('TAKE SEL', 'TAKE'))).not.toEqual(inventory(source));
  expect(() => inventory(source.replace('TEMPO 120', 'PLAYRATE 0.9 1\n  TEMPO 120'))).toThrow(/play rate/);
});
