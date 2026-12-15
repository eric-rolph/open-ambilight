import { parseRows } from './exchange';
import type { Show } from './model';
import { buildPatch, type PatchRow } from './patch';
import { type RoutePlan, multicastAddress, syncBroadcast, validateRoutePlan } from './dmxRoutes';
import { isFrameRole } from './gdtfFrame';

const header = [
  'Project',
  'Fixture number',
  'Fixture ID',
  'Fixture',
  'Group',
  'Allocation',
  'Manufacturer',
  'Model',
  'Studio mode',
  'Catalog ID',
  'Assignment tag',
  'Cells',
  'Total slots',
  'Span',
  'Studio range',
  'Destinations',
  'Unmapped slots in mode',
  'Fixed slots in mode',
  'Serial or UID',
  'Observed firmware',
  'Observed mode',
  'Observed patch and route',
  'Level and blackout',
  'Color response',
  'Cell order',
  'Pan',
  'Tilt',
  'Zoom',
  'Focus',
  'Iris',
  'Frost',
  'Gobo selection',
  'Gobo rotation',
  'Second gobo selection and rotation',
  'Circular prism and rotation',
  'Linear prism and rotation',
  'Prism macros and blackout',
  'Framing',
  'Steady shutter',
  'Preset optics',
  'Fixed and unmapped slot review',
  'Signal loss and recovery',
  'Operator',
  'UTC date and time',
  'Evidence reference',
  'Disposition',
  'Notes',
];

