import { XMLSerializer, type Element } from '@xmldom/xmldom';
import { strToU8 } from 'fflate';
import { readMvrDocument, rollBasis, stableUuid } from './mvr';
import { matchesCadRig } from './mvrCad';
import { validateRig, type Fixture, type Venue } from './model';
import { buildPatch } from './patch';
import { formatMatrix, localMatrix } from './mvrLocal';
import { replaceScene } from './mvrArchive';

export interface MvrChange {
  number: string;
  name: string;
  rename?: string;
  position?: string;
  patch?: string;
}

// Construct the handoff from an explicit allowlist. The internal review has
// original names, modes, before values and archive bytes that must stay out.
type PlotEdit = {
  uuid: string;
  name?: string;
  address?: { universe: number; channel: number };
  addresses?: { break: number; universe: number; channel: number }[];
  worldPositionMm?: number[];
  worldBasis?: number[];
};

function direct(node: Element, name: string) {
  for (let n = node.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n as Element).localName === name) return n as Element;
  }
}

function position(f: Fixture, venue: Venue, floor: number) {
  return [
    (f.x - 0.5) * venue.width * 1000,
    (f.depth - 0.5) * venue.depth * 1000,
    (1 - f.y) * venue.height * 1000 + floor,
  ];
}

function place(matrix: number[]) {
  return (
    matrix
      .slice(9)
      .map((n) => +n.toFixed(3))
      .join(', ') + ' mm'
  );
}
const address = (f: Fixture) => f.dmxUniverse + '.' + f.dmxChannel;
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 + Math.abs(a) * 1e-10;
const different = (a: number[], b: number[]) => a.some((n, i) => !near(n, b[i]));

function sameNumbers(a: Fixture, b: Fixture) {
  return (
    a.mvr?.fixtureId === b.mvr?.fixtureId &&
    a.mvr?.unitNumber === b.mvr?.unitNumber &&
    a.mvr?.fixtureIdNumeric === b.mvr?.fixtureIdNumeric
  );
}

function sameMode(a: Fixture, b: Fixture) {
  if (a.profile !== b.profile || a.ledCount !== b.ledCount) return false;
  const x = a.personality,
    y = b.personality;
  if (!x || !y) return x === y;
  // JSON object key order is immaterial. Physical channel order is not.
  return (
    x.catalog === y.catalog &&
    x.manufacturer === y.manufacturer &&
    x.name === y.name &&
    x.mode === y.mode &&
    x.cells === y.cells &&
    x.panRange === y.panRange &&
    x.tiltRange === y.tiltRange &&
    x.channels.length === y.channels.length &&
    x.channels.every((ch, i) => {
      const other = y.channels[i];
      return (
        ch.name === other.name &&
        ch.role === other.role &&
        ch.cell === other.cell &&
        ch.value === other.value &&
        JSON.stringify(ch.range) === JSON.stringify(other.range)
      );
    })
  );
}

/** Edit a copy of a vendor plot in place. Original per-fixture UUIDs, mount
 * hierarchy, profiles and scenic resources remain the source of truth. */
