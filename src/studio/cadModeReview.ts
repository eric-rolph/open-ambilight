import { reviewCadModes, modeAddress } from './cadModeFit';
import { isNative, nativeLabel } from './nativeFrame';
import type { Show } from './model';
import { esc } from './ui';
import './cadModeReview.css';

export { reviewCadModes };

type Report = NonNullable<ReturnType<typeof reviewCadModes>>;
type Row = Report['rows'][number];
const control = (key: string) =>
  isNative(key)
    ? nativeLabel(key)
    : key === 'nativeBlades'
      ? 'Blade motors'
      : key.replace(/([a-z])([A-Z\d])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
const controls = (keys: string[]) => keys.map(control).join(', ');

function collisions(report: Report, overlaps: Row['overlaps']) {
  return overlaps.map(
    (peer) =>
      `Overlap ${modeAddress(report.universe, peer.start, peer.end)} with #${peer.number} ${peer.name}${peer.muted ? ' (muted)' : ''}.`,
  );
}
function problems(row: Row, report: Report) {
  const issues = [];
  if (row.reason) issues.push(row.reason);
  if (row.overflow) issues.push('Exceeds channel 512 by ' + row.overflow + '.');
  return issues.concat(collisions(report, row.overlaps));
}

function caution(row: Row) {
  const warnings = [];
  if (row.diff.fineLost.length)
    warnings.push(
      'Lower precision on ' +
        row.diff.fineLost.length +
        (row.diff.fineLost.length === 1 ? ' control' : ' controls'),
    );
  if (row.travelLoss.length) warnings.push('Reduced ' + row.travelLoss.join(' and ') + ' travel');
  return warnings.join(' · ');
}

function changes(row: Row) {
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

function slotMap(r: Report, row?: Row) {
  const { intervals, start, end, capacity } = r.plot;
  const target = row ? Math.min(512, start + row.summary.channels - 1) : end;
  const rect = (from: number, to: number, fill: string) =>
    `<rect x="${from - 1}" width="${to - from + 1}" height="10" fill="${fill}"/>`;
  const drawing =
    intervals.map((s) => rect(s.start, s.end, '#677087')).join('') +
    rect(start, target, '#72f9ed') +
    intervals
      .filter((s) => s.start <= target && s.end >= start)
      .map((s) => rect(Math.max(start, s.start), Math.min(target, s.end), '#ffa76d'))
      .join('');
  return `<div class="mi-mode-map-key">
      <span>Universe ${r.universe} · ${capacity} contiguous slots from ${start}</span>
      <span><i></i>${row ? 'Proposed' : 'Current'}<i></i>Other fixtures<i></i>Overlap</span>
    </div>
    <svg viewBox="0 0 512 10" preserveAspectRatio="none" aria-hidden="true">${drawing}</svg>`;
}

export function mountModeReview(host: HTMLElement, select: (key: string) => void) {
  host.innerHTML = `
    <div id="mi-mode-status" role="status"></div>
    <details>
      <summary></summary>
      <div class="mi-mode-map"></div>
      <div class="mi-mode-tools">
        <input id="mi-mode-search" type="search" placeholder="Find a fixture mode" aria-label="Filter factory modes">
        <span id="mi-mode-count" role="status"></span>
      </div>
      <ul id="mi-mode-rows" tabindex="0" aria-label="Factory mode comparisons"></ul>
      <small>Prepare revision checks the full patch, cue programming and recipes. Check physical optics separately.</small>
    </details>`;
  const status = host.querySelector<HTMLElement>('#mi-mode-status')!;
  const details = host.querySelector('details')!;
  const heading = details.querySelector('summary')!;
  const map = details.querySelector<HTMLElement>('.mi-mode-map')!;
  const search = details.querySelector<HTMLInputElement>('input')!;
  const count = details.querySelector<HTMLElement>('#mi-mode-count')!;
  const list = details.querySelector('ul')!;
  let report: Report | undefined,
    selected = '',
    fixed = false,
    currentUnit = '';

  function render() {
    if (!report || !details.open) return;
    const draft = report;
    map.innerHTML = slotMap(
      draft,
      draft.rows.find((r) => r.key === selected),
    );
    const query = search.value.trim().toLowerCase();
    const rows = draft.rows.filter((r) => (r.key + ' ' + r.summary.label).toLowerCase().includes(query));
    count.textContent = rows.length + (rows.length === 1 ? ' mode' : ' modes');
    list.innerHTML =
      rows
        .map((r) => {
          const checking = r.key === selected;
          const staged = r.key === draft.staged;
          const state = !r.fit
            ? 'Blocked'
            : staged
              ? fixed
                ? 'Drawing'
                : 'Staged'
              : checking
                ? 'Selected'
                : 'Fits';
          const action =
            r.fit && !fixed && !checking && !staged
              ? `<button type="button" class="box" data-mode-choice="${esc(r.key)}"
                aria-label="Select ${esc(r.summary.label)}">Select</button>`
              : '';
          const issues = problems(r, draft);
          const body = [...issues.slice(1), ...changes(r)].map((s) => '<div>' + esc(s) + '</div>').join('');
          const extra = issues.length > 1 ? ' · ' + (issues.length - 1) + ' more issues' : '';
          return `<li data-mode-key="${esc(r.key)}" data-fit="${r.fit}"${checking ? ' aria-current="true"' : ''}>
            <div><b>${esc(r.summary.label)}</b>
              <div><strong>${state}</strong> · ${r.summary.channels} slots · ${r.address}${r.overflow ? ' + overflow' : ''}${r.same ? ' · Same model' : ''}</div>
              ${issues.length ? '<div class="mi-mode-alert">' + esc(issues[0]) + '</div>' : ''}
              ${body ? '<details><summary>' + esc(caution(r) || 'What changes') + extra + '</summary>' + body + '</details>' : ''}
            </div>${action}
          </li>`;
        })
        .join('') || '<li>No modes match this search.</li>';
  }
  list.onclick = (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-mode-choice]');
    const key = button?.dataset.modeChoice;
    if (key && !fixed && report?.rows.some((r) => r.key === key && r.fit)) select(key);
  };
  details.ontoggle = render;
  search.oninput = () => {
    render();
    list.scrollTop = 0;
  };
  return {
    update(show: Show, id: string, choices: ReadonlyMap<string, string>, preview: string, required: boolean) {
      if (id !== currentUnit) {
        currentUnit = id;
        search.value = '';
        list.scrollTop = 0;
      }
      report = reviewCadModes(show, id, choices);
      selected = preview || report?.staged || '';
      fixed = required;
      if (!report) {
        status.textContent = 'Select a fixture to compare modes.';
        status.dataset.state = 'blocked';
        details.hidden = true;
        return;
      }
      details.hidden = false;
      const row = report.rows.find((r) => r.key === selected);
      const fits = report.rows.filter((r) => r.fit);
      const source = report.source;
      const previewing = preview && preview !== report.staged;
      const name = required ? 'Drawing' : previewing ? 'Preview' : 'Staged';
      const text = ['Current ' + report.address + ' · ' + source.channels + ' slots'];
      if (row) text.push(name + ' ' + row.address + ' · ' + row.summary.channels + ' slots');
      const currentConflict = !row && !!report.overlaps.length;
      status.dataset.state =
        report.stale || currentConflict || (row && !row.fit)
          ? 'blocked'
          : row
            ? caution(row)
              ? 'caution'
              : 'fit'
            : 'current';
      if (report.stale) text.push('A staged replacement is missing. Reset options and review the drawing.');
      else if (currentConflict)
        text.push(collisions(report, report.overlaps)[0], 'Review staged replacements.');
      else if (row) {
        if (!row.fit) {
          text.push(problems(row, report)[0]);
          text.push(
            required
              ? 'Review the mode and address in the drawing.'
              : fits.length
                ? 'Try ' + fits[0].summary.label + '.'
                : 'Keep the current mode or review the patch.',
          );
        } else if (caution(row)) text.push(caution(row));
        if (report.accessory) text.push('Check accessory fit for ' + report.accessory + '.');
      }
      status.textContent = text.join('  ·  ');
      heading.textContent = `Compare modes · ${fits.length} fit${fits.length === 1 ? 's' : ''} here · ${report.rows.length - fits.length} blocked`;
      render();
    },
  };
}
