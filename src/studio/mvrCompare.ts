/** A read-only comparison, deliberately independent of the import and revision gates. */
import type { Element } from '@xmldom/xmldom';
import { v5 } from 'uuid';
import type { Show } from './model';
import { children, exportMvr, IDENTITY, readMvrDocument, readScene, transform } from './mvr';
import { mvrProfileSets, type GdtfMatch } from './mvrProfiles';
import { plotProfiles } from './portablePlot';
import { readEquipmentFiles } from './mvrArchive';
import { patchProfile, pastPlanning } from './patchProfile';
import { compareSceneReturns } from './mvrReturnScene';
import { cadAncestry } from './mvrCadLinks';
import { supportIndex } from './cadSupports';

type Rig = Pick<Show, 'fixtures' | 'venue' | 'set'>;
interface Mount {
  row: number;
  uuid: string;
  name: string;
  fixtureID: string;
  numericID: string;
  unit: string;
  break: number;
  breaks: number;
  address: string;
  world?: number[];
  focusId: string;
  focus?: { name: string; world: number[] };
  support?: { label: string; uuid?: string; verified: boolean };
  spec: string;
  mode: string;
  model?: string;
  slots?: number;
  profileBytes?: GdtfMatch | 'changed';
  issues: string[];
}
type Match = 'uuid' | 'number' | 'name' | 'missing' | 'unexpected' | 'ambiguous';
export interface ComparisonRow {
  match: Match;
  studio?: Mount;
  returned?: Mount;
  changes: string[];
  deltaMm?: number[];
  distanceMm?: number;
  axisDegrees?: number;
}
const validId = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) &&
  /[1-9a-f]/i.test(s) &&
  /[0-9a-e]/i.test(s);