export function reviseMvr(bytes: Uint8Array, fixtures: Fixture[], venue: Venue) {
  validateRig(fixtures, venue);
  const patch = buildPatch(fixtures);
  if (!patch.valid) throw Error(patch.errors[0] || 'Resolve patch conflicts before revising the MVR.');
  const source = readMvrDocument(bytes, venue);
  if (source.studio) throw Error('This is a Studio fixture export. Use Export MVR for a fresh fixture list.');
  if (source.fixtures.length !== fixtures.length)
    throw Error(
      'Fixture count differs from the source. Use the original plot without adding or removing fixtures.',
    );
  // A returned portable plot may have lost Studio metadata and acquired new
  // library filenames and numbers. Only allow local IDs when the entire
  // returned rig matches the generated profile bytes, modes and mount UUIDs.
  const current = { fixtures, venue };
  const cad = matchesCadRig(bytes, source, current);
  const edits = new Map(fixtures.map((f) => [(cad ? stableUuid(f.id) : f.id).toLowerCase(), f]));
  if (edits.size !== fixtures.length) throw Error('Ambiguous fixture IDs. Check the original plot.');
  if (!cad && source.fixtures.some((f) => !edits.has(f.id.toLowerCase()))) {
    const exported = new Set(fixtures.map((f) => stableUuid(f.id).toLowerCase()));
    if (source.fixtures.every((f) => exported.has(f.id.toLowerCase())))
      throw Error(
        'Fixture UUIDs match, but Studio could not verify all original planning profiles and modes. Compare the returned MVR before revising it.',
      );
  }
  const changes: MvrChange[] = [];
  const editsOnly: PlotEdit[] = [];
  const expected: number[][] = [];
  const doc = source.root.ownerDocument;
  const modes = new Set<string>();
  const originalNames = new Set<string>();
  if (!doc) throw Error('Missing scene document.');
  // A multi-break fixture has several independently addressed Studio rows but
  // exactly one source node, mount, name and UUID. Write that shared data once.
  let shared: { name: string; change: MvrChange; delta: PlotEdit; goal?: number[] };
  source.objects.forEach(({ node, world, parent, address: addr, breakIndex, breakCount }, i) => {
    const uuid = node.getAttribute('uuid') || '';
    const before = source.fixtures[i];
    const f = edits.get(before.id.toLowerCase());
    if (!f || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uuid) || !/[1-9a-f]/i.test(uuid))
      throw Error('Cannot match the UUID for ' + before.name + '. Choose the original MVR for this rig.');
    if (!cad && !sameMode(before, f))
      throw Error(
        before.name +
          ' · Fixture mode or channel map changed. Match the original mode before updating the source.',
      );
    if (!cad && !sameNumbers(f, before))
      throw Error(
        before.name + ' · Plot numbers differ. Choose the original file and reconcile fixture numbers.',
      );
    const spec = direct(node, 'GDTFSpec')?.textContent?.trim();
    if (!spec || (!cad && !f.personality))
      throw Error(before.name + ' · Choose a plot with embedded GDTF profiles.');
    modes.add(JSON.stringify([spec, direct(node, 'GDTFMode')?.textContent?.trim()]));
    originalNames.add(spec);
    if (!breakIndex)
      shared = {
        name: f.name,
        change: { number: before.mvr?.fixtureId || String(i + 1), name: before.name },
        delta: { uuid },
      };
    const { change, delta } = shared;
    if (!breakIndex && before.name !== f.name) {
      if (/[\ud800-\udfff\ufffe\uffff]/u.test(f.name)) throw Error('Choose a valid XML fixture name.');
      node.setAttribute('name', f.name);
      change.rename = f.name;
      delta.name = f.name;
    }
    if (address(before) !== address(f)) {
      addr.textContent = addr.textContent?.includes('.')
        ? address(f)
        : String((f.dmxUniverse - 1) * 512 + f.dmxChannel);
      const line = address(before) + ' → ' + address(f);
      const patch = { universe: f.dmxUniverse, channel: f.dmxChannel };
      if (breakCount > 1) {
        change.patch = [change.patch, 'MVR break ' + breakIndex + ' · ' + line].filter(Boolean).join(' / ');
        (delta.addresses ??= []).push({ break: breakIndex, ...patch });
      } else {
        change.patch = line;
        delta.address = patch;
      }
    }
    // Reconstruct a Studio fixture exactly as exportMvr does. The lowest
    // fixture in an external file need not be the original Studio deck datum.
    const moved = position(f, venue, cad ? (venue.mvrFloorMm ?? 0) : source.floor);
    const rotated = f.rotation !== before.rotation;
    const original = world.slice(0, 9);
    const planar = rotated ? rollBasis(f.rotation, original) : original;
    // A hanging position can turn all three mount axes without changing
    // the front-view roll. Keep the source mount for ordinary plot edits.
    const linked = f.mvr?.sourceId === f.id && f.mvr.basis;
    const basis = cad ? rollBasis(f.rotation, f.mvr?.basis) : linked ? rollBasis(f.rotation, linked) : planar;
    const goal = [...basis, ...moved];
    expected.push(goal);
    if (!breakIndex) shared.goal = goal;
    else if (shared.name !== f.name || different(shared.goal!, goal))
      throw Error(
        before.name + ' · All breaks share one source fixture. Match their names, positions and orientation.',
      );
    if (!breakIndex && different(goal, world)) {
      if (direct(node, 'ChildList')?.getElementsByTagName('*').length)
        throw Error(
          before.name + ' · Move the parent and its attached objects in the source design application.',
        );
      let matrix = direct(node, 'Matrix');
      if (!matrix) {
        const tag = node.prefix ? node.prefix + ':Matrix' : 'Matrix';
        matrix = doc.createElementNS(node.namespaceURI, tag);
        node.insertBefore(matrix, node.firstChild);
      }
      matrix.textContent = formatMatrix(localMatrix(parent, goal));
      const parts = [];
      if (different(moved, world.slice(9))) parts.push(place(world) + ' → ' + place(goal));
      if (rotated) parts.push(+before.rotation.toFixed(4) + '° → ' + +f.rotation.toFixed(4) + '°');
      if (different(basis, planar)) parts.push('3D mount orientation');
      change.position = parts.join(' · ');
      if (different(moved, world.slice(9))) delta.worldPositionMm = moved;
      if (different(basis, original)) delta.worldBasis = basis;
    }
    if (breakIndex === breakCount - 1 && (change.position || change.patch || change.rename)) {
      changes.push(change);
      editsOnly.push(delta);
    }
  });
  const summary = {
    changes,
    report: {
      format: editsOnly.some((edit) => edit.addresses)
        ? 'open-ambilight/plot-changes/2'
        : 'open-ambilight/plot-changes/1',
      coordinates:
        'Absolute MVR world XYZ in millimetres. Mount basis in U, V, W order. DMX universe and channel start at 1. MVR breaks start at 0.',
      edits: editsOnly,
    },
    count: source.fixtureCount,
    patchRows: fixtures.length,
    modes: modes.size,
    profiles: originalNames.size,
    scenery: source.root.getElementsByTagNameNS('*', 'SceneObject').length,
    layers: source.root.getElementsByTagNameNS('*', 'Layer').length,
    universes: patch.universes.length,
  };
  if (!changes.length) return { ...summary, bytes: undefined };
  const xml = strToU8(new XMLSerializer().serializeToString(doc));
  const revised = replaceScene(bytes, xml);
  // Read back the actual downloadable bytes, including the fixture archives.
  const check = readMvrDocument(revised, venue);
  if (check.objects.length !== expected.length)
    throw Error('The returned plot changed size. No download was created.');
  if (cad && !matchesCadRig(revised, check, current))
    throw Error('Could not verify the revised CAD profile assignments. Keep the original file.');
  for (const [i, { world, node }] of check.objects.entries()) {
    const original = source.fixtures[i];
    const fixture = check.fixtures[i];
    const desired = edits.get(original.id.toLowerCase())!;
    if (
      fixture.id !== original.id ||
      fixture.name !== desired.name ||
      address(fixture) !== address(desired) ||
      !sameNumbers(fixture, original) ||
      !sameMode(fixture, cad ? original : desired) ||
      ['GDTFSpec', 'GDTFMode'].some(
        (field) => direct(node, field)?.textContent !== direct(source.objects[i].node, field)?.textContent,
      ) ||
      different(expected[i], world)
    ) {
      throw Error('Could not verify the revised fixture ' + original.name + '. Keep the original file.');
    }
  }
  return { ...summary, bytes: revised };
}

export type MvrRevision = ReturnType<typeof reviseMvr>;
