/**
 * Run with jiti scripts/check_native_returns.ts <private working directory>
 * [REAPER run directory] [--media] [--populated] [--edits] [--concert] [--report-dir=<existing directory>].
 * The private working directory must contain outputs/
 * and work/checked-etc/. This verifier reads existing native exports locally.
 * It never launches a console, runs embedded commands or writes modified shows.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync, writeFileSync, lstatSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { traceEdits } from '../src/studio/nativeLineage';
import { createShow } from '../src/studio/presets';
import { productionNightfall } from '../src/studio/nightfallRig';
import { maLabelLines, maLabelPlan } from '../src/studio/maLabelPlan';
import { parseMaObjectXml, saveMaObjects } from '../src/studio/maObjects';
import { readMvrDocument } from '../src/studio/mvr';
import { scanReaper } from '../src/studio/reaperExchange';
import { augmentInventory, readAugment, saveAugment } from '../src/studio/augmentExchange';
import { checkReturn, type ReturnTypeKey } from '../src/studio/nativeReturn';
import { readResolume, videoKey } from '../src/studio/resolume';
import { writeMaxConstant, writeMaxLayout, maxInventory } from '../src/studio/maxProject';
import { writeWireConstant, writeWireLayout } from '../src/studio/wireProject';

const args = process.argv.slice(2);
const reportArg = args.find((arg) => arg.startsWith('--report-dir='));
const [workspace, run] = args.filter((arg) => arg !== reportArg && !['--media', '--populated', '--edits', '--concert'].includes(arg));
if (!workspace) throw Error('Pass the private working directory containing outputs/ and work/checked-etc/.');
const outputs = join(resolve(workspace), 'outputs');
const root = realpathSync(join(outputs, 'native-roundtrip'));
const destination = reportArg ? realpathSync(reportArg.slice('--report-dir='.length)) : root;
const report = join(destination, 'returns.json');
const project = realpathSync(new URL('..', import.meta.url));
const location = relative(project, destination);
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

// Exercise the same three-way attribution that operators see in Native projects.
// Return counts only. File paths and individual names stay out of this summary.
function retainedEdits(
  kind: ReturnTypeKey, source: Uint8Array, sent: Uint8Array, returned: Uint8Array, retained: number, external = 0,
) {
  const { counts, unchanged } = traceEdits(kind, source, sent, returned);
  assert.deepEqual(counts, { retained, external, reverted: 0, diverged: 0 });
  return { counts, unchanged };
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
    lineage: retainedEdits('xml', source, revision, returned, count),
    consoleImport: compare('xml', revision, before, count),
    reopened,
  };
}
audit('grandMA3', () => maReload('OA_Round_', 3, show));
audit('grandMA3Nightfall', () => maReload('OA_Full_', 32, productionNightfall(false, 'redrocks')));

// Compare the two console workflows against an unedited XML import control.
// Passing this test requires detecting the known drift, not accepting it as a clean import.
if (args.includes('--populated')) {
  audit('grandMA3 populated sequence', () => {
    const load = (name: string) => readFileSync(join(root, 'grandma3', name));
    const [source, revision, imported, reopened, control, first, labeled, returned] = [...'ABCDEFGH'].map(
      (letter) => load('OA_DemoSeq_' + letter + '.xml'),
    );
    const importBackup = load('OA_DemoSeq_Reviewed.show'),
      labelBackup = load('OA_Labels_Only.show');
    assert(
      importBackup.length && labelBackup.length && !importBackup.equals(labelBackup),
      'Expected two distinct backups',
    );
    const rig = productionNightfall(false, 'redrocks');
    assert(revision.equals(saveMaObjects(rig, source)), 'Studio revision differs from B');
    const migration = Buffer.from(revision.toString('utf8').replace('DataVersion="2.5.1.1"', 'DataVersion="2.5.2.0"'));
    const versionChange = checkReturn(rig, 'xml', revision, migration);
    assert.equal(versionChange.issues.length, 1);
    assert.match(versionChange.issues[0], /export version/);
    const incompatible = Buffer.from(revision.toString('utf8').replace('DataVersion="2.5.1.1"', 'DataVersion="3.0.0.0"'));
    assert.throws(() => checkReturn(rig, 'xml', revision, incompatible), /1.x or 2.x/);
    assert(imported.equals(reopened), 'Imported sequence changed on reload');
    assert(
      first.equals(saveMaObjects({ ...rig, cues: rig.cues.slice(0, 1) }, source)),
      'Cue 1 differs from F',
    );
    assert(labeled.equals(saveMaObjects(rig, first)), 'Remaining cue labels differ from G');
    assert(revision.equals(labeled) && revision.equals(returned), 'In-place labels or reload changed B');
    // Verify the printable plan against the actual intermediate export. Never execute these lines.
    function instructions(before: Buffer, after: Buffer) {
      const plan = maLabelPlan(before, after);
      assert(plan && !plan.blocked, 'Expected an eligible direct label plan');
      return maLabelLines(plan, '1');
    }
    const plan = instructions(source, revision);
    const staged = [...instructions(source, first), ...instructions(first, labeled)];
    assert(plan.length === 6 && staged.length === 6 && plan.every((line, i) => line === staged[i]));
    assert.throws(() => instructions(source, reopened), /Only cue labels/);

    function importDrift(before: Buffer, after: Buffer) {
      const result = checkReturn(rig, 'xml', before, after);
      assert.equal(result.expected, 6);
      assert.equal(result.returned, 6);
      assert.equal(result.issues.length, 2945, 'Unexpected number of import differences');
      assert(
        result.issues.every((s) => /^Cue [1-6] \/ Part #1 \/ Phaser .* · .* → /.test(s)),
        'Expected changed phasers only',
      );
      return result.issues;
    }
    const changes = importDrift(revision, imported);
    const baseline = importDrift(source, control);
    assert(
      changes.every((s, i) => s === baseline[i]),
      'Import differences diverged from the unedited control',
    );
    // Check all stored attributes independently of the comparator's abbreviated issue text.
    function sequence(bytes: Buffer) {
      const parsed = parseMaObjectXml(bytes);
      assert(parsed?.kind === 'sequence' && parsed.labels.length === 6);
      return parsed.object;
    }
    // Different spare slots have different pool names and object GUIDs. After the six
    // intended edits, require every other byte of the control to equal the reopened XML.
    const relabeledControl = saveMaObjects(rig, control);
    function withoutPoolIdentity(bytes: Uint8Array) {
      const text = Buffer.from(bytes).toString('utf8');
      assert.equal(text.match(/<(?:Sequence|Part) [^>]*?\bGuid="[^"]+"/g)?.length, 9);
      assert.equal(text.match(/<Sequence [^>]*?\bName="[^"]+"/g)?.length, 1);
      return text
        .replace(/(<(?:Sequence|Part) [^>]*?)\bGuid="[^"]+"/g, '$1')
        .replace(/(<Sequence [^>]*?)\bName="[^"]+"/, '$1');
    }
    assert(
      withoutPoolIdentity(relabeledControl) === withoutPoolIdentity(reopened),
      'Unexpected changes beyond the labels, pool name and object GUIDs',
    );
    const from = sequence(revision),
      to = sequence(imported);
    const counts: Record<string, number> = {};
    for (const [tag, count] of [
      ['Phaser', 4066],
      ['Step', 5623],
    ] as const) {
      const left = Array.from(from.getElementsByTagName(tag));
      const right = Array.from(to.getElementsByTagName(tag));
      assert.equal(left.length, count);
      assert.equal(right.length, count);
      for (const [i, el] of left.entries()) {
        const other = right[i];
        const fields = new Set(
          [...Array.from(el.attributes), ...Array.from(other.attributes)].map((a) => a.name),
        );
        for (const field of fields) {
          if (el.getAttribute(field) === other.getAttribute(field)) continue;
          const key = tag + '.' + field;
          counts[key] = (counts[key] ?? 0) + 1;
        }
      }
    }
    assert.deepEqual(counts, {
      'Phaser.GridPos': 2365,
      'Phaser.GridPosMatr': 2365,
      'Phaser.Speed': 100,
      'Step.Accel': 1454,
      'Step.Decel': 1454,
      'Step.Absolute': 101,
      'Step.AbsolutePhys': 32,
    });
    const files = {
      source,
      revision,
      imported,
      reopened,
      control,
      first,
      labeled,
      returned,
      importBackup,
      labelBackup,
    };
    return {
      method: 'Existing exports of a six-cue sequence without dependencies. Backups fingerprinted only.',
      syntheticProbes: { exportVersionChangeDetected: true, unsupportedVersionRejected: true },
      hashes: Object.fromEntries(Object.entries(files).map(([key, bytes]) => [key, sha(bytes)])),
      revision: compare('xml', source, revision, 6, 6),
      spareSlotImport: {
        programmingPreserved: false,
        lineage: retainedEdits('xml', source, revision, reopened, 6, 2945),
        phasers: 4066,
        steps: 5623,
        changedPhasers: changes.length,
        changedAttributes: counts,
        uneditedImportChangedPhasers: baseline.length,
        editsVersusControl: compare('xml', control, reopened, 6, 6),
        afterApplyingSameLabels: compare('xml', relabeledControl, reopened, 6),
        identicalExceptPoolNameAndNineGuids: true,
        reload: compare('xml', imported, reopened, 6),
      },
      inPlaceLabels: {
        verifiedInstructions: plan.length,
        lineage: retainedEdits('xml', source, revision, returned, 6),
        rejectedImportedProgramming: true,
        firstCue: compare('xml', source, first, 6, 1),
        remainingCues: compare('xml', first, labeled, 6, 5),
        againstRevision: compare('xml', revision, labeled, 6),
        reload: compare('xml', labeled, returned, 6),
      },
    };
  });
}

// Explicit opt-in so a missing evidence directory cannot masquerade as a pass.
if (args.includes('--media')) {
  const media = (name: string) => readFileSync(join(root, 'resolume', name));
  audit('Resolume Arena', () => {
    const [source, sent, saved, reopened] = ['Source', 'Sent', 'Saved', 'Reloaded'].map((name) =>
      media(name + '.avc'),
    );
    const original = readResolume(source);
    const rig = productionNightfall(false, 'redrocks');
    const labels = new Map<string, string>();
    for (const deck of original.decks)
      for (const column of deck.columns) {
        if (column.clips.length && column.fields.length)
          labels.set(videoKey(deck, column), rig.cues[labels.size].name);
      }
    assert.equal(labels.size, 21);
    assert(sent.equals(original.save(labels)), 'Arena revision was not reproduced');
    const fromStudio = compare('avc', sent, reopened, 35);
    assert.equal(fromStudio.notes.filter((n) => n.includes('running position changed')).length, 1);
    return {
      hashes: [source, sent, saved, reopened].map(sha),
      edits: compare('avc', source, sent, 35, 21),
      lineage: retainedEdits('avc', source, sent, reopened, 21),
      firstSave: compare('avc', sent, saved, 35),
      secondSave: compare('avc', saved, reopened, 35),
      fromStudio,
    };
  });
  audit('Resolume Wire', () => {
    const [source, sent, saved, reopened] = ['Add', 'WireSent', 'WireSaved', 'WireReloaded'].map((name) =>
      media(name + '.wire'),
    );
    const edited = writeWireLayout(writeWireConstant(source, '5', 'amplitude', 1.25));
    assert(sent.equals(edited), 'Wire revision was not reproduced');
    const { issues, expected, returned } = checkReturn(show, 'wire', sent, saved);
    assert.equal(expected, 15);
    assert.equal(returned, 15);
    assert.equal(issues.filter((i) => i.endsWith('/ class · changed')).length, 4);
    const parse = (b: Buffer) => JSON.parse(b.toString('utf8')).patch;
    const before = parse(sent);
    assert.equal(before.connections.length, 12);
    for (const file of [saved, reopened]) {
      const after = parse(file);
      assert.deepEqual(before.connections, after.connections);
      assert.deepEqual(Object.keys(before.nodes), Object.keys(after.nodes));
      for (const id of Object.keys(before.nodes)) {
        assert.equal(before.nodes[id].class.id, after.nodes[id].class.id);
        assert.deepEqual(before.nodes[id].constants, after.nodes[id].constants);
      }
    }
    const secondSave = compare('wire', saved, reopened, 15);
    assert(secondSave.notes.some((n) => n.includes('camera position changed')));
    return {
      hashes: [source, sent, saved, reopened].map(sha),
      firstSaveChanges: issues.length,
      method: 'Wire migrated four classes. Checked all node identities, constants and ordered connections.',
      secondSave,
    };
  });
  audit('TouchDesigner graph comparison', () => {
    const td = (...names: string[]) => readFileSync(join(root, 'td', ...names));
    const sample = td('corpus', 'Sample5.toe');
    const files = ['graphs', 'verified', 'all'];
    const edited = td(...files, 'Sample5-edited.toe');
    const data = JSON.parse(td(...files, 'Sample5-rewire.json').toString('utf8'));
    assert.equal(data.schema, 'open-ambilight/touch-graph-comparison/1');
    assert.equal(data.inputSHA256, sha(sample));
    assert.equal(data.returnedSHA256, sha(edited));
    assert.equal(data.differences, 3);
    assert.deepEqual(data.counts, { inputs: 1, parameters: 1, operators: 1 });
    return {
      hashes: [sha(sample), sha(edited)],
      changes: data.counts,
      method: 'Local archive tool report matched to a deliberately changed project. No editor run.',
    };
  });
}

if (args.includes('--edits')) {
  audit('Arena generator controls', () => {
    const [source, sent, first, reopened] = ['Reloaded', 'ClipEdit', 'ClipSaved', 'ClipReloaded'].map((n) =>
      readFileSync(join(root, 'resolume', n + '.avc')),
    );
    const file = readResolume(source);
    const fields = file.decks.flatMap((d) =>
      d.columns.flatMap((c) => c.clips.flatMap((x) => x.controls ?? [])),
    );
    const edits = new Map(
      [
        ['name', 'Nightfall Matter'],
        ['Metaballs/Distance', '0.375'],
        ['Metaballs/Radius', '0.6875'],
        ['Metaballs/Fuzzyness', '0.0625'],
        ['Metaballs/Speed', '1.25'],
      ].map(([name, value]) => ['1503475748567/1797386668830/1/1561837156212/' + name, value]),
    );
    assert(sent.equals(file.save(edits)));
    for (const bytes of [first, reopened]) {
      const controls = readResolume(bytes).decks.flatMap((d) =>
        d.columns.flatMap((c) => c.clips.flatMap((x) => x.controls ?? [])),
      );
      for (const [key, value] of edits) assert.equal(controls.find((f) => f.key === key)?.value, value);
    }
    return {
      hashes: [source, sent, first, reopened].map(sha),
      fields: fields.length,
      edits: edits.size,
      firstSave: compare('avc', sent, first, 35),
      secondSave: compare('avc', sent, reopened, 35),
    };
  });
  audit('Max nested patch', () => {
    const [source, sent] = ['Source', 'Studio'].map((n) => readFileSync(join(root, 'max', n + '.maxpat')));
    assert(sent.equals(writeMaxLayout(writeMaxConstant(source, 'obj-1', 'message', 41))));
    assert.equal(maxInventory(sent).rows.length, 6);
    return {
      hashes: [source, sent].map(sha),
      scope: 'Reproduced the patch used for the manual runtime check. No editor save.',
    };
  });
  audit('TouchDesigner visual parameters', () => {
    const original = readFileSync(join(root, 'td', 'corpus', 'Sample5.toe'));
    const files = ['diffr', 'diffg', 'diffb', 'displaceweight1', 'displaceweight2'];
    for (const key of files) {
      const base = join(root, 'td', 'graphs', 'verified', 'literals', key);
      const data = JSON.parse(readFileSync(base + '.json', 'utf8'));
      const check = JSON.parse(readFileSync(base + '-compare.json', 'utf8'));
      assert.equal(data.inputSHA256, sha(original));
      assert.equal(data.returnedSHA256, sha(readFileSync(base + '.toe')));
      assert.equal(data.returnedSHA256, check.returnedSHA256);
      assert.equal(data.inputSHA256, check.inputSHA256);
      assert(data.otherMembersPreserved && data.orderVerified && data.differences === 1);
      assert.deepEqual(data.issues, check.issues);
      assert.deepEqual(data.counts, { parameters: 1 });
      assert(data.issues[0].includes('parameter ' + key + ' · changed'));
    }
    return { revisions: files.length, scope: 'Rebuilt and independently re-expanded. Runtime unverified.' };
  });
}

audit('Vectorworks', () => {
  const plot = (name: string) => readFileSync(join(outputs, name + '.mvr'));
  const source = plot('Nightfall - V4 Touring'),
    returned = plot('Nightfall - V4 Red Rocks');
  const moved = plot('Practice V4 - 400 mounts plus 25 mm');
  const original = compare('mvr', source, returned, 400);
  const revision = compare('mvr', returned, moved, 400, 400, ' · Position');
  const reduced = unzipSync(returned);
  const dependency = Object.keys(reduced).find((name) => /\.gdtf$/i.test(name));
  assert(dependency);
  delete reduced[dependency];
  const missing = checkReturn(show, 'mvr', returned, zipSync(reduced, { level: 0 }));
  assert(missing.issues.length && missing.issues.every((v) => v.includes('GDTF')));
  const root = readMvrDocument(returned, show.venue).root;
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
    providerVersion: root.getAttribute('providerVersion'),
    syntheticMissingProfileAffected: missing.issues.length,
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
  const scene = unzipSync(copy['working.a3d']);
  const resource = Object.keys(scene).find((name) => name.startsWith('Resources/'));
  assert(resource);
  delete scene[resource];
  copy['working.a3d'] = zipSync(scene, { level: 0 });
  const both = checkReturn(show, 'esf3d', bytes, zipSync(copy, { level: 0 }));
  assert(both.issues.length === 2 && both.issues.some((v) => v.endsWith(' · missing')));
  return {
    method: 'Studio in-memory edit and reparse of a vendor sample. Native Eos reload unverified.',
    eosVersion: original.eosVersion,
    sceneVersion: original.sceneVersion,
    syntheticMissingResourceDetected: true,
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

if (args.includes('--concert')) {
  audit('Eos Concert native migration', () => {
    const read = (name: string) => readFileSync(join(root, 'eos', name + '.esf3d'));
    const source = read('Concert - Source');
    const sent = read('Concert - Studio plus 25 mm');
    const returned = readFileSync(join(outputs, 'native-art', 'Concert-Eos-return.esf3d'));
    const a = augmentInventory(sent), b = augmentInventory(returned);
    const { fixtures, venue } = readAugment(source);
    fixtures[0].x += 0.025 / venue.width;
    const reproduced = saveAugment({ ...show, fixtures, venue }, source);
    assert.equal(checkReturn(show, 'esf3d', reproduced, sent).issues.length, 0);
    assert.equal(a.eosVersion, '3.0.0.307');
    assert.equal(b.eosVersion, '3.3.11.29');
    assert.deepEqual(a.units, b.units);
    const report = checkReturn(show, 'esf3d', sent, returned);
    assert.equal(report.expected, 36);
    assert.equal(report.returned, 36);
    assert.equal(report.issues.length, 2);
    assert(report.issues.some((item) => item.includes('showdat.dat')));
    assert(report.issues.some((item) => item.includes('3.0.0.307 → 3.3.11.29')));
    const first = unzipSync(unzipSync(sent)['working.a3d']);
    const second = unzipSync(unzipSync(returned)['working.a3d']);
    assert.deepEqual(first, second);
    return {
      method: 'Recreated Studio move and compared native save. Database bytes are opaque. Cue inspection requires Eos.',
      source: sha(source), sent: sha(sent), returned: sha(returned),
      lineage: retainedEdits('esf3d', source, sent, returned, 1),
      sceneVersion: b.sceneVersion, preservedSceneMembers: Object.keys(first).length,
      ...report,
    };
  });
}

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