const message = (e: unknown) => (e instanceof Error ? e.message : 'Unavailable.').slice(0, 420);
const namespace = 'bf19c2cd-4161-5d6d-90be-7c3bd26d0fe8';
function key(m: Mount) {
  const raw = m.uuid.toLowerCase();
  if (!validId(raw)) return '';
  // Studio imports one row per independent DMX break, retaining the mount UUID on break 0.
  return m.break ? v5('break/' + raw + '/' + m.break, namespace) : raw;
}
function address(node?: Element) {
  const value = node?.textContent?.trim() ?? '';
  if (!node || children(node).length || !/^\d{1,12}(\.\d{1,12})?$/.test(value)) return '';
  const offset = Number(value) - 1;
  const [u, c] = value.includes('.')
    ? value.split('.').map(Number)
    : [1 + Math.floor(offset / 512), 1 + (offset % 512)];
  return u >= 1 && u <= 32768 && c >= 1 && c <= 512 ? u + '.' + c : '';
}
function inventory(bytes: Uint8Array) {
  const root = readScene(bytes);
  const rows: Mount[] = [];
  const objects: { node: Element }[] = [];
  let mounts = 0;
  const uuids = new Map<string, number>();
  const targets = new Map<string, Mount['focus']>();
  const starts = new Map<string, Mount>();
  function add(node: Element, world: number[] | undefined, problem: string) {
    mounts++;
    const issues = problem ? [problem] : [];
    function text(field: string) {
      const parts = children(node, field);
      if (!parts.length) return '';
      const content = parts[0].textContent?.trim() ?? '';
      if (parts.length > 1 || children(parts[0]).length || content.length > 512) {
        issues.push('Invalid ' + field + '.');
        return '';
      }
      return content;
    }
    const raw = node.getAttribute('uuid') ?? '';
    const uuid = raw.length <= 128 ? raw : '';
    if (!validId(uuid)) issues.push('Missing or invalid UUID.');
    else uuids.set(uuid.toLowerCase(), (uuids.get(uuid.toLowerCase()) ?? 0) + 1);
    let name = node.getAttribute('name') ?? '';
    if (name.length > 512) {
      issues.push('Name exceeds 512 characters.');
      name = '';
    }
    if (node.getAttribute('multipatch')) issues.push('Shared fixture identity requires manual review.');
    const common = {
      uuid,
      name,
      fixtureID: text('FixtureID'),
      focusId: text('Focus').toLowerCase(),
      numericID: text('FixtureIDNumeric'),
      unit: text('UnitNumber'),
      spec: text('GDTFSpec'),
      mode: text('GDTFMode'),
      world,
    };
    for (const field of ['numericID', 'unit'] as const) {
      const value = common[field];
      if (value && (!/^-?\d{1,32}$/.test(value) || !Number.isSafeInteger(Number(value))))
        issues.push('Invalid ' + field + '.');
    }
    const lists = children(node, 'Addresses');
    const entries = lists.flatMap((l) => children(l, 'Address'));
    if (entries.length > 32) throw Error('Use at most 32 DMX breaks per fixture.');
    if (lists.length > 1) issues.push('Multiple address lists.');
    const byBreak = new Map<number, Element | undefined>();
    for (const entry of entries) {
      const b = entry.getAttribute('break') ?? '0';
      if (!/^\d+$/.test(b) || +b >= 32) {
        issues.push('Invalid break index.');
        continue;
      }
      if (byBreak.has(+b)) {
        issues.push('Duplicate address for break ' + b + '.');
        byBreak.set(+b, undefined);
      } else byBreak.set(+b, entry);
    }
    if (!byBreak.has(0)) byBreak.set(0, undefined);
    if (Math.max(...byBreak.keys()) !== byBreak.size - 1) issues.push('Nonconsecutive DMX breaks.');
    for (const [part, entry] of [...byBreak].sort((a, b) => a[0] - b[0])) {
      if (rows.length >= 8192) throw Error('A comparison supports up to 8,192 patch rows per side.');
      const row: Mount = {
        ...common,
        row: rows.length + 1,
        break: part,
        breaks: byBreak.size,
        address: address(entry),
        issues: [...new Set(issues)],
      };
      if (!row.address) row.issues.push('Missing or invalid DMX address.');
      else {
        const prior = starts.get(row.address);
        if (prior) {
          const reason = 'Duplicate DMX start ' + row.address + '.';
          if (!prior.issues.includes(reason)) prior.issues.push(reason);
          row.issues.push(reason);
        } else starts.set(row.address, row);
      }
      rows.push(row);
      objects.push({ node });
    }
  }
  function visit(node: Element, parent: number[] | undefined, depth: number, problem = '') {
    if (depth > 64) throw Error('The MVR scene contains too many nested groups.');
    const lists = children(node, 'ChildList');
    if (lists.length > 1) throw Error('Multiple ChildList nodes on one parent.');
    let world: number[] | undefined;
    if (parent)
      try {
        if (children(node, 'ChildPosition').length) throw Error('ChildPosition requires parent geometry.');
        world = transform(node, parent);
        if (world.slice(9).some((v) => Math.abs(v) > 1e12)) throw Error('Position out of range.');
      } catch (e) {
        problem = 'Unknown pose. ' + message(e);
        world = undefined;
      }
    if (node.localName === 'Fixture') add(node, world, problem);
    if (node.localName === 'FocusPoint') {
      const id = (node.getAttribute('uuid') ?? '').toLowerCase();
      targets.set(
        id,
        world && !problem && !targets.has(id) && validId(id)
          ? { name: node.getAttribute('name') ?? '', world }
          : undefined,
      );
    }
    for (const child of children(lists[0])) visit(child, world, depth + 1, problem);
  }
  const scenes = children(root, 'Scene'),
    layers = children(scenes[0], 'Layers');
  if (scenes.length !== 1 || layers.length !== 1) throw Error('Expected a single MVR scene and layer list.');
  for (const layer of children(layers[0], 'Layer')) visit(layer, IDENTITY, 0);
  if (root.getElementsByTagNameNS('*', 'Fixture').length !== mounts)
    throw Error('Some fixtures have no valid layer or child list.');
  for (const row of rows) {
    if ((uuids.get(row.uuid.toLowerCase()) ?? 0) > 1) row.issues.push('Duplicate mount UUID.');
    if (row.focusId) {
      row.focus = targets.get(row.focusId);
      if (!row.focus || uuids.has(row.focusId)) row.issues.push('Missing, duplicated or invalid FocusPoint.');
    }
  }
  return { rows, mounts, root, objects };
}

