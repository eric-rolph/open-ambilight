import { accentLabels, isAccentRole } from './cadAccents';
import { reviewCadModes, modeAddress } from './cadModeFit';
import { isNative, nativeLabel } from './nativeFrame';
export type Report = NonNullable<ReturnType<typeof reviewCadModes>>;
export type Row = Report['rows'][number];
const control = (key: string) =>
  isAccentRole(key) ? accentLabels[key] :
  isNative(key)
    ? nativeLabel(key)
    : key === 'nativeBlades'
      ? 'Blade motors'
      : key.replace(/([a-z])([A-Z\d])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
const controls = (keys: string[]) => keys.map(control).join(', ');

export function collisions(report: Report, overlaps: Row['overlaps']) {
  return overlaps.map(
    (peer) =>
      `Overlap ${modeAddress(report.universe, peer.start, peer.end)} with #${peer.number} ${peer.name}${peer.muted ? ' (muted)' : ''}.`,
  );
}
export function problems(row: Row, report: Report) {
  const issues = [];
  if (row.reason) issues.push(row.reason);
  if (row.overflow) issues.push('Exceeds channel 512 by ' + row.overflow + '.');
  return issues.concat(collisions(report, row.overlaps));
}

export function caution(row: Row) {
  const warnings = [];
  const missing = row.diff.lost.filter(isAccentRole);
  if (missing.length) warnings.push('Loses ' + controls(missing));
  if (row.diff.fineLost.length)
    warnings.push(
      'Lower precision on ' +
        row.diff.fineLost.length +
        (row.diff.fineLost.length === 1 ? ' control' : ' controls'),
    );
  if (row.travelLoss.length) warnings.push('Reduced ' + row.travelLoss.join(' and ') + ' travel');
  return warnings.join(' · ');
}

export function changes(row: Row) {
  const { summary: next, diff: d } = row;
  const before = d.source;
  const changes: string[] = [];
  if (before.cells !== next.cells) changes.push('Cells ' + before.cells + ' → ' + next.cells);
  if (before.color !== next.color) changes.push(before.color + ' → ' + next.color);
  for (const axis of ['pan', 'tilt'] as const) {
    if (before[axis] !== null && next[axis] !== null && before[axis] !== next[axis])
      changes.push(control(axis) + ' ' + before[axis] + '° → ' + next[axis] + '°');
  }
  if (next.zoom && next.zoom.join() !== before.zoom?.join())
    changes.push('Zoom ' + (before.zoom ? before.zoom.join('–') + '° → ' : '') + next.zoom.join('–') + '°');
  if (d.lost.length) changes.push('Loses ' + controls(d.lost));
  if (d.detentsLost.length) changes.push('Lost wheel slots · ' + d.detentsLost.join(', '));
  if (d.gained.length) changes.push('Adds ' + controls(d.gained));
  if (d.detentsGained.length) changes.push('New wheel slots · ' + d.detentsGained.join(', '));
  if (d.fineLost.length) changes.push('Lower precision · ' + controls(d.fineLost));
  if (d.fineGained.length) changes.push('Higher precision · ' + controls(d.fineGained));
  return changes;
}
