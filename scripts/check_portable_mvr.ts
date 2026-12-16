/** In-memory peer for check_portable_mvr.py. No user files or network I/O. */
import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { functionReview } from '../src/studio/fixtureFunctions';
import { productionNightfall } from '../src/studio/nightfallRig';
import { exportPortablePlot } from '../src/studio/portablePlot';
import { stableUuid, readMvrDocument } from '../src/studio/mvr';
import { positionUpdate } from '../src/studio/mvrPositions';
import { inspectMvr } from '../src/studio/mvrScene';
import { applyCadRevision } from '../src/studio/mvrCad';
import { compareMvr } from '../src/studio/mvrCompare';

/** Compare what Studio actually imported, not a second copy of the source XML.
 * Repeated fixtures can share the wire representation only after a complete
 * structural comparison including mode selectors, detents and byte order. */
function inspectChannels(source: ReturnType<typeof readMvrDocument>) {
  const profiles: unknown[] = [];
  const indexes = new Map<string, number>();
  const assignments = source.fixtures.map((f) => {
    const data = f.personality?.fidelity;
    if (!data || f.enabled) throw Error('Expected an external, disabled GDTF fixture.');
    const rows = { channels: data.channels, wheels: data.wheels };
    const signature = JSON.stringify(rows);
    if (!indexes.has(signature)) {
      const review = functionReview(data);
      const intervals = data.channels.flatMap((ch) => ch.functions.map((fn) => [
        review.functions.get(fn), ...fn.sets.map((s) => review.sets.get(s)),
      ]));
      indexes.set(signature, profiles.length);
      profiles.push({ ...rows, intervals });
    }
    return [f.id.toLowerCase(), indexes.get(signature)];
  });
  return { profiles, assignments };
}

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
  if (!['return', 'repacked', 'channels'].includes(action)) throw Error('Unsupported mode.');
  const data = new Uint8Array(readFileSync(0));
  const source = readMvrDocument(data, venue);
  if (source.studio || source.fixtures.some((f) => f.enabled))
    throw Error('Expected an external disabled patch.');
  if (action === 'channels') {
    process.stdout.write(JSON.stringify(inspectChannels(source)));
    return;
  }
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
  cad.show.fixtures.forEach((f, i) => deepStrictEqual(f.personality, fixtures[i].personality,
    'Applying the CAD revision changed a reviewed manufacturer profile.'));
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
  process.stdout.write(JSON.stringify({ records, scenery: imported.items.length, ...inspectChannels(source) }));
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
