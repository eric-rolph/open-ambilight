/** The Studio side of check_reaper_native.py. Only private, generated test data. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { productionNightfall } from '../src/studio/nightfallRig';
import { exportReaper, reviewReaper, saveReaper, scanReaper } from '../src/studio/reaperExchange';
import { serializeNative } from '../src/studio/fixtureStorage';
import { validateShow } from '../src/studio/model';

const show = productionNightfall(false, 'redrocks');
const adjusted = validateShow({
  ...show,
  cues: show.cues.map((c, i) => ({ ...c, time: i ? c.time + 0.125 : 0 })),
});
const [step] = process.argv.slice(2);
const write = (file: string, data: string | Uint8Array) => writeFileSync(file, data, { flag: 'wx' });
if (step === 'start') {
  write('studio.rpp', exportReaper(show));
  write('show.json', serializeNative(show));
  write('adjusted.json', serializeNative(adjusted));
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
