import { augmentInventory } from './augmentExchange';
import { records, spreadsheet, scanDesk } from './deskExchange';
import { scanEosTargets } from './eosTargets';
import { scanEosLevels } from './eosLevels';
import { parseMaObjectXml } from './maObjects';
import { maProgramming } from './maProgramming';
import { resolumeInventory } from './resolumeReturn';
import { wireInventory } from './wireProject';
import { readPairZip } from './maPairReview';
import { scanMaPair } from './maPair';
import { compareReturnedMounts } from './mvrCompare';
import { reaperTimeline } from './reaperExchange';
import { returnTable } from './touchTable';
import { decodeTouchDat } from './touchDat';
import type { Show } from './model';

type Row = [string, unknown];
type Inventory = { scope: string; rows: Row[]; guards?: Row[]; notes?: string[] };
export const returnTypes = {
  xml: 'Sequence programming and part attributes, or supported timecode lanes',
  zip: 'Linked grandMA3 sequence programming, parts, Goto labels, track targets and event times',
  avc: 'Resolume decks, columns, clip cells, layers and composition settings',
  wire: 'Wire nodes, connections, layout and parameter data',
  csv: 'Eos CSV records, including unedited sections',
  esf3d: 'Augment3d root mounts, channel identity and embedded programming bytes',
  mvr: 'Mount UUIDs, transforms, focus, DMX breaks, profile links and modes',
  tsv: 'Table DAT rows and columns, including custom fields',
  table: 'Expanded Table DAT rows and columns, including custom fields',
  rpp: 'Project marker and region numbers, names, flags and times',
};
export type ReturnTypeKey = keyof typeof returnTypes;

function xml(bytes: Uint8Array): Inventory {
  const parsed = parseMaObjectXml(bytes);
  if (!parsed) throw Error('Choose a grandMA3 object export.');
  const notes = parsed.warnings.filter(
    (w) => w.startsWith('Preserved without matching') || w.startsWith('Tracks preserved'),
  );
  if (parsed.kind === 'sequence') return maProgramming(parsed.object, notes);
  return {
    scope: 'Supported timecode lanes, end times, event clocks and Goto labels',
    notes,
    rows: parsed.tracks
      .filter((t) => !t.origin)
      .flatMap((t) =>
        t.events.map((e, i): Row => [t.name + ' / ' + (i + 1), [e.at, e.destination, t.end, t.target]]),
      ),
  };
}

function paired(bytes: Uint8Array): Inventory {
  const { sequence, timecode } = readPairZip(bytes);
  scanMaPair(sequence, timecode);
  const rows: Row[] = [],
    guards: Row[] = [],
    notes: string[] = [];
  for (const part of [sequence, timecode]) {
    const section = xml(part);
    rows.push(...section.rows);
    guards.push(...(section.guards ?? []));
    notes.push(...(section.notes ?? []));
  }
  return { scope: returnTypes.zip, rows, guards, notes };
}

function eos(bytes: Uint8Array): Inventory {
  // Validate known domains before comparing all records. Preserve significant spaces,
  // accept changes to spreadsheet encoding, quoting and line endings.
  if (!scanEosTargets(bytes) && !scanEosLevels(bytes)?.looks.length && !scanDesk(bytes).rows)
    throw Error('Export Eos targets, levels or patch.');
  const text = spreadsheet(bytes).text;
  const rows: Row[] = [];
  for (const row of records(text)) {
    if (rows.length >= 100000) throw Error('Split the CSV into at most 100,000 records.');
    rows.push([
      'Record ' + (rows.length + 1),
      row.map((cell) =>
        cell.quoted
          ? text.slice(cell.fieldStart + 1, cell.fieldEnd - 1).replaceAll('""', '"')
          : text.slice(cell.fieldStart, cell.fieldEnd),
      ),
    ]);
  }
  return { scope: returnTypes.csv, rows };
}

function table(bytes: Uint8Array): Inventory {
  return { scope: returnTypes.tsv, rows: returnTable(bytes) };
}

function reaper(bytes: Uint8Array): Inventory {
  const edges = new Set<number>();
  const rows: Row[] = reaperTimeline(bytes).map(({ id, name, time, flags }) => {
    const kind = !(flags & 1) ? 'Marker' : edges.has(id) ? 'Region end' : 'Region start';
    if (flags & 1) edges.add(id);
    return [kind + ' ' + id, [name, Number(time.toFixed(9)), flags]];
  });
  return { scope: returnTypes.rpp, rows };
}

function changeText(before: string, after: string) {
  // Keep enough context to expose an edit near the end of a long cue/part.
  let i = 0;
  while (i < before.length && before[i] === after[i]) i++;
  const at = Math.max(0, i - 68);
  const excerpt = (v: string) => (at ? '…' : '') + v.slice(at, at + 160) + (v.length > at + 160 ? '…' : '');
  return excerpt(before) + ' → ' + excerpt(after);
}

