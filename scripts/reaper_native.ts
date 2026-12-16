/** The Studio side of check_reaper_native.py. Only private, generated test data. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { productionNightfall } from '../src/studio/nightfallRig';
import {
  exportReaper,
  relinkReaper,
  reviewReaper,
  saveReaper,
  scanReaper,
} from '../src/studio/reaperExchange';
import { serializeNative } from '../src/studio/fixtureStorage';
import { validateShow } from '../src/studio/model';

const show = productionNightfall(false, 'redrocks');
const adjusted = validateShow({
  ...show,
  cues: show.cues.map((c, i) => ({ ...c, time: i ? c.time + 0.125 : 0 })),
});
const [step] = process.argv.slice(2);
const write = (file: string, data: string | Uint8Array) => writeFileSync(file, data, { flag: 'wx' });
const act = validateShow({
  ...show,
  bpm: 120,
  duration: 12,
  effects: [],
  beatSha256: undefined,
  beatOffset: undefined,
  cues: show.cues.slice(0, 6).map((c, i) => ({ ...c, time: i * 2 })),
});
if (step === 'arrange') {
  write('show.json', serializeNative(act));
  const project = Buffer.from(exportReaper(act))
    .toString()
    .replace('  TIMELOCKMODE', '  PROJOFFS 3600 0 0\r\n  TIMELOCKMODE');
  write('studio.rpp', project);
} else if (step === 'start') {
  write('studio.rpp', exportReaper(show));
  write('show.json', serializeNative(show));
  write('adjusted.json', serializeNative(adjusted));
} else if (step === 'arrange-copy') {
  const raw = readFileSync('native.rpp');
  const scan = scanReaper(raw);
  assert.equal(scan.tracks, 3);
  assert.equal(scan.receives, 2);
  assert.equal(scan.regions, 3);
  assert.deepEqual(scan.waves, [
    { path: 'Pulse.wav', uses: 1 },
    { path: 'Chords.wav', uses: 1 },
  ]);
  assert(scan.warnings.some((w) => w.includes('3 tempo')));
  assert(scan.warnings.some((w) => w.includes('ruler offset')));
  const review = reviewReaper(act, raw);
  assert.equal(review.changed, 1);
  assert.equal(review.show.cues[1].time, 2.2);
  const revised = validateShow({
    ...review.show,
    cues: review.show.cues.map((c, i) => (i === 3 ? { ...c, time: 6.25 } : c)),
  });
  const saved = saveReaper(revised, raw);
  const relinked = relinkReaper(saved, new Map([['Chords.wav', 'Media/New harmony.wav']]));
  assert.equal(
    Buffer.from(relinked).toString(),
    raw
      .toString()
      .replace('MARKER 4 6 "[OA 4]', 'MARKER 4 6.25 "[OA 4]')
      .replace('FILE "Chords.wav"', 'FILE "Media/New harmony.wav"'),
  );
  assert.throws(
    () => scanReaper(Buffer.from(raw.toString().replace('REAPER_PROJECT 0.1', 'REAPER_PROJECT 8.0'))),
    /header/,
  );
  assert.throws(() => relinkReaper(raw, new Map([['Missing.wav', 'Guide.wav']])), /no longer/);
  assert.throws(() => relinkReaper(raw, new Map([['Chords.wav', '../Guide.wav']])), /relative/);
  write('adjusted.json', serializeNative(revised));
  write('edited.rpp', relinked);
} else if (step === 'arrange-return') {
  const raw = readFileSync('reopened.rpp');
  const check = reviewReaper(act, raw);
  assert.deepEqual(
    check.show.cues.map((c) => c.time),
    [0, 2.2, 4, 6.25, 8, 10],
  );
  assert.equal(check.rows, 6);
  assert.equal(check.changed, 2);
  assert.deepEqual(Buffer.from(saveReaper(check.show, raw)), raw);
} else if (step === 'copy') {
  const bytes = readFileSync('native.rpp');
  const review = reviewReaper(show, bytes);
  assert.equal(review.rows, 31);
  assert.equal(review.changed, 1);
  assert.equal(review.show.cues[1].time, 8);
  assert.equal(review.show.cues[2].time, show.cues[2].time);
  assert.equal(review.show.fixtures, show.fixtures);
  assert.equal(review.show.effects, show.effects);
  assert.deepEqual(review.show.cues[1], { ...show.cues[1], time: 8 });
  const edited = saveReaper(adjusted, bytes);
  assert.deepEqual(saveReaper(adjusted, edited), edited);
  write('edited.rpp', edited);
} else if (step === 'verify') {
  const bytes = readFileSync('reopened.rpp');
  const review = reviewReaper(show, bytes);
  assert.equal(review.rows, 32);
  assert.equal(review.changed, 31);
  const scan = scanReaper(bytes);
  assert.equal(scan.count, 33);
  assert.equal(scan.regions, 1);
  assert.equal(reviewReaper(adjusted, bytes).changed, 0);
  assert.deepEqual(Buffer.from(saveReaper(adjusted, bytes)), bytes);
  console.log(
    JSON.stringify({
      fixtures: show.fixtures.length,
      cues: review.rows,
      revised: review.changed,
      points: scan.count,
      regions: scan.regions,
      nativeShiftImported: true,
      idempotent: true,
    }),
  );
} else throw Error('Use check_reaper_native.py.');
