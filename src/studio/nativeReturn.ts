import { abletonInventory, abletonScope } from './abletonReturn';
import { qlcInventory, qlcReturnScope } from './qlcReturn';
import { xlightsInventory, xlightsScope } from './xlightsExchange';
import { augmentChanges, augmentInventory } from './augmentExchange';
import { eosInventory } from './eosReturn';
import { maxInventory } from './maxProject';
import { parseMaObjectXml } from './maObjects';
import { maProgramming, maTimecodeGuards } from './maProgramming';
import { resolumeInventory } from './resolumeReturn';
import { wireInventory } from './wireProject';
import { readPairZip } from './maPairReview';
import { scanMaPair } from './maPair';
import { compareReturnedMounts } from './mvrCompare';
import { reaperGuards } from './reaperArrangement';
import { reaperTimeline } from './reaperExchange';
import { returnTable } from './touchTable';
import { decodeTouchDat } from './touchDat';
import type { Show } from './model';

type Row = [string, unknown];
export type Inventory = { scope: string; rows: Row[]; guards?: Row[]; notes?: string[] };
export const returnTypes = {
  als: abletonScope,
  qxw: qlcReturnScope,
  xsq: xlightsScope,
  xml: 'Sequence programming and part attributes, or supported timecode lanes',
  zip: 'Linked grandMA3 sequence programming, parts, Goto labels, track targets and event times',
  avc: 'Resolume decks, columns, clip cells, layers and composition settings',
  maxpat: 'Max patchers, boxes, connections, layout and saved settings',
  wire: 'Wire nodes, connections, layout and parameter data',
  csv: 'Eos CSV records, including unedited sections',
  esf3d: 'Augment3d root mounts, channel identity, scene assets and embedded programming bytes',
  mvr: 'Mount UUIDs, transforms, focus, DMX breaks, profile links, modes, scene geometry and symbol references',
  tsv: 'Table DAT rows and columns, including custom fields',
  table: 'Expanded Table DAT rows and columns, including custom fields',
  rpp: 'REAPER markers, regions, tempo points, track order, sends, timing and direct WAVE links',
};
export type ReturnTypeKey = keyof typeof returnTypes;