// Count changed fields across the whole phaser, even when an earlier
// grid rewrite would hide a changed step beyond the first text excerpt.
function phaserChanges(a: unknown, b: unknown, totals: Map<string, number>) {
  type Values = { through: string; settings: Record<string, unknown>; values: unknown[] };
  const left = a as Values,
    right = b as Values;
  const details: string[] = [];
  const compare = (where: string, from: Record<string, unknown>, to: Record<string, unknown>) => {
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      const before = Object.hasOwn(from, key) ? JSON.stringify(from[key]) : 'absent';
      const after = Object.hasOwn(to, key) ? JSON.stringify(to[key]) : 'absent';
      if (before === after) continue;
      totals.set(key, (totals.get(key) ?? 0) + 1);
      if (details.length < 8) details.push(where + key + ' ' + changeText(before, after));
    }
  };
  if (!Array.isArray(left?.values) || !Array.isArray(right?.values) || !left.settings || !right.settings)
    return '';
  const steps = (record: Values) =>
    record.values.filter(
      (step): step is [string, Record<string, unknown>, unknown[]] =>
        Array.isArray(step) && step[0] === 'Step',
    );
  const first = steps(left),
    second = steps(right);
  if (first.length === second.length)
    first.forEach((step, i) => compare('Step ' + (i + 1) + ' · ', step[1], second[i][1]));
  compare('', left.settings, right.settings);
  if (
    !details.length ||
    first.length !== second.length ||
    left.through !== right.through ||
    first.length !== left.values.length ||
    second.length !== right.values.length ||
    first.some((step, i) => step[2].length || second[i][2].length)
  )
    return '';
  return (
    details.join(' · ') +
    (details.length === 8 ? ' · Compare full XML for additional fields.' : '') +
    ' · through ' +
    right.through
  );
}

function diff(a: Inventory, b: Inventory, redact = false) {
  if (!a.rows.length || a.scope !== b.scope) throw Error('Choose matching, non-empty export types.');
  const left = new Map([...a.rows, ...(a.guards ?? [])]),
    right = new Map([...b.rows, ...(b.guards ?? [])]);
  if (
    left.size !== a.rows.length + (a.guards?.length ?? 0) ||
    right.size !== b.rows.length + (b.guards?.length ?? 0)
  )
    throw Error('Ambiguous record identities.');
  const issues: string[] = [];
  const counts = new Map<string, number>();
  const sequence = a.scope === returnTypes.zip || a.scope.startsWith('Sequence cues,');
  for (const [id, value] of left) {
    if (!right.has(id)) issues.push(id + ' · missing');
    else {
      const before = JSON.stringify(value),
        after = JSON.stringify(right.get(id));
      if (before !== after) {
        const detail =
          sequence && /^Cue [\d.]+ \/ Part [^/]+ \/ Phaser \[/.test(id)
            ? phaserChanges(value, right.get(id), counts)
            : '';
        issues.push(
          id +
            ' · ' +
            (detail || (redact && id.startsWith('Settings / ') ? 'changed' : changeText(before, after))),
        );
      }
    }
  }
  for (const id of right.keys()) if (!left.has(id)) issues.push(id + ' · added');
  const notes = [
    ...(a.notes ?? []).map((n) => 'Sent · ' + n),
    ...(b.notes ?? []).map((n) => 'Returned · ' + n),
  ];
  if (counts.size)
    notes.unshift(
      'Changed phaser fields · ' +
        Array.from(counts, ([k, n]) => k + ' × ' + n)
          .slice(0, 24)
          .join(' · ') +
        '. Check the affected cues on the desk.',
    );
  return { scope: a.scope, expected: a.rows.length, returned: b.rows.length, issues, notes };
}

export function checkReturn(show: Show, kind: ReturnTypeKey, sent: Uint8Array, returned: Uint8Array) {
  if (kind === 'wire') {
    const source = wireInventory(sent);
    const target = sent === returned ? source : wireInventory(returned);
    const report = diff(source, target, true);
    if (source.pan !== target.pan)
      report.notes.push(
        'The Wire editor camera position changed. Graph layout and camera nodes are checked separately.',
      );
    return report;
  }
  if (kind === 'avc') {
    const source = resolumeInventory(sent),
      returnedData = sent === returned ? source : resolumeInventory(returned);
    const result = diff(source, returnedData, true);
    for (const [id, position] of source.playheads) {
      const next = returnedData.playheads.get(id);
      if (position !== next && next !== undefined)
        result.notes.push(
          id +
            ' · saved running position changed from ' +
            position +
            ' to ' +
            next +
            '. Check clip start behavior in Resolume.',
        );
    }
    return result;
  }
  if (kind === 'mvr') return { scope: returnTypes.mvr, ...compareReturnedMounts(sent, returned) };
  if (kind === 'esf3d') {
    const a = augmentInventory(sent),
      b = augmentInventory(returned);
    const mounts = (data: typeof a): Inventory => ({
      scope: returnTypes.esf3d,
      rows: data.units.map(({ id, channel, name, pos, local }) => [
        id,
        [channel, name, pos.x, pos.y, pos.z, local.x, local.y, local.z],
      ]),
    });
    const result = diff(mounts(a), mounts(b));
    if (a.programming.length !== b.programming.length || a.programming.some((v, i) => v !== b.programming[i]))
      result.issues.push('showdat.dat changed · review programming in Eos');
    return result;
  }
  if (kind === 'table') return diff(table(decodeTouchDat(sent)), table(decodeTouchDat(returned)));
  const read = { xml, zip: paired, csv: eos, tsv: table, rpp: reaper }[kind];
  return diff(read(sent), read(returned));
}
