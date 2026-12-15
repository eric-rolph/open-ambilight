/** Run locally with jiti scripts/check_mvr.ts <source.mvr>.
 * Default output contains only metrics. --browser-test supplies an in-memory
 * revision to the local smoke test through a pipe, never writing to disk. */
import { readFileSync, statSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { unzipSync } from 'fflate';
import { children, readMvrDocument } from '../src/studio/mvr';
import { mvrObjects } from '../src/studio/mvrObjects';
import { positionUpdate } from '../src/studio/mvrPositions';
import { createShow } from '../src/studio/presets';
import { reviseMvr } from '../src/studio/mvrRevision';
import { buildPatch } from '../src/studio/patch';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}

function resources(bytes: Uint8Array) {
  // reviseMvr has already checked the source directory, checksums and expanded size limits.
  return unzipSync(bytes, { filter: (e) => e.name !== 'GeneralSceneDescription.xml' });
}

function run(path: string, browserTest: boolean, crossCheck: boolean) {
  const file = statSync(path);
  check(file.isFile() && file.size <= 128 * 1024 * 1024, 'Select one regular MVR file of at most 128 MiB.');
  const input = new Uint8Array(readFileSync(path));
  const source = readMvrDocument(input, { width: 20, depth: 10, height: 8 });
  const { fixtures, venue, objects } = source;
  const patch = buildPatch(fixtures);
  check(patch.valid, patch.errors[0] || 'Invalid original patch.');
  const scenery = mvrObjects(source.root);
  const unchanged = reviseMvr(input, structuredClone(fixtures), venue);
  check(!unchanged.changes.length && !unchanged.bytes, 'An unchanged rig produced a revision.');

  const step = 250 / (venue.width * 1000);
  const moved = fixtures.findIndex(
    (f, i) =>
      (!browserTest || (i === 0 && f.x + step <= 1)) &&
      (f.x + step <= 1 || f.x - step >= 0) &&
      !children(objects[i].node, 'ChildList').some((list) => children(list).length),
  );
  check(moved >= 0, 'No independent fixture can move 250 mm horizontally within the venue.');
  const edited = structuredClone(fixtures);
  const direction = edited[moved].x + step <= 1 ? 1 : -1;
  const rowCount = objects[moved].breakCount;
  for (let row = moved; row < moved + rowCount; row++) edited[row].x += direction * step;
  const revision = reviseMvr(input, edited, venue);
  check(
    revision.bytes && revision.changes.length === 1 && revision.changes[0].position,
    'Expected one changed fixture position.',
  );
  const result = readMvrDocument(revision.bytes, venue);
  const update = positionUpdate({ ...createShow('blank'), fixtures, venue }, result);
  check(
    update.matched === fixtures.length && update.changed === rowCount,
    'XYZ update did not match the original plot.',
  );
  check(
    Math.abs(update.show.fixtures[moved].x - edited[moved].x) < 1e-9,
    'XYZ update did not apply the intended movement.',
  );
  const nextPatch = buildPatch(result.fixtures);
  check(
    nextPatch.valid &&
      nextPatch.channels === patch.channels &&
      isDeepStrictEqual(nextPatch.universes, patch.universes),
    'Patch changed after revision.',
  );
  check(result.fixtures.length === fixtures.length, 'Fixture count changed.');
  for (const [i, f] of fixtures.entries()) {
    const g = result.fixtures[i];
    const where = ' at fixture ' + (i + 1);
    check(
      g.id === f.id && g.name === f.name && g.enabled === f.enabled,
      'Fixture identity or state changed' + where,
    );
    check(
      g.profile === f.profile && g.ledCount === f.ledCount && isDeepStrictEqual(g.personality, f.personality),
      'Mode or channel map changed' + where,
    );
    check(g.dmxUniverse === f.dmxUniverse && g.dmxChannel === f.dmxChannel, 'Address changed' + where);
    check(
      g.mvr?.fixtureId === f.mvr?.fixtureId &&
        g.mvr?.fixtureIdNumeric === f.mvr?.fixtureIdNumeric &&
        g.mvr?.unitNumber === f.mvr?.unitNumber,
      'Plot numbers changed' + where,
    );
    const before = objects[i],
      after = result.objects[i];
    for (const tag of [
      'GDTFSpec',
      'GDTFMode',
      'FixtureID',
      'FixtureIDNumeric',
      'UnitNumber',
      'CustomId',
      'FixtureTypeId',
    ]) {
      const text = (entry: typeof before) => children(entry.node, tag).map((n) => n.textContent);
      check(isDeepStrictEqual(text(before), text(after)), tag + ' changed' + where);
    }
    check(isDeepStrictEqual(before.parent, after.parent), 'Parent transform changed' + where);
    for (const [axis, value] of before.world.entries()) {
      const expected = value + (before.node === objects[moved].node && axis === 9 ? direction * 250 : 0);
      check(Math.abs(expected - after.world[axis]) <= 1e-6, 'Unexpected mount or position change' + where);
    }
  }

  const afterScenery = mvrObjects(result.root);
  check(isDeepStrictEqual(scenery, afterScenery), 'Scenic placements or diagnostics changed.');
  const original = resources(input),
    revised = resources(revision.bytes);
  const files = Object.keys(original);
  check(files.length === Object.keys(revised).length, 'Resource count changed.');
  for (const file of files) {
    check(
      Object.hasOwn(revised, file) && isDeepStrictEqual(original[file], revised[file]),
      'A non-scene resource went missing or changed.',
    );
  }
  const parts = scenery.items.flatMap((item) => item.parts);
  check(
    parts.every((part) => Object.hasOwn(original, part.file)),
    'A referenced GLB is missing.',
  );
  if (crossCheck) {
    check(!process.stdout.isTTY, 'Use --cross-check only through the local cross-reader test.');
    const rows = source.objects.map(({ node, breakIndex }, i) => {
      const f = source.fixtures[i];
      return [
        node.getAttribute('uuid')?.toLowerCase(),
        breakIndex,
        f.dmxUniverse,
        f.dmxChannel,
        f.personality?.channels.length,
      ];
    });
    process.stdout.write(JSON.stringify(rows) + '\n');
    process.stdout.write(revision.bytes);
    return;
  }
  if (browserTest) {
    check(!process.stdout.isTTY, 'Use --browser-test only with the local test harness.');
    check(!scenery.issues.length && scenery.items.length > 0, 'Choose a plot with supported GLB scenery.');
    process.stdout.write(JSON.stringify([fixtures.length, scenery.items.length, rowCount]) + '\n');
    process.stdout.write(revision.bytes);
    return;
  }
  console.log(
    JSON.stringify(
      {
        fixtures: source.fixtureCount,
        patchRows: fixtures.length,
        profiles: revision.profiles,
        modes: revision.modes,
        universes: patch.universes.length,
        assignedSlots: patch.channels,
        layers: revision.layers,
        scenicObjects: scenery.items.length,
        placements: parts.length,
        distinctModels: new Set(parts.map((p) => p.file)).size,
        sceneryIssues: scenery.issues.length,
        unchangedResources: files.length,
        noEditChanges: unchanged.changes.length,
        movedFixtureIndex: moved + 1,
        horizontalDeltaMm: direction * 250,
        matchedUuids: update.matched,
        updatedPositions: update.changed,
        unchangedPositions: fixtures.length - rowCount,
        unchangedMounts: fixtures.length,
        unchangedAddresses: fixtures.length,
        unchangedPlotNumbers: fixtures.length,
      },
      null,
      2,
    ),
  );
  check(!scenery.issues.length, 'The source includes unsupported scenery. Review its geometry in Studio.');
}

try {
  const args = process.argv.slice(2);
  const browserTest = args.length === 2 && args[1] === '--browser-test';
  const crossCheck = args.length === 2 && args[1] === '--cross-check';
  check(
    (args.length === 1 || browserTest || crossCheck) && /\.mvr$/i.test(args[0]),
    'Usage: jiti scripts/check_mvr.ts <source.mvr>',
  );
  run(args[0], browserTest, crossCheck);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'MVR verification failed.');
  process.exitCode = 1;
}
