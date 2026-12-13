import { groups, kinds, profiles, type Fixture, type Show } from './model';
import { buildPatch, type Patch, type PatchRow } from './patch';
import { defaultPlacement, placeFixtures } from './patchPlan';
import { forPackage, swapModes } from './patchCommands';
import { sheetFields, type SheetKey } from './patchSync';

export const address = (u: number, c: number) => u + '.' + String(c).padStart(3, '0');
export const start = (f: Fixture) => address(f.dmxUniverse, f.dmxChannel);
export const modeName = (f: Fixture) =>
  f.personality
    ? [f.personality.manufacturer, f.personality.name, f.personality.mode].join(' ')
    : kinds[f.kind] + ' · ' + profiles[f.profile];
export const bandColor = {
  truss: '#a492fe',
  wings: '#f399bd',
  floor: '#f5bc70',
  center: '#62cfde',
  rim: '#8cadfa',
  ambient: '#a6db7c',
};
export const slotNames = {
  head: ['Pan', 'Pan fine', 'Tilt', 'Tilt fine', 'Dimmer', 'Red', 'Green', 'Blue'],
  rgb: ['Red', 'Green', 'Blue'],
  rgbw: ['Red', 'Green', 'Blue', 'White'],
  dimmer: ['Dimmer'],
};
const width = (row: PatchRow) =>
  row.fixture.personality?.channels.length ?? slotNames[row.fixture.profile].length;

export type Change = { index: number; label: string; before: string; after: string };
export function patchChanges(source: Fixture[], next: Fixture[]) {
  const changes: Change[] = [];
  const modified = new Set<number>();
  next.forEach((f, index) => {
    const was = source[index];
    if (f === was) return;
    function add(label: string, before: unknown, after: unknown, force = false) {
      if (before === after && !force) return;
      modified.add(index);
      changes.push({ index, label, before: String(before), after: String(after) });
    }
    add('Address', start(was), start(f));
    if (
      was.personality !== f.personality &&
      JSON.stringify(was.personality) !== JSON.stringify(f.personality)
    ) {
      add(
        'Mode',
        modeName(was),
        modeName(f) + (modeName(was) === modeName(f) ? ' · mapping changed' : ''),
        true,
      );
    }
    if (was.ledCount !== f.ledCount) add('Pixels', was.ledCount, f.ledCount);
    add('State', was.enabled ? 'Enabled' : 'Muted', f.enabled ? 'Enabled' : 'Muted');
    for (const k of Object.keys(sheetFields) as SheetKey[]) {
      if (k === 'dmxChannel' || k === 'dmxUniverse') continue;
      if (k === 'group') add(sheetFields[k], groups[was.group], groups[f.group]);
      else add(sheetFields[k], was[k], f[k]);
    }
  });
  return { changes, modified };
}

/** Keep intervals compact. Expand just the 512 slots visible to the operator. */
export function universeAtlas(patch: Patch) {
  const spans = new Map<number, { start: number; length: number; index: number; pixel: number }[]>();
  patch.rows.forEach((row, index) => {
    let pixel = 0;
    for (const span of row.spans) {
      if (!spans.has(span.universe)) spans.set(span.universe, []);
      spans
        .get(span.universe)!
        .push({ start: span.channel - 1, length: width(row) * span.count, index, pixel });
      pixel += span.count;
    }
  });
  const totals = new Map<number, number>();
  for (const [u, list] of spans) {
    let tail = 0,
      used = 0;
    for (const { start, length } of list.sort((a, b) => a.start - b.start)) {
      used += Math.max(0, start + length - Math.max(tail, start));
      tail = Math.max(tail, start + length);
    }
    totals.set(u, used);
  }
  return {
    totals,
    view(u: number) {
      const slots = Array.from({ length: 512 }, () => ({
        index: -1,
        name: 'Free',
        overlap: false,
        first: false,
        last: false,
      }));
      for (const { index, start, length, pixel } of spans.get(u) ?? []) {
        const row = patch.rows[index],
          f = row.fixture;
        const w = width(row);
        for (let j = 0; j < length; j++) {
          const slot = slots[start + j];
          if (slot.index !== -1) {
            slot.overlap = true;
            continue;
          }
          slot.index = index;
          slot.name =
            f.personality?.channels[j]?.name ??
            (f.ledCount > 1 ? 'Pixel ' + (pixel + Math.floor(j / w) + 1) + ' · ' : '') +
              slotNames[f.profile][j % w];
          slot.first = j === 0;
          slot.last = j === length - 1;
        }
      }
      return slots;
    },
  };
}

export function packageDemo(base: Show): Show {
  const rows = base.fixtures.flatMap((f, i) => (forPackage(f) ? [i] : []));
  if (!rows.length) return base;
  const fixtures = placeFixtures(swapModes(base.fixtures, rows, 'package', true), rows, {
    ...defaultPlacement,
    order: 'snake',
    separate: true,
  });
  return { ...base, name: 'Nightfall · Touring rig', fixtures };
}

export function makeSnapshot(source: Fixture[], fixtures: Fixture[]) {
  const patch = buildPatch(fixtures);
  const atlas = universeAtlas(patch);
  const problems = new Set<number>();
  const search = fixtures.map((f, i) => {
    if (patch.rows[i].errors.length) problems.add(i);
    return [i + 1, f.name, f.circuit, f.focus, modeName(f), start(f), groups[f.group]]
      .join(' ')
      .toLowerCase();
  });
  return { fixtures, patch, atlas, search, problems, ...patchChanges(source, fixtures) };
}