/** Compare two actual archive inventories, independently of the open Studio show.
 * A fallback by name or fixture number is useful for review, never proof of identity. */
// Exact field history complements the tolerance- and asset-aware return check.
// Never infer an identity from a recycled fixture number or display label.
export function mountInventory(bytes: Uint8Array) {
  const rows: [string, unknown][] = [];
  const seen = new Set<string>();
  for (const mount of inventory(bytes).rows) {
    const id = key(mount);
    if (!id || seen.has(id)) throw Error('Unique mount UUIDs are required to trace plot revisions.');
    seen.add(id);
    const { row: _row, uuid: _uuid, issues: _issues, ...fields } = mount;
    for (const [field,value] of Object.entries(fields))
      rows.push([mount.uuid + ' / ' + mount.break + ' · ' + field, value ?? null]);
  }
  if (!rows.length) throw Error('No UUID-linked mounts to trace in this drawing.');
  return { scope: 'MVR mount fields by UUID and break', rows };
}

export function compareReturnedMounts(expected: Uint8Array, returned: Uint8Array) {
  const a = inventory(expected), b = inventory(returned);
  const issues: string[] = [];
  const filename = (spec: string) => /\.gdtf$/i.test(spec) ? spec : spec + '.gdtf';
  const names = (rows: Mount[]) => new Set(rows.map(m => m.spec).filter(Boolean).map(filename));
  const originals = readEquipmentFiles(expected, names(a.rows));
  const actual = readEquipmentFiles(returned, names(b.rows));
  const checked = new Map<string, boolean>();
  let renamed = 0, lostNumbers = 0, remaining = 128 * 1024 * 1024;
  for (const row of pair(a.rows, b.rows)) {
    const source = row.studio ?? row.returned!;
    const details = [...(row.studio?.issues ?? []), ...(row.returned?.issues ?? [])];
    if (row.match !== 'uuid' || !row.studio || !row.returned) details.push(row.match === 'number' || row.match === 'name' ? 'UUID changed' : row.match);
    else {
      const x = row.studio, y = row.returned;
      const from = filename(x.spec), to = filename(y.spec);
      const file = originals[from], copy = actual[to];
      const k = JSON.stringify([from, to]);
      if (!checked.has(k)) {
        if ((remaining -= file?.length ?? 0) < 0) throw Error('Too many GDTF comparisons.');
        checked.set(k, !!file?.length && file.length === copy?.length && file.every((v,i) => v === copy[i]));
      }
      const same = checked.get(k);
      if (!same) details.push('Missing or changed GDTF contents');
      for (const field of differences(x, y, row.match).changes) {
        if (field === 'Profile link' && same) renamed++;
        else if (field === 'Numeric ID' && x.numericID && !y.numericID && x.fixtureID === x.numericID && y.fixtureID === x.fixtureID) lostNumbers++;
        else details.push(field);
      }
      if (x.breaks !== y.breaks) details.push('DMX breaks');
    }
    if (details.length) issues.push(source.name + ' · ' + source.uuid + ' / ' + source.break + ' · ' + [...new Set(details)].join(', '));
  }
  const notes: string[] = [];
  if (renamed) notes.push(renamed + ' profile links renamed with byte-identical GDTF files.');
  if (lostNumbers) notes.push(lostNumbers + ' redundant numeric IDs removed. FixtureID and UUID retained.');
  const scene = compareSceneReturns(expected, a.root, returned, b.root);
  if (!a.rows.length && !scene.expected) throw Error('The reference plot has no fixture mounts or usable scenery.');
  issues.push(...scene.issues);
  notes.push(...scene.notes);
  const geometry = { expected: scene.expected, returned: scene.returned, requiresReview: scene.requiresReview };
  if (!a.rows.length) return { expected: scene.expected, returned: scene.returned, issues, notes, scene: geometry };
  return { expected: a.rows.length, returned: b.rows.length, issues, notes, scene: geometry };
}