function cell(value: string | number) {
  if (typeof value === 'number') return String(value);
  // Preserve one physical line per record, including names pasted from a spreadsheet.
  const clean = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
  if (clean.length > 32766) throw Error('A field exceeds the spreadsheet cell limit.');
  const prefix = /^\s*['=+\-@＝＋－＠]/u.test(clean) ? "'" : '';
  return '"' + prefix + clean.replaceAll('"', '""') + '"';
}

function destinations(reviewed?: RoutePlan) {
  const byUniverse = new Map<number, string[]>();
  if (!reviewed) return byUniverse;
  const settings = reviewed.transport;
  for (const route of reviewed.routes) {
    for (let u = route.first; u <= route.last; u++) {
      const wire = route.start + u - route.first;
      const receivers = byUniverse.get(u) ?? [];
      const target = route.ip === 'multicast' ? multicastAddress(wire) + ' multicast' : route.ip;
      const path = [route.protocol === 'artnet' ? 'Art-Net ' + wire : 'sACN ' + wire, target];
      if (settings) {
        path.push('from ' + settings.sourceIp);
        if (route.protocol === 'sacn') {
          path.push('priority ' + settings.sacnPriority);
          if (settings.sacnSync) path.push('sync ' + settings.sacnSync);
        } else if (settings.artSyncPrefix) path.push('ArtSync ' + syncBroadcast(settings));
      }
      receivers.push(path.join(' '));
      byUniverse.set(u, receivers);
    }
  }
  return byUniverse;
}

/** One-based fixture offsets, never absolute DMX addresses. */
function slotRanges(row: PatchRow, role: 'off' | 'fixed') {
  const channels = row.custom?.mode.channels ?? [];
  // Some reviewed cue selectors keep the legacy Off role in stored shows.
  const mapped = (i: number) => row.custom?.drives?.has(i) || row.custom?.wheels?.has(i);
  const ranges: string[] = [];
  for (let i = 0; i < channels.length; i++) {
    if (channels[i].role !== role || mapped(i)) continue;
    const first = i + 1;
    while (channels[i + 1]?.role === role && !mapped(i + 1)) i++;
    ranges.push(first === i + 1 ? String(first) : first + '–' + (i + 1));
  }
  return ranges.length ? 'Slots ' + ranges.join(' / ') : '';
}

/** FNV-1a change hint only. Keep the source show and route plan as the authoritative record. */
function assignmentTag(row: PatchRow, plan?: RoutePlan) {
  const f = row.fixture;
  const mode = row.custom?.mode;
  const input = JSON.stringify([
    f.id,
    f.enabled,
    f.profile,
    f.ledCount,
    f.dmxUniverse,
    f.dmxChannel,
    f.optic,
    f.rotation,
    mode?.manufacturer,
    mode?.name,
    mode?.mode,
    mode?.catalog,
    mode?.panRange,
    mode?.tiltRange,
    mode?.channels.map((ch) => [ch.name, ch.role, ch.cell, ch.value, ch.range]),
    plan,
  ]);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  return 'OA-' + (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function verification(row: PatchRow) {
  const { fixture, custom } = row;
  const roles = new Set(custom?.mode.channels.map((c) => c.role) ?? []);
  const applicable = (supported: boolean) => (supported ? '' : 'N/A');
  const wheels = [...(custom?.wheels?.values() ?? [])];
  const color = custom ? !custom.intensityOnly || roles.has('wheel') : fixture.profile !== 'dimmer';
  const genericHead = !custom && fixture.profile === 'head';
  const steady = custom?.mode.channels.some((ch) => ch.role === 'fixed' && ch.name === 'Steady open');
  return [
    '',
    '',
    '',
    '',
    '',
    applicable(color),
    applicable(fixture.ledCount > 1),
    applicable(genericHead || roles.has('pan')),
    applicable(genericHead || roles.has('tilt')),
    applicable(roles.has('zoom')),
    applicable(roles.has('focus')),
    applicable(!!custom?.optics.some((c) => c.key === 'iris')),
    applicable(!!custom?.optics.some((c) => c.key === 'frost')),
    applicable(roles.has('gobo')),
    applicable(custom?.rotatingSelector !== undefined),
    applicable(wheels.some((w) => w.key === 'secondGobo')),
    applicable(wheels.some((w) => w.key === 'prism1')),
    applicable(wheels.some((w) => w.key === 'prism2')),
    applicable(wheels.some((w) => w.macros)),
    applicable(roles.has('nativeMotor') || !!custom?.mode.channels.some((c) => isFrameRole(c.role))),
    applicable(roles.has('shutterOpen') || !!steady),
    applicable(roles.has('wheel') || roles.has('optic')),
    applicable(!!slotRanges(row, 'off') || roles.has('fixed')),
    '',
    '',
    '',
    '',
    '',
    '',
  ];
}

/** Blank operator record. No communication with the bridge, console or devices. */
export function qualificationSheet(show: Show, plan?: RoutePlan): string {
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error('Resolve the patch before qualification. ' + patch.errors[0]);
  const reviewed = plan ? validateRoutePlan(plan) : undefined;
  const routes = destinations(reviewed);
  const lines = ['\uFEFF' + header.map(cell).join(',')];
  const encoder = new TextEncoder();
  let bytes = encoder.encode(lines[0]).length + 2;
  for (const [index, row] of patch.rows.entries()) {
    const f = row.fixture;
    const mode = row.custom?.mode;
    const width = mode ? row.channels : row.channels / f.ledCount;
    const identity = [
      show.name,
      index + 1,
      f.id,
      f.name,
      f.group,
      f.enabled ? 'Enabled' : 'Disabled · reserved',
      mode?.manufacturer ?? 'Generic',
      mode?.name ?? f.kind,
      mode?.mode ?? f.profile + ' / ' + width + ' ch per cell',
      mode?.catalog ?? '',
      assignmentTag(row, reviewed),
      f.ledCount,
      row.channels,
    ];
    const tail = [slotRanges(row, 'off'), slotRanges(row, 'fixed'), ...verification(row)];
    for (const [part, span] of row.spans.entries()) {
      const end = span.channel + span.count * width - 1;
      const route = routes.get(span.universe)?.join(' | ') ?? (plan ? 'Unrouted' : 'No route plan');
      const line = [
        ...identity,
        part + 1 + ' of ' + row.spans.length,
        `U${span.universe}.${span.channel}–${end}`,
        route,
        ...tail,
      ]
        .map(cell)
        .join(',');
      bytes += encoder.encode(line).length + 2;
      if (bytes > 32 * 1024 * 1024) throw Error('The qualification sheet exceeds 32 MiB.');
      lines.push(line);
    }
  }
  return lines.join('\r\n') + '\r\n';
}

const column = (name: string) => header.indexOf(name);
const firstCheck = column('Serial or UID');
const required = header.slice(firstCheck, column('Notes'));
function sheetRows(text: string) {
  const [names, ...rows] = parseRows(text.replace(/^\uFEFF/, ''), 'qualification');
  if (!names || names.length !== header.length || names.some((n, i) => n !== header[i]))
    throw Error('Use the current Equipment check CSV with the original columns in order.');
  if (rows.some((row) => row.length !== header.length))
    throw Error('A qualification row has missing or extra columns.');
  return rows;
}
function utcStamp(value: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return false;
  const stamp = new Date(value);
  return Number.isFinite(stamp.getTime()) && stamp.toISOString().slice(0, 19) === value.slice(0, 19);
}

/** Compare records only. No fixture, output or permission state is modified.
 * Evidence contents stay with the original CSV and out of exported summaries. */
export function reviewQualification(show: Show, text: string, plan?: RoutePlan) {
  const rows = sheetRows(text);
  const expected = sheetRows(qualificationSheet(show, plan));
  const key = (row: string[]) => JSON.stringify([row[column('Fixture ID')], row[column('Span')]]);
  const incoming = new Map<string, string[]>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    const id = key(row);
    if (incoming.has(id)) duplicates.add(id);
    else incoming.set(id, row);
  }
  const lines: { label: string; detail: string; issue: boolean }[] = [];
  let recorded = 0;
  for (const base of expected) {
    const id = key(base),
      row = incoming.get(id);
    incoming.delete(id);
    const label = '#' + base[1] + ' · ' + base[3] + ' · ' + base[column('Studio range')];
    let detail = '';
    if (!row) detail = 'Missing span';
    else if (duplicates.has(id)) detail = 'Duplicate span';
    else {
      const changed = header.slice(0, firstCheck).filter((_, i) => row[i] !== base[i]);
      const missing = required.filter((_, j) => {
        const i = j + firstCheck;
        return base[i] !== 'N/A' && /^(?:n\/?a|pending|unknown|untested|not tested|-|)$/i.test(row[i].trim());
      });
      const mismatch = required.some(
        (_, j) => base[j + firstCheck] === 'N/A' && row[j + firstCheck] !== 'N/A',
      );
      const disposition = row[column('Disposition')].trim();
      const failed = required.some((_, j) =>
        /^(?:fail(?:ed|ure)?|hold|rejected|mismatch|fault|error)\b/i.test(row[j + firstCheck].trim()),
      );
      if (changed.length) detail = 'Assignment changed · ' + changed.join(', ');
      else if (mismatch) detail = 'Applicability changed · Keep original N/A fields';
      else if (failed) detail = 'Adverse observation or disposition';
      else if (missing.length) detail = 'Missing · ' + missing.join(', ');
      else if (!utcStamp(row[column('UTC date and time')].trim()))
        detail = 'Use UTC time such as 2026-12-15T20:30:00Z';
      else if (!/^pass$/i.test(disposition)) detail = 'Disposition needs review';
      else if (['Unrouted', 'No route plan'].includes(base[column('Destinations')]))
        detail = 'No reviewed output route for this span';
    }
    if (!detail) recorded++;
    lines.push({
      label,
      detail: detail || 'Record present · Verify evidence independently',
      issue: !!detail,
    });
  }
  for (const [id, row] of incoming)
    lines.push({
      label: 'Unmatched · ' + row[column('Fixture ID')].slice(0, 96),
      detail: duplicates.has(id) ? 'Duplicate unknown span' : 'Not in current patch',
      issue: true,
    });
  lines.sort((a, b) => Number(b.issue) - Number(a.issue));
  return {
    simulated: false,
    summary:
      recorded +
      ' of ' +
      expected.length +
      ' matching span records · Documentation only · No physical verification',
    lines,
  };
}