function xml(bytes: Uint8Array): Inventory {
  const parsed = parseMaObjectXml(bytes);
  if (!parsed) throw Error('Choose a grandMA3 object export.');
  const notes = parsed.warnings.filter(
    (w) => w.startsWith('Preserved without matching') || w.startsWith('Tracks preserved'),
  );
  const version: Row = [
    'grandMA3 ' + parsed.kind + ' export version',
    parsed.object.ownerDocument!.documentElement!.getAttribute('DataVersion'),
  ];
  if (parsed.kind === 'sequence') {
    const result = maProgramming(parsed.object, notes);
    result.guards.push(version);
    return result;
  }
  return {
    scope: 'Supported timecode lanes, end times, event clocks and Goto labels',
    notes,
    guards: [version, ...maTimecodeGuards(parsed.object, parsed.tracks)],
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
  return { scope: returnTypes.csv, ...eosInventory(bytes) };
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
  return { scope: returnTypes.rpp, rows, guards: reaperGuards(bytes) };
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

// Keep the file report and its JSON schema unchanged. The live panel can show
// named fields directly from the records, before the text excerpts are clipped.
export const previewFields = Symbol('native review fields');
type Field = { label: string; before: string; after: string };
function changedFields(scope: string, sequence: boolean, id: string, a: unknown, b: unknown) {
  if (!Array.isArray(a) || !Array.isArray(b)) return;
  const fields: Field[] = [];
  const add = (key: string, from: string, to: string) => {
    if (from !== to) fields.push({ label: id + ' · ' + key, before: from, after: to });
  };
  if (scope === returnTypes.rpp) {
    add('Name', a[0], b[0]);
    add('Time', a[1] + ' s', b[1] + ' s');
    add('Flags', String(a[2]), String(b[2]));
  } else if (scope === returnTypes.qxw && id.endsWith(' patch')) {
    add('Address', a[0] + '/' + a[1], b[0] + '/' + b[1]);
    add('Channels', String(a[2]), String(b[2]));
  } else if (scope === returnTypes.als && id.startsWith('Locator ')) {
    add('Beat', String(a[0]), String(b[0]));
    add('Time', a[1] + ' s', b[1] + ' s');
  } else if (scope === returnTypes.xsq && id.startsWith('Track ')) {
    add('Start', a[0] + ' ms', b[0] + ' ms');
    add('End', a[1] + ' ms', b[1] + ' ms');
  } else if (sequence && /^Cue \d+(\.\d+)?$/.test(id)) {
    const left = a[1], right = b[1];
    // Reordered or differently numbered parts need the original structural diff.
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return;
    add('Name', a[0], b[0]);
    for (let i = 0; i < left.length; i++) {
      if (left[i][0] !== right[i][0]) return;
      add('Part ' + (left[i][0] ?? '#' + (i + 1)), left[i][1], right[i][1]);
      if (fields.length > 8) return;
    }
  }
  if (fields.length && fields.every(f => f.before.length <= 256 && f.after.length <= 256)) return fields;
}

function diff(a: Inventory, b: Inventory, redact = false) {
  if ((!a.rows.length && a.scope !== returnTypes.rpp) || a.scope !== b.scope) throw Error('Choose matching, non-empty export types.');
  const left = new Map([...a.rows, ...(a.guards ?? [])]),
    right = new Map([...b.rows, ...(b.guards ?? [])]);
  if (
    left.size !== a.rows.length + (a.guards?.length ?? 0) ||
    right.size !== b.rows.length + (b.guards?.length ?? 0)
  )
    throw Error('Ambiguous record identities.');
  const issues: string[] = [];
  const fields = new Map<number, Field[]>();
  const counts = new Map<string, number>();
  const sequence = a.scope === returnTypes.zip || a.scope.startsWith('Sequence cues,');
  for (const [id, value] of left) {
    if (!right.has(id)) issues.push(id + ' · missing');
    else {
      const before = JSON.stringify(value),
        after = JSON.stringify(right.get(id));
      if (before !== after) {
        if (issues.length < 100) {
          const preview = changedFields(a.scope, sequence, id, value, right.get(id));
          if (preview) fields.set(issues.length, preview);
        }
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
  return {
    scope: a.scope, expected: a.rows.length, returned: b.rows.length, issues, notes,
    ...(fields.size ? { [previewFields]: fields } : {}),
  };
}

export function nativeInventory(kind: Exclude<ReturnTypeKey, 'mvr'>, bytes: Uint8Array): Inventory {
  if (kind === 'esf3d') return mounts(augmentInventory(bytes));
  if (kind === 'table') return table(decodeTouchDat(bytes));
  const read = { xml, zip: paired, csv: eos, tsv: table, rpp: reaper, als: abletonInventory,
    qxw: qlcInventory, xsq: xlightsInventory, maxpat: maxInventory, wire: wireInventory, avc: resolumeInventory }[kind];
  return read(bytes);
}

function mounts(data: ReturnType<typeof augmentInventory>): Inventory {
  return {
    scope: returnTypes.esf3d,
    rows: data.units.map(({ id, channel, name, pos, local }) => [
      id, [channel, name, pos.x, pos.y, pos.z, local.x, local.y, local.z],
    ]),
  };
}

export function checkReturn(
  show: Show,
  kind: ReturnTypeKey,
  sent: Uint8Array,
  returned: Uint8Array,
): ReturnType<typeof diff> & { scene?: ReturnType<typeof compareReturnedMounts>['scene'] } {
  if (kind === 'maxpat') {
    const source = maxInventory(sent);
    return diff(source, sent === returned ? source : maxInventory(returned), true);
  }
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
      b = sent === returned ? a : augmentInventory(returned);
    const result = diff(mounts(a), mounts(b));
    const changes = augmentChanges(a, b);
    result.issues.push(...changes.issues);
    result.notes.push(...changes.notes);
    return result;
  }
  const source = nativeInventory(kind, sent);
  return diff(source, sent === returned ? source : nativeInventory(kind, returned), true);
}
