/** In-memory peer for check_portable_mvr.py. No user files or network I/O. */
import { readFileSync } from 'node:fs';
import { productionNightfall } from '../src/studio/nightfallRig';
import { exportPortablePlot } from '../src/studio/portablePlot';
import { stableUuid, readMvrDocument } from '../src/studio/mvr';
import { positionUpdate } from '../src/studio/mvrPositions';
import { inspectMvr } from '../src/studio/mvrScene';
import { applyCadRevision } from '../src/studio/mvrCad';
import { compareMvr } from '../src/studio/mvrCompare';

async function run() {
  const [action, variant] = process.argv.slice(2);
  if (process.stdout.isTTY || !['compact', 'extended'].includes(variant))
    throw Error('Run python scripts/check_portable_mvr.py');
  const show = productionNightfall(variant === 'compact', 'redrocks');
  const { fixtures, venue, set } = show;
  if (action === 'send') {
    const records = fixtures.map((f) => [
      stableUuid(f.id),
      f.dmxUniverse,
      f.dmxChannel,
      f.personality!.channels.length,
      (f.x - 0.5) * venue.width * 1000,
      (f.depth - 0.5) * venue.depth * 1000,
      (1 - f.y) * venue.height * 1000,
    ]);
    process.stdout.write(JSON.stringify({ records, scenery: set?.length ?? 0 }) + '\n');
    process.stdout.write(exportPortablePlot(fixtures, venue, set));
    return;
  }
  if (action !== 'return' && action !== 'repacked') throw Error('Unsupported mode.');
  const data = new Uint8Array(readFileSync(0));
  const source = readMvrDocument(data, venue);
  if (source.studio || source.fixtures.some((f) => f.enabled))
    throw Error('Expected an external disabled patch.');
  const imported = await inspectMvr(data, venue, show);
  if (!imported.rig || imported.sceneryErrors.length) throw Error('Cannot read the returned MVR.');
  const review = compareMvr(show, data);
  const expected = action === 'repacked' ? 'repacked' : 'identical';
  if (!imported.rig.cadMatch || review.totals.issues ||
      review.rows.some((r) => r.returned?.profileBytes !== expected))
    throw Error('The independent writer changed one or more fixture files or assignments.');
  const cad = applyCadRevision(show, imported);
  if (cad.changed !== 1 || cad.show.fixtures.some((f, i) => f.id !== fixtures[i].id))
    throw Error('The CAD merge must preserve all Studio IDs and revise a single mount.');
  const update = positionUpdate(show, imported.rig);
  if (
    update.changed !== 1 ||
    update.matched !== fixtures.length ||
    Math.abs((update.show.fixtures[0].x - fixtures[0].x) * venue.width - 0.25) > 1e-9
  )
    throw Error('Expected one 250 mm change on the original Nightfall rig.');
  const records = source.fixtures.map((f, i) => [
    f.id,
    f.dmxUniverse,
    f.dmxChannel,
    f.personality!.channels.length,
    ...source.objects[i].world.slice(9),
  ]);
  process.stdout.write(JSON.stringify({ records, scenery: imported.items.length }));
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
