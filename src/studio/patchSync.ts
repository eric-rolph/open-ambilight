import { importCsv, parseRows } from './exchange';
import { groups, roles, validateRig, validateShow, type Fixture, type Show } from './model';
import { buildPatch } from './patch';
import { compatibleRig, validateSet, type SetList } from './setlist';

export type SheetKey =
  | 'name'
  | 'group'
  | 'dmxUniverse'
  | 'dmxChannel'
  | 'circuit'
  | 'watts'
  | 'cable'
  | 'focus'
  | 'x'
  | 'y'
  | 'depth';
export const sheetFields: Record<SheetKey, string> = {
  name: 'Name',
  group: 'Group',
  dmxUniverse: 'Universe',
  dmxChannel: 'Channel',
  circuit: 'Circuit',
  watts: 'Watts',
  cable: 'Cable (m)',
  focus: 'Focus',
  x: 'X (0-1)',
  y: 'Y (0-1)',
  depth: 'Depth (0-1)',
};

type Cell = string | number;
export type SheetChange = {
  index: number;
  fixtureId?: string;
  key: SheetKey;
  before: Cell;
  after: Cell;
  base?: Cell;
  conflict: boolean;
};

const keys = Object.keys(sheetFields) as SheetKey[];
const baseline = 'Studio baseline';
const maxBytes = 16 * 1024 * 1024;
const encoder = new TextEncoder();
const guard = /^(?:'|\s*[=+\-@＝＋－＠]|\s*[\t\r\n])/u;
function cell(value: Cell) {
  if (typeof value === 'number') return String(value);
  return '"' + (guard.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
}
function literal(value: string) {
  return value.startsWith("'") && guard.test(value.slice(1)) ? value.slice(1) : value;
}
function checkSize(text: string) {
  if (typeof text !== 'string' || text.length > maxBytes || encoder.encode(text).length > maxBytes)
    throw Error('Use a worksheet up to 16 MiB. Export a smaller selection.');
}

/** The last cell travels with its fixture when sorted. Keeping the original data
 * in one text cell avoids spreadsheet number formatting in the baseline. */
export function worksheet(fixtures: readonly Fixture[], indices?: readonly number[]): string {
  validateRig([...fixtures]);
  const selected = indices ?? fixtures.map((_, i) => i);
  if (!Array.isArray(selected) || !selected.length || selected.length > fixtures.length)
    throw Error('Select one or more fixtures from the patch.');
  const used = new Set<number>();
  const rows = ['No.,' + Object.values(sheetFields).join(',') + ',ID,' + baseline];
  for (const index of selected) {
    if (!Number.isInteger(index) || !fixtures[index] || used.has(index))
      throw Error('Choose existing fixtures once each.');
    used.add(index);
    const f = fixtures[index];
    const original = Object.fromEntries(keys.map((key) => [key, f[key]]));
    const base = JSON.stringify({ version: 1, id: f.id, ...original });
    rows.push([index + 1, ...keys.map((key) => f[key]), f.id, base].map(cell).join(','));
  }
  const csv = '\uFEFF' + rows.join('\r\n') + '\r\n';
  checkSize(csv);
  return csv;
}

function original(value: string, fixture: Fixture, line: number): Pick<Fixture, SheetKey> {
  try {
    const record = JSON.parse(value);
    if (
      !record ||
      record.version !== 1 ||
      record.id !== fixture.id ||
      Object.keys(record).length !== keys.length + 2 ||
      !keys.every((key) => Object.hasOwn(record, key))
    )
      throw Error();
    const { version, id, ...fields } = record;
    validateRig([{ ...fixture, ...fields }]);
    return fields;
  } catch {
    throw Error('Invalid Studio baseline or changed ID in row ' + line + '. Keep the entire row together.');
  }
}

function parseValue(key: SheetKey, raw: string, line: number): Cell {
  if (key === 'name' || key === 'focus' || key === 'circuit') {
    const value = literal(raw);
    if (value.length <= 256 && !/[\x00-\x1f]/.test(value) && (key !== 'name' || value.trim())) return value;
  } else if (key === 'group') {
    const label = raw.trim().toLowerCase();
    const group = roles.find((r) => label === r || label === groups[r].toLowerCase());
    if (group) return group;
  } else {
    const text = raw.trim();
    const value = Number(text);
    if (/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) && Number.isFinite(value)) {
      if (key === 'dmxUniverse' || key === 'dmxChannel') {
        if (Number.isInteger(value) && value >= 1 && value <= (key === 'dmxUniverse' ? 32768 : 512))
          return value;
      } else if (value >= 0 && value <= (key === 'watts' || key === 'cable' ? 100000 : 1)) return value;
    }
  }
  throw Error('Check ' + sheetFields[key] + ' in worksheet row ' + line + '.');
}

/** Stage cell edits by stable fixture ID. Unchanged sheet values never undo a
 * newer local edit. An ordinary patch export has no baseline, so each differing
 * cell must be reviewed. Protected patch columns never enter the change list. */
export function readWorksheet(fixtures: readonly Fixture[], text: string): SheetChange[] {
  checkSize(text);
  validateRig([...fixtures]);
  const input = text.replace(/^\uFEFF/, '');
  const [header, ...rows] = parseRows(input);
  if (!header || !rows.length) throw Error('The worksheet has no fixture rows.');
  const names = header.map((s) => s.trim().toLowerCase());
  if (new Set(names).size !== names.length) throw Error('The worksheet has duplicate columns.');
  const idColumn = names.indexOf('id');
  const baseColumn = names.indexOf(baseline.toLowerCase());
  if (idColumn < 0) throw Error('Include the fixture ID column. Row numbers are for reference only.');
  const byId = new Map(fixtures.map((f, i) => [f.id, i]));
  const seen = new Set<string>();
  const changes: SheetChange[] = [];
  function locate(id: string, line: number) {
    const index = byId.get(id);
    if (index === undefined) throw Error('Unknown fixture ID in row ' + line + '. Export the current patch.');
    if (seen.has(id)) throw Error('Repeated fixture ID in row ' + line + '. Use one row per fixture.');
    seen.add(id);
    return index;
  }
  // Some spreadsheets save a numeric cell at 15 significant digits. Treat
  // that exact rendering as unchanged, keeping full-precision plot positions.
  function same(value: Cell | undefined, edited: Cell) {
    return value === edited || (typeof value === 'number' && Number(value.toPrecision(15)) === edited);
  }
  function compare(index: number, key: SheetKey, after: Cell, base?: Cell) {
    const f = fixtures[index],
      before = f[key];
    if (same(before, after) || same(base, after)) return;
    changes.push({
      index,
      fixtureId: f.id,
      key,
      before,
      after,
      ...(base === undefined ? {} : { base }),
      conflict: base === undefined || !same(base, before),
    });
  }

  if (baseColumn < 0 && names.includes('kind') && names.includes('profile')) {
    // Reuse the complete patch validator, including custom personality checks.
    for (const [i, row] of importCsv(input).entries()) {
      const index = locate(row.id, i + 2);
      for (const key of keys) compare(index, key, row[key]);
    }
    return changes;
  }
  const fields = new Map<string, SheetKey>(keys.map((key) => [sheetFields[key].toLowerCase(), key]));
  const columns = new Map<SheetKey, number>();
  for (const [i, label] of names.entries()) {
    if (i === idColumn || i === baseColumn || label === 'no.') continue;
    const key = fields.get(label);
    if (!key) throw Error('Unknown worksheet column “' + header[i].slice(0, 48) + '”.');
    columns.set(key, i);
  }
  if (!columns.size) throw Error('Include at least one editable worksheet column.');
  for (const [i, row] of rows.entries()) {
    const line = i + 2;
    if (row.length !== header.length)
      throw Error('Check the number of columns in worksheet row ' + line + '.');
    const index = locate(literal(row[idColumn]), line);
    const base = baseColumn < 0 ? undefined : original(row[baseColumn], fixtures[index], line);
    for (const [key, column] of columns) compare(index, key, parseValue(key, row[column], line), base?.[key]);
  }
  return changes;
}

/** Apply any reviewed subset. Address collisions remain visible in the patch
 * draft so the operator can fix them before sharing or committing the plot. */
export function applyWorksheet(fixtures: readonly Fixture[], changes: SheetChange[]): Fixture[] {
  if (!Array.isArray(changes) || changes.length > fixtures.length * keys.length)
    throw Error('Check the selected worksheet edits.');
  const next = fixtures.map((f) => ({ ...f }));
  const seen = new Set<string>();
  for (const change of changes) {
    if (
      !change ||
      !Number.isInteger(change.index) ||
      !fixtures[change.index] ||
      typeof change.key !== 'string' ||
      !Object.hasOwn(sheetFields, change.key)
    )
      throw Error('Select an existing fixture and an editable worksheet field.');
    const { index, key, fixtureId, before, after } = change;
    const token = index + '/' + key;
    if (seen.has(token)) throw Error('Only one change is allowed per worksheet cell.');
    seen.add(token);
    if ((fixtureId !== undefined && fixtureId !== fixtures[index].id) || fixtures[index][key] !== before)
      throw Error('Fixture ' + (index + 1) + ' changed. Review the worksheet again.');
    Object.assign(next[index], { [key]: after });
  }
  validateRig(next);
  return next;
}

/** Catch incompatible songs before opening the editor, then check again on save. */
export function checkPatchSource(list: SetList, source: Show): void {
  if (!list.items.some((item) => !item.skip)) throw Error('Enable a song before sharing a patch.');
  if (!source.fixtures.length) throw Error('Add fixtures before sharing a patch.');
  const positions = new Map(source.fixtures.map((f, i) => [f.id, i]));
  for (const [i, item] of list.items.entries()) {
    if (item.skip) continue;
    const label = 'Song ' + (i + 1) + ' · ' + item.name;
    if (!compatibleRig(source, item.show))
      throw Error(label + ' has a different patch, venue, master or group level.');
    for (const [j, f] of item.show.fixtures.entries()) {
      const index = positions.get(f.id);
      if (index !== undefined && index !== j)
        throw Error(label + ' reuses a fixture ID in a different position.');
      positions.set(f.id, j);
      const base = source.fixtures[j];
      if (f.id !== base.id && f.name !== base.name)
        throw Error(label + ' does not match the ID or name of fixture ' + (j + 1) + '.');
    }
  }
}

/** Apply a patch revision to compatible songs without ever adopting another
 * song's fixture IDs. Preserve local labels unless the patch explicitly renamed
 * that fixture. All other operational fields already match by compatibleRig. */
export function sharePatch(list: SetList, source: Show, next: Show): SetList {
  validateSet(list);
  validateShow(source);
  validateShow(next);
  checkPatchSource(list, source);
  if (
    source.fixtures.length !== next.fixtures.length ||
    source.fixtures.some((f, i) => f.id !== next.fixtures[i].id)
  )
    throw Error('Keep fixture IDs and order unchanged. Use Rig transfer for a different plot.');
  const patch = buildPatch(next.fixtures);
  if (!patch.valid) throw Error('Fix the updated patch first. ' + patch.errors[0]);
  const items = list.items.map((item) => {
    if (item.skip) return item;
    const fixtures = item.show.fixtures.map((f, j) => {
      const base = source.fixtures[j],
        edited = next.fixtures[j];
      return { ...edited, id: f.id, name: edited.name === base.name ? f.name : edited.name };
    });
    return { ...item, show: { ...item.show, fixtures } };
  });
  // Check the full portable size before copying large profiles into each song.
  const draft = validateSet({ ...list, items });
  return { ...draft, items: draft.items.map((item) => structuredClone(item)) };
}