function differences(a: Mount, b: Mount, match: Match): ComparisonRow {
  const changes: string[] = [];
  const row: ComparisonRow = { match, studio: a, returned: b, changes };
  if (match !== 'uuid') changes.push('UUID');
  if (a.focusId !== b.focusId) changes.push('Focus assignment');
  else if (a.focus && b.focus) {
    if (a.focus.name !== b.focus.name) changes.push('Focus label');
    const delta = a.focus.world.map((v, i) => v - b.focus!.world[i]);
    if (Math.hypot(...delta.slice(9)) > 0.001) changes.push('Focus position');
    if (delta.slice(0, 9).some((v) => Math.abs(v) > 1e-6)) changes.push('Focus basis');
  }
  for (const [field, title] of [
    ['name', 'Name'],
    ['fixtureID', 'Fixture ID'],
    ['numericID', 'Numeric ID'],
    ['unit', 'Unit'],
    ['address', 'DMX'],
  ] as const)
    if (a[field] !== b[field]) changes.push(title);
  if (a.mode !== b.mode) changes.push('Mode');
  if (
    a.spec.replace(/\.gdtf$/i, '') !== b.spec.replace(/\.gdtf$/i, '') &&
    (a.spec || !a.model || a.model !== b.model)
  )
    changes.push('Profile link');
  if (b.profileBytes === 'changed') changes.push('Profile bytes');
  if (a.model && b.model && a.model !== b.model && (!b.profileBytes || b.profileBytes === 'changed'))
    changes.push('Model');
  if (a.slots !== undefined && b.slots !== undefined && a.slots !== b.slots) changes.push('Footprint');
  const u = a.world,
    v = b.world;
  if (u && v) {
    row.deltaMm = v.slice(9).map((n, i) => n - u[i + 9]);
    row.distanceMm = Math.hypot(...row.deltaMm);
    if (row.distanceMm > 0.001) changes.push('Position');
    let angle = 0,
      scale = false;
    for (const i of [0, 3, 6]) {
      const x = u.slice(i, i + 3),
        y = v.slice(i, i + 3);
      const l = Math.hypot(...x),
        r = Math.hypot(...y);
      if (Math.abs(l - r) > 1e-6) scale = true;
      const dot = x.reduce((n, c, j) => n + (c / l) * (y[j] / r), 0);
      angle = Math.max(angle, (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI);
    }
    row.axisDegrees = angle;
    if (angle > 0.001) changes.push('Orientation');
    if (scale) changes.push('Scale');
  }
  return row;
}

// Never infer a channel footprint from a model name or the preceding row.
// Start collisions are reported by inventory() even without known slot counts.
function checkSpans(rows: Mount[]) {
  const spans = rows
    .flatMap((m) => {
      if (!m.address || !m.slots) return [];
      const [universe, start] = m.address.split('.').map(Number);
      const end = start + m.slots - 1;
      if (end > 512) m.issues.push('Footprint extends beyond universe ' + universe + '.');
      return [{ m, universe, start, end }];
    })
    .sort((a, b) => a.universe - b.universe || a.start - b.start);
  let prior: (typeof spans)[number] | undefined;
  for (const span of spans) {
    if (prior && prior.universe === span.universe && span.start <= prior.end && span.start !== prior.start) {
      for (const m of [prior.m, span.m])
        if (!m.issues.includes('Overlapping DMX footprints.')) m.issues.push('Overlapping DMX footprints.');
    }
    if (!prior || prior.universe !== span.universe || span.end > prior.end) prior = span;
  }
}

const numberKeys = (m: Mount) => [
  ...new Set(
    [m.fixtureID, /^\d+$/.test(m.numericID) && Number.isSafeInteger(+m.numericID) ? m.numericID : '']
      .map((s) => (/^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s))
      .filter((s) => s && s !== '0'),
  ),
];
const names = (m: Mount) => (m.name.trim() ? [m.name.trim()] : []);
function index(rows: Mount[], keys: (m: Mount) => string[]) {
  const map = new Map<string, Mount | null>();
  for (const row of rows) for (const k of keys(row)) if (k) map.set(k, map.has(k) ? null : row);
  return map;
}
function pair(a: Mount[], b: Mount[]) {
  const pairs = new Map<Mount, { target: Mount; match: Match }>();
  const used = new Set<Mount>(),
    ambiguous = new Set<Mount>();
  const id = (m: Mount) => [key(m)];
  const aIds = index(a, id),
    bIds = index(b, id);
  for (const m of [...a, ...b])
    if (
      m.issues.includes('Duplicate mount UUID.') ||
      aIds.get(key(m)) === null ||
      bIds.get(key(m)) === null
    ) {
      ambiguous.add(m);
      if (!m.issues.includes('Duplicate mount UUID.')) m.issues.push('UUID collision in comparison.');
    }
  for (const row of a) {
    const other = bIds.get(key(row));
    if (other && !ambiguous.has(row) && !ambiguous.has(other)) {
      pairs.set(row, { target: other, match: 'uuid' });
      used.add(other);
    }
  }
  // Require unique, reciprocal evidence on both sides. A changed UUID never
  // becomes an exact match, even if multiple human-readable labels agree.
  function candidates(from: Mount[], to: Mount[], fixed: (m: Mount) => boolean) {
    const result = new Map<Mount, { target: Mount; match: Match }>();
    for (const [match, keys] of [
      ['number', numberKeys],
      ['name', names],
    ] as const) {
      const local = index(from, keys),
        remote = index(to, keys);
      for (const m of from) {
        if (fixed(m) || ambiguous.has(m)) continue;
        for (const k of keys(m)) {
          if (!remote.has(k)) continue;
          const target = remote.get(k),
            prev = result.get(m);
          if (!target || !local.get(k)) {
            if (match === 'name' && prev?.match === 'number') continue;
            ambiguous.add(m);
            break;
          }
          if (prev && target !== prev.target) {
            ambiguous.add(m);
            break;
          }
          if (!prev) result.set(m, { target, match });
        }
      }
    }
    return result;
  }
  const ab = candidates(a, b, (m) => pairs.has(m)),
    ba = candidates(b, a, (m) => used.has(m));
  for (const [m, p] of ab) {
    if (!ambiguous.has(m) && !ambiguous.has(p.target) && ba.get(p.target)?.target === m) {
      pairs.set(m, p);
      used.add(p.target);
    } else ambiguous.add(m);
  }
  for (const m of ba.keys()) if (!used.has(m)) ambiguous.add(m);
  function unmatched(m: Mount, side: 'studio' | 'returned'): ComparisonRow {
    const conflict = ambiguous.has(m);
    if (conflict)
      m.issues.push('Identity is duplicated, conflicting or already matched. Review both inventories.');
    return {
      match: conflict ? 'ambiguous' : side === 'studio' ? 'missing' : 'unexpected',
      [side]: m,
      changes: [],
    };
  }
  const rows = a.map((m): ComparisonRow => {
    const p = pairs.get(m);
    return p ? { studio: m, returned: p.target, match: p.match, changes: [] } : unmatched(m, 'studio');
  });
  return [...rows, ...b.filter((m) => !used.has(m)).map((m) => unmatched(m, 'returned'))];
}

export function compareMvr(show: Rig, bytes: Uint8Array) {
  const warnings: string[] = [];
  const file = inventory(bytes);
  const { parents: cadParents } = cadAncestry(file);
  const supports = supportIndex(show);
  // Only a verified Studio delivery can distinguish an explicitly free unit
  // from a flattened drawing. The text check just avoids an extra strict
  // archive read on other files. Public ancestry always takes precedence.
  let deliveredHangs: Record<string, string | null> | undefined;
  if (file.mounts && cadParents.every((path) => path.length === 1 && path[0].kind === 'Layer')) {
    const studio = children(children(file.root, 'UserData')[0], 'Data').find(
      (d) => d.getAttribute('provider') === 'Open Ambilight' && d.getAttribute('ver') === '1',
    );
    if (studio?.textContent && /"hangs"\s*:/.test(studio.textContent)) {
      try {
        deliveredHangs = readMvrDocument(bytes, show.venue).deliveredHangs;
      } catch {
        // The public inventory remains useful even with broken embedded data.
      }
      if (!deliveredHangs) warnings.push('Studio support links could not be verified. Existing links are unchanged.');
    }
  }
  const nesting = file.rows.map((m, i) => {
    const parent = cadParents[i].findLast((p) => p.kind === 'Truss' || p.kind === 'SceneObject');
    const uuid = m.uuid.toLowerCase();
    const mount = supports.drawing({ cadParents, deliveredHangs }, i, uuid);
    if (!mount) return;
    m.support = {
      label: parent?.name || mount.label,
      uuid: parent ? parent.uuid : deliveredHangs?.[uuid] ?? undefined,
      verified: !mount.problem,
    };
    if (mount.problem) m.issues.push('Support · ' + mount.problem);
    return mount;
  });
  if (!file.mounts) warnings.push('No fixtures in this file. Check whether you received only scenery.');
  let links: ReturnType<typeof plotProfiles>['links'] | undefined;
  try {
    if (show.fixtures.length) links = plotProfiles(show.fixtures).links;
  } catch (e) {
    warnings.push('Studio portable profile links unavailable. ' + message(e));
  }
  // Use the same generated labels, deck datum and mount axes as the actual exporter.
  // Strip detailed channel declarations from private metadata. They can exceed
  // the scene XML limit on large shows and are never used for comparison.
  const baseline = inventory(
    exportMvr(
      show.fixtures.map((f) => ({ ...f, personality: undefined, pixelFeed: undefined })),
      show.venue,
      links,
    ),
  );
  const known = new Map(links?.map((p) => [p.file, p]));
  let resolve: ReturnType<typeof mvrProfileSets> | undefined;
  try {
    resolve = mvrProfileSets(bytes, new Set(file.rows.map((m) => m.spec).filter(Boolean)));
  } catch (e) {
    warnings.push('Embedded profile check unavailable. ' + message(e));
  }
  const seen = new Map<string, GdtfMatch | undefined>();
  const check = (name: string, p: ReturnType<typeof patchProfile>) => {
    const k = JSON.stringify([name, p.file]);
    if (!seen.has(k)) seen.set(k, resolve?.matches(name, p.bytes));
    return seen.get(k);
  };
  for (const m of file.rows) {
    if (!resolve) {
      m.issues.push('Profile could not be checked.');
      continue;
    }
    const name = /\.gdtf$/i.test(m.spec) ? m.spec : m.spec + '.gdtf';
    const generated = known.get(name);
    if (generated) {
      if (!check(name, generated)) m.issues.push('Linked Studio profile is absent or its bytes changed.');
      else if (m.mode === generated.mode && m.breaks === 1) {
        m.slots = generated.slots;
        continue;
      }
    }
    try {
      const group = resolve(m.spec, m.mode),
        profile = group[m.break];
      if (!profile) throw Error('No matching profile break.');
      m.slots = profile.channels.length;
      m.model = profile.manufacturer + ' · ' + profile.name;
      if (group.length > 1) m.mode = profile.mode;
      if (group.length !== m.breaks) m.issues.push('Profile and patch break counts differ.');
    } catch (e) {
      m.issues.push('Profile unresolved. ' + message(e));
    }
  }
  for (const [i, m] of baseline.rows.entries()) {
    const f = show.fixtures[i],
      p = f.personality;
    m.slots = links?.[i]?.slots ?? p?.channels.length;
    if (p) m.model = p.manufacturer + ' · ' + p.name;
    if (!links) m.mode = p?.mode ?? '';
  }
  checkSpans(baseline.rows);
  checkSpans(file.rows);
  const rows = pair(baseline.rows, file.rows);
  const legacy = new Map<string, ReturnType<typeof patchProfile>[]>();
  const totals = {
    uuid: 0,
    number: 0,
    name: 0,
    missing: 0,
    unexpected: 0,
    ambiguous: 0,
    changed: 0,
    issues: 0,
  };
  for (const row of rows) {
    const { studio: a, returned: b } = row;
    if (a && b) {
      const f = show.fixtures[a.row - 1];
      const link = links?.[a.row - 1];
      if (link && resolve && b.spec) {
        // CAD editors frequently rename or repackage unchanged profiles.
        b.profileBytes = check(b.spec, link);
        if (!b.profileBytes && (b.model?.includes(' · OA ') || b.spec.startsWith('OA-'))) {
          if (!legacy.has(link.file))
            legacy.set(
              link.file,
              pastPlanning.map((version) => patchProfile(f, version)),
            );
          const original = legacy.get(link.file)!.find((p) => check(b.spec, p));
          if (original) {
            b.profileBytes = check(b.spec, original);
            if (b.spec.replace(/\.gdtf$/i, '') === original.file.slice(0, -5)) a.spec = original.file;
          } else if (b.slots !== undefined && a.model !== b.model) b.profileBytes = 'changed';
        }
      }
      if (!b.profileBytes && f.personality && b.model === a.model) {
        // Originals may use a vendor filename that Studio doesn't retain.
        // Compare resolved models and original mode labels in that case.
        a.spec = '';
        a.mode = f.personality.mode;
      }
      Object.assign(row, differences(a, b, row.match));
      const mount = nesting[b.row - 1];
      if (mount && row.match === 'uuid') {
        const current = supports.current(f.id);
        a.support = { label: current.label, uuid: current.key ?? undefined, verified: !current.problem };
        if (current.problem) a.issues.push('Support · ' + current.problem);
        if (!mount.problem && !current.problem && mount.key !== current.key) row.changes.push('Support');
      }
    }
    totals[row.match]++;
    if (row.match === 'uuid' && row.changes.length) totals.changed++;
    if (a?.issues.length || b?.issues.length) totals.issues++;
  }
  const repacked = rows.filter((row) => row.returned?.profileBytes === 'repacked').length;
  if (repacked) warnings.push(`Repacked GDTF on ${repacked} fixture${repacked === 1 ? '' : 's'} · all files identical`);
  return {
    format: 'open-ambilight.mvr-comparison/1',
    studioRows: baseline.rows.length,
    returnedRows: file.rows.length,
    returnedMounts: file.mounts,
    totals,
    warnings,
    rows,
  };
}
export type MvrComparison = ReturnType<typeof compareMvr>;

export function mvrComparisonCsv(report: MvrComparison) {
  const quote = (v: unknown) => {
    const s = String(v ?? '');
    return (
      '"' +
      (typeof v === 'string' && /^(?:[\r\n\t]|\s*[=+@-])/.test(s) ? "'" : '') +
      s.replaceAll('"', '""') +
      '"'
    );
  };
  const sides = ['Studio', 'Returned'];
  const fields = [
    'Row',
    'Name',
    'UUID',
    'Fixture ID',
    'Numeric ID',
    'Unit',
    'Break',
    'DMX',
    'GDTF',
    'Mode',
    'Model',
    'Slots',
    'Planning profile bytes',
    'X mm',
    'Y mm',
    'Z mm',
    'Issues',
  ];
  const data = (m?: Mount) => [
    m?.row,
    m?.name,
    m?.uuid,
    m?.fixtureID,
    m?.numericID,
    m?.unit,
    m?.break,
    m?.address,
    m?.spec,
    m?.mode,
    m?.model,
    m?.slots,
    m?.profileBytes,
    m?.world?.[9],
    m?.world?.[10],
    m?.world?.[11],
    m?.issues.join(' | '),
  ];
  const lines = [
    [
      'Identity',
      'Changes',
      'Delta X mm',
      'Delta Y mm',
      'Delta Z mm',
      'Distance mm',
      'Largest axis difference deg',
      ...sides.flatMap((side) => fields.map((k) => side + ' ' + k)),
    ],
    ...report.rows.map((r) => [
      r.match,
      r.changes.join(' | '),
      ...(r.deltaMm ?? ['', '', '']),
      r.distanceMm,
      r.axisDegrees,
      ...data(r.studio),
      ...data(r.returned),
    ]),
  ];
  return '\uFEFF' + lines.map((line) => line.map(quote).join(',')).join('\r\n') + '\r\n';
}
