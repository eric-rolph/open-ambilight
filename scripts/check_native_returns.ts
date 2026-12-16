/**
 * Run with jiti scripts/check_native_returns.ts <private working directory>
 * [REAPER run directory]. The private working directory must contain outputs/
 * and work/checked-etc/. This verifier reads existing native exports locally.
 * It never launches a console, runs embedded commands or writes modified shows.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync, writeFileSync, lstatSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { createShow } from '../src/studio/presets';
import { productionNightfall } from '../src/studio/nightfallRig';
import { saveMaObjects } from '../src/studio/maObjects';
import { readMvrDocument } from '../src/studio/mvr';
import { scanReaper } from '../src/studio/reaperExchange';
import { augmentInventory, readAugment, saveAugment } from '../src/studio/augmentExchange';
import { checkReturn, type ReturnTypeKey } from '../src/studio/nativeReturn';

const [workspace, run] = process.argv.slice(2);
if (!workspace) throw Error('Pass the private working directory containing outputs/ and work/checked-etc/.');
const outputs = join(resolve(workspace), 'outputs');
const root = realpathSync(join(outputs, 'native-roundtrip'));
const report = join(root, 'returns.json');
const project = realpathSync(new URL('..', import.meta.url));
const location = relative(project, root);
if (!isAbsolute(location) && location !== '..' && !location.startsWith('..' + sep))
  throw Error('Keep evidence outside the repository.');
const existing = lstatSync(report, { throwIfNoEntry: false });
if (
  existing &&
  (!existing.isFile() ||
    existing.nlink !== 1 ||
    JSON.parse(readFileSync(report, 'utf8')).format !== 'open-ambilight/native-return-checks/1')
)
  throw Error('Choose a private report directory without an unrelated returns.json.');

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const show = createShow();
const evidence: Record<string, unknown> = {};
const errors: string[] = [];
function audit(name: string, test: () => unknown) {
  try {
    evidence[name] = test();
    console.log('PASS', name);
  } catch (error) {
    // Do not embed proprietary XML, programming or diff rows in the report.
    const message = error instanceof Error ? error.message.slice(0, 240) : 'Unexpected comparison error';
    console.error('FAIL', name, message);
    errors.push(name);
    evidence[name] = { failed: true };
  }
}
function compare(
  kind: ReturnTypeKey,
  a: Uint8Array,
  b: Uint8Array,
  records: number,
  changed = 0,
  suffix?: string,
) {
  const { issues, ...result } = checkReturn(show, kind, a, b);
  assert.equal(result.expected, records, 'Unexpected source count');
  assert.equal(result.returned, records, 'Unexpected return count');
  assert.equal(issues.length, changed, 'Unexpected number of differences');
  if (suffix)
    assert(
      issues.every((issue) => issue.endsWith(suffix)),
      'Unexpected change type',
    );
  return {
    ...result,
    differences: issues.length,
    expectedDifferences: changed,
    byteIdentical: Buffer.from(a).equals(b),
  };
}

function maReload(prefix: string, count: number, rig: typeof show) {
  const file = (label: string) => readFileSync(join(root, 'grandma3', prefix + label));
  const source = file('In.xml'),
    revision = file('Revision.xml'),
    before = file('Before.xml'),
    returned = file('Returned.xml');
  const backup = file('Reviewed.show');
  assert(backup.length > 0);
  const generated = saveMaObjects(rig, source);
  const sent = compare('xml', generated, revision, count);
  assert(sent.byteIdentical, 'Studio writer did not reproduce the revision');
  const reopened = compare('xml', before, returned, count);
  assert(reopened.byteIdentical, 'Before and after the native reload differ');
  return {
    method:
      'Existing console exports before and after a recorded show reload. The proprietary backup is fingerprinted only.',
    hashes: {
      source: sha(source),
      revision: sha(revision),
      before: sha(before),
      backup: sha(backup),
      returned: sha(returned),
    },
    deliberateEdit: compare('xml', source, revision, count, count),
    reproducedRevision: sent,
    consoleImport: compare('xml', revision, before, count),
    reopened,
  };
}
audit('grandMA3', () => maReload('OA_Round_', 3, show));
audit('grandMA3Nightfall', () => maReload('OA_Full_', 32, productionNightfall(false, 'redrocks')));

audit('Vectorworks', () => {
  const plot = (name: string) => readFileSync(join(outputs, name + '.mvr'));
  const source = plot('Nightfall - V4 Touring'),
    returned = plot('Nightfall - V4 Red Rocks');
  const moved = plot('Practice V4 - 400 mounts plus 25 mm');
  const original = compare('mvr', source, returned, 400);
  const revision = compare('mvr', returned, moved, 400, 400, ' · Position');
  const positions = (data: Uint8Array) =>
    new Map(
      readMvrDocument(data, show.venue).objects.map(
        ({ node, world }) => [node.getAttribute('uuid')!.toLowerCase(), world.slice(9)] as const,
      ),
    );
  const a = positions(returned),
    b = positions(moved);
  assert.equal(a.size, 400);
  assert.equal(b.size, 400);
  for (const [id, from] of a) {
    const to = b.get(id)!;
    assert(
      Math.hypot(to[0] - from[0] - 25, to[1] - from[1], to[2] - from[2]) < 1e-6,
      'Incorrect practice translation',
    );
  }
  return {
    method: 'Existing MVR exports and a separate practice revision. No native VWX editing.',
    hashes: { source: sha(source), returned: sha(returned), practice: sha(moved) },
    original,
    practice: { ...revision, deltaMm: [25, 0, 0] },
  };
});

audit('REAPER', () => {
  const parent = join(root, 'reaper', 'full');
  const directories = run
    ? [resolve(run)]
    : readdirSync(parent, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('reaper-'))
        .map((d) => join(parent, d.name));
  assert.equal(directories.length, 1, 'Specify a single REAPER run directory as the second argument');
  const load = (name: string) => readFileSync(join(directories[0], name + '.rpp'));
  const edited = load('edited'),
    reopened = load('reopened');
  const { count, regions } = scanReaper(edited);
  assert.equal(count, 33);
  assert.equal(regions, 1);
  return {
    method: 'Existing edited and reopened RPP timelines. This check performs no playback.',
    hashes: { edited: sha(edited), reopened: sha(reopened) },
    points: count,
    regions,
    comparison: compare('rpp', edited, reopened, 35),
  };
});

function checkEos(bytes: Uint8Array) {
  const original = augmentInventory(bytes);
  const { fixtures, venue } = readAugment(bytes);
  const rig = { ...show, fixtures, venue };
  assert(fixtures.length && fixtures.every((f) => !f.enabled));
  const clean = saveAugment(rig, bytes);
  assert(Buffer.from(clean).equals(bytes), 'Unedited Eos save differs');
  const revised = saveAugment(
    { ...rig, fixtures: fixtures.map((f, i) => (i ? f : { ...f, x: f.x + 0.025 / venue.width })) },
    bytes,
  );
  const after = augmentInventory(revised);
  const edited = compare('esf3d', bytes, revised, fixtures.length, 1);
  assert.equal(after.units.length, original.units.length);
  for (const [i, unit] of original.units.entries()) {
    const result = after.units[i];
    assert(unit.id === result.id && unit.channel === result.channel && unit.name === result.name);
    for (const key of ['local', 'pos'] as const) {
      const p = unit[key],
        q = result[key];
      assert(
        Math.hypot(q.x - p.x - (i === 0 ? 0.025 : 0), q.y - p.y, q.z - p.z) < 1e-9,
        'Wrong Eos translation',
      );
    }
  }
  const programming = sha(original.programming);
  assert(
    original.programming.length > 0 && sha(after.programming) === programming,
    'Embedded programming changed',
  );
  // Mutate a throwaway in-memory copy to ensure the comparator flags
  // programming drift even when every Augment3d position is identical.
  const copy = unzipSync(bytes);
  copy['showdat.dat'][0] ^= 1;
  const probe = checkReturn(show, 'esf3d', bytes, zipSync(copy, { level: 0 }));
  assert(
    probe.issues.length === 1 && probe.issues[0].includes('showdat.dat'),
    'Programming drift was missed',
  );
  return {
    method: 'Studio in-memory edit and reparse of a vendor sample. Native Eos reload unverified.',
    source: sha(bytes),
    programming,
    programmingBytes: original.programming.length,
    cleanSaveByteIdentical: true,
    edited,
    firstMountDeltaMm: [25, 0, 0],
    programmingUnchanged: true,
    programmingDriftDetected: true,
  };
}

const etc = join(resolve(workspace), 'work', 'checked-etc');
const files = readdirSync(etc)
  .filter((name) => /\.esf3d$/i.test(name))
  .sort();
audit('Eos sample coverage', () => {
  assert(files.length >= 5, 'Expected five or more Eos sample files');
  return files.length;
});
for (const name of files)
  audit('Eos / ' + name.replace(/(?: \d{4}-\d\d-\d\d \d\d-\d\d-\d\d)?\.esf3d$/i, ''), () =>
    checkEos(readFileSync(join(etc, name))),
  );

const record = {
  format: 'open-ambilight/native-return-checks/1',
  checkedAt: new Date().toISOString(),
  scope:
    'Offline file comparisons. Existing native exports are read as evidence. No applications launched or equipment tested.',
  passed: !errors.length,
  errors,
  evidence,
};
writeFileSync(report, JSON.stringify(record, null, 2) + '\n');
console.log('Private report', report);
if (errors.length) process.exitCode = 1;
