import { validateBundle, exportBundle, maxJson, type ProductionBundle } from './bundleData';
import { readBundle } from './bundle';
import { importCsv, MvrImportError } from './exchange';
import { readMvrFile } from './mvrReader';
import { mvrDraft, sceneGroups } from './mvrDraft';
import { groups, kinds, validateShow, type Show, type Fixture } from './model';
import { createShow } from './presets';
import { venueTemplates } from './venueStudies';
import { mapRig, type TourRules, type TourLink } from './tourMap';
import { checkFeeds } from './tourPixels';
import { physicalBank, pixelInput } from './pixelLook';

export type Transfer = {
  saved?: boolean;
  destination: Show;
  rules: TourRules;
  aim: 'same' | 'clear' | 'copy';
  selection: 'roles' | 'fixtures';
  notes: string[];
};
export const transferFormat = 'open-ambilight/tour/1';
export const rigTemplates = {
  amphitheatre: 'Outdoor festival · 400',
  ...venueTemplates,
  sandstone: 'Sandstone · 88',
  waves: 'Linear waves',
  breakup: 'Profile texture',
  theatre: 'School theatre · 36',
  arena: 'Arena',
  red_rocks_stage: 'Canyon concert',
  dj_booth: 'DJ booth',
  strip120: 'Single strip · 120 pixels',
  classic_house: 'House & garden',
  winter: 'Holiday house',
  smart_living_room: 'Living room',
  four: 'Desktop · 4 strips',
  wall: 'Video wall · 200k pixels',
};
export const fixtureLabel = (f: Fixture) => f.personality?.name ?? kinds[f.kind];
const addr = (f: Fixture) => f.dmxUniverse + '.' + String(f.dmxChannel).padStart(3, '0');
const safeCell = (s: string | number) =>
  typeof s === 'number'
    ? String(s)
    : '"' + (/^(?:'|\s*[=+\-@＝＋－＠]|\s*[\t\r\n])/u.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
export const csv = (rows: (string | number)[][]) =>
  '\uFEFF' + rows.map((r) => r.map(safeCell).join(',')).join('\r\n') + '\r\n';
export const reasons = {
  id: 'Same ID',
  name: 'Name',
  position: 'Position',
  manual: 'Pinned',
  unmapped: 'No match',
  skip: 'Skipped',
};
export function tourCsv(
  source: Show,
  destination: Show,
  links: TourLink[],
  selection: Transfer['selection'],
  routed?: Fixture[],
) {
  const target = new Map(destination.fixtures.map((f, i) => [f.id, i]));
  const used = new Set<string>();
  const columns = ['No.', 'Fixture', 'Group', 'Type', 'Mode', 'Address', 'Pixels', 'Enabled', 'ID'];
  if (routed) columns.push('Pixel feed');
  function describe(f?: Fixture, i = 0) {
    return f
      ? [
          i + 1,
          f.name,
          groups[f.group],
          kinds[f.kind],
          f.personality
            ? [f.personality.manufacturer, f.personality.name, f.personality.mode].join(' / ')
            : f.profile,
          addr(f),
          f.ledCount,
          f.enabled ? 'yes' : 'no',
          f.id,
          ...(routed ? [physicalBank(f) ? pixelInput(f) ?? 'layers' : ''] : []),
        ]
      : columns.map(() => '');
  }
  const rows: (string | number)[][] = [
    [
      'Show',
      'Destination',
      'Layer selection',
      'Match',
      ...columns.map((c) => 'From ' + c),
      ...columns.map((c) => 'To ' + c),
    ],
  ];
  const base = [source.name, destination.name, selection];
  links.forEach(({ targets, reason }, i) => {
    const from = describe(source.fixtures[i], i);
    if (!targets.length) rows.push([...base, reasons[reason], ...from, ...describe()]);
    for (const id of targets) {
      const j = target.get(id)!;
      used.add(id);
      rows.push([...base, reasons[reason], ...from, ...describe(routed?.[j] ?? destination.fixtures[j], j)]);
    }
  });
  destination.fixtures.forEach((f, i) => {
    if (!used.has(f.id)) rows.push([...base, 'No source', ...describe(), ...describe(routed?.[i] ?? f, i)]);
  });
  return csv(rows);
}
export function freshTransfer(source: Show, destination: Show, notes: string[] = []): Transfer {
  validateShow(destination);
  if (!destination.fixtures.length) throw Error('Choose a destination with at least one fixture.');
  const hasLamps = (s: Show) => s.fixtures.some((f) => f.kind === 'moving_head' || f.kind === 'spot');
  const rules: TourRules = {
    mode: hasLamps(source) && hasLamps(destination) ? 'capability' : 'spread',
    roles: {},
    pins: {},
  };
  // A single run of pixels can drive several new units. Make this explicit in
  // both the fixture list and the review before committing a wide assignment.
  if (source.fixtures.length === 1 && destination.fixtures.length > 1) {
    rules.pins = Object.fromEntries([[source.fixtures[0].id, destination.fixtures.map((f) => f.id)]]);
    notes = [
      ...notes,
      'One source fixture is pinned to the entire new rig. Review the assignment before applying.',
    ];
  }
  return { destination, notes, rules, selection: 'fixtures', aim: 'same' };
}
function unpack(b: ProductionBundle) {
  if (!b || (b.kind !== 'rig' && b.kind !== 'show')) throw Error('Choose a rig or whole production package.');
  const fixtures = validateBundle(b).map((f) =>
    f.personality ? { ...f, personality: structuredClone(f.personality) } : f,
  );
  if (!fixtures.length) throw Error('Choose a destination with at least one fixture.');
  // Only the patch, venue and scenery are used. Destination cues are never installed.
  return validateShow({
    ...createShow('blank'),
    name: b.name,
    venue: b.venue,
    scenic: b.scenic,
    set: b.set,
    fixtures,
  });
}
function stamp(f: Fixture) {
  return [
    f.name,
    f.kind,
    f.group,
    f.x,
    f.y,
    f.depth,
    f.ledCount,
    f.profile,
    f.personality?.name ?? '',
    f.personality?.mode ?? '',
    f.personality?.manufacturer ?? '',
    ...(f.pixelFeed ? [f.pixelFeed] : []),
  ];
}
export function serializeTransfer(source: Show, t: Transfer) {
  const assignments = mapRig(source.fixtures, t.destination.fixtures, t.rules).map((x) => x.targets);
  checkFeeds(source,t.rules);
  const ids = new Map(source.fixtures.map((f, i) => [f.id, i]));
  const pins = Object.entries(t.rules.pins).map(([id, targets]) => [ids.get(id)!, targets]);
  // Do not remember opt-in transfer of stored angles across sessions.
  const data = JSON.stringify(
    {
      format: transferFormat,
      source: source.fixtures.map(stamp),
      assignments,
      destination: JSON.parse(exportBundle(t.destination, 'rig')),
      selection: t.selection,
      aim: t.aim === 'clear' ? 'clear' : 'same',
      mode: t.rules.mode,
      roles: t.rules.roles,
      feeds: t.rules.feeds,
      pins,
    },
    null,
    2,
  );
  if (new Blob([data]).size > maxJson)
    throw Error('Transfer file exceeds 32 MiB. Export the mapping CSV instead.');
  return data;
}
export function loadTransfer(source: Show, data: unknown): Transfer {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid rig transfer file.');
  const o = data as Record<string, unknown>;
  if (
    o.format !== transferFormat ||
    !['fixtures', 'roles'].includes(String(o.selection)) ||
    typeof o.selection !== 'string' ||
    (o.aim !== 'same' && o.aim !== 'clear') ||
    !Array.isArray(o.pins) ||
    o.pins.length > source.fixtures.length ||
    Object.keys(o).some(
      (k) =>
        ![
          'format',
          'source',
          'destination',
          'selection',
          'aim',
          'mode',
          'roles',
          'feeds',
          'pins',
          'assignments',
        ].includes(k),
    )
  )
    throw Error('Invalid rig transfer settings.');
  if (JSON.stringify(source.fixtures.map(stamp)) !== JSON.stringify(o.source))
    throw Error(
      'The source plot changed. Check names, order, placement and fixture modes before reusing this map.',
    );
  const destination = unpack(o.destination as ProductionBundle);
  const used = new Set<number>();
  const pins = Object.fromEntries(
    o.pins.map((p) => {
      if (
        !Array.isArray(p) ||
        p.length !== 2 ||
        !Number.isInteger(p[0]) ||
        !source.fixtures[p[0]] ||
        used.has(p[0]) ||
        !Array.isArray(p[1])
      )
        throw Error('Invalid or repeated source in transfer file.');
      used.add(p[0]);
      return [source.fixtures[p[0]].id, p[1]];
    }),
  );
  const rules = { mode: o.mode, roles: o.roles, pins, ...(Object.hasOwn(o,'feeds') ? {feeds:o.feeds} : {}) } as TourRules;
  const resolved = mapRig(source.fixtures, destination.fixtures, rules).map((x) => x.targets);
  checkFeeds(source,rules);
  if (JSON.stringify(resolved) !== JSON.stringify(o.assignments))
    throw Error(
      'Assignments changed since the map was saved. Check source fixture IDs and regenerate the map.',
    );
  return {
    rules,
    destination,
    saved: true,
    selection: o.selection as Transfer['selection'],
    aim: o.aim,
    notes: ['Saved map loaded. Check the destination patch and stored focus before applying.'],
  };
}
export async function readTourFile(source: Show, file: File, signal?: AbortSignal): Promise<Transfer> {
  if (file.size > 64 * 1024 * 1024) throw Error('Choose a file smaller than 64 MiB.');
  const ext = file.name.split('.').at(-1)?.toLowerCase();
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 256) || 'Visiting rig';
  if (ext === 'zip') return freshTransfer(source, unpack(await readBundle(file)));
  if (ext === 'mvr') {
    const study = await readMvrFile(file, source.venue, signal);
    if (!study.rig) throw new MvrImportError(study.fixtureErrors);
    const groups = new Set(sceneGroups(study).keys());
    const draft = mvrDraft(createShow('blank'), study, groups.size ? 'both' : 'rig', groups);
    return freshTransfer(source, { ...draft.next, name }, [
      `MVR · ${draft.added} scenic objects · ${draft.drawn} of ${draft.original} triangles. Verify modes and focus.`,
      ...(draft.links?.restored ? [draft.links.restored + ' fixture support links restored.'] : []),
      ...(draft.links?.missing ? [draft.links.missing + ' support links unresolved. Review the target set.'] : []),
      ...study.sceneryErrors.map(note => 'Scenery · ' + note),
      ...study.rig.warnings,
    ]);
  }
  if (file.size > maxJson) throw Error('Use a JSON or CSV file of up to 32 MiB.');
  const text = await file.text();
  if (ext === 'csv')
    return freshTransfer(
      source,
      { ...createShow('blank'), name, fixtures: importCsv(text), venue: source.venue },
      ['CSV keeps the current venue dimensions. Check fixture modes, positions and circuit assignments.'],
    );
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw Error('Choose a Studio show, transfer map, production package, MVR or fixture CSV.');
  }
  if (obj?.format === transferFormat) return loadTransfer(source, obj);
  if (obj?.format === 'open-ambilight/6') return freshTransfer(source, validateShow(obj));
  return freshTransfer(source, unpack(obj));
}
