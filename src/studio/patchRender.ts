import { esc, icon, kindIcons, type Icon } from './ui';
import { groups, kinds, roles, type Fixture } from './model';
import { genericHead } from './patchCommands';
import { address, bandColor, modeName, start, type makeSnapshot, type Change } from './patchDesk';
import { psButton as b, psCell } from './patchView';
import { sheetFields, type SheetKey, type SheetChange } from './patchSync';

type Snapshot = ReturnType<typeof makeSnapshot>;
export const dot = (f: Fixture) => `<i style="--band:${bandColor[f.group]}"></i>`;
export function categories(s: Snapshot) {
  const by: Record<string, number[]> = {
    all: [],
    error: [],
    generic: [],
    modified: [],
    muted: [],
    missing: [],
    ...Object.fromEntries(roles.map((r) => [r, []])),
  };
  s.fixtures.forEach((f, i) => {
    by.all.push(i);
    if (s.problems.has(i)) by.error.push(i);
    if (genericHead(f)) by.generic.push(i);
    if (s.modified.has(i)) by.modified.push(i);
    if (!f.enabled) by.muted.push(i);
    if (!f.watts || !f.circuit.trim()) by.missing.push(i);
    by[f.group].push(i);
    (by['k-' + f.kind] ??= []).push(i);
  });
  function facet(id: string, name: string, glyph?: Icon) {
    return `<button data-ps="filter:${id}" aria-pressed="false">${glyph ? icon(glyph, 15) : dot(s.fixtures[by[id][0]])}${esc(name)}<small>${by[id].length}</small></button>`;
  }
  const html =
    facet('all', 'All fixtures', 'Layers') +
    facet('error', 'Patch issues', 'Triangle') +
    facet('modified', 'Changed', 'History') +
    facet('generic', 'Generic heads', 'Spotlight') +
    facet('muted', 'Muted', 'EyeOff') +
    facet('missing', 'Missing power', 'Bolt') +
    `<div class="ps-eyebrow">Positions</div>` +
    roles.map((r) => (by[r].length ? facet(r, groups[r]) : '')).join('') +
    `<div class="ps-eyebrow">Fixture types</div>` +
    Object.keys(kinds)
      .map((k) =>
        by['k-' + k]
          ? facet('k-' + k, kinds[k as keyof typeof kinds], kindIcons[k as keyof typeof kinds])
          : '',
      )
      .join('');
  return { by, html };
}

export function grid(s: Snapshot, u: number, selected: Set<number>, bytes?: Uint8Array) {
  const slots = s.atlas.view(u);
  const titles: string[] = [];
  const html = slots
    .map(({ index: i, name, overlap, first, last }, j) => {
      const f = s.fixtures[i],
        bad = overlap || s.problems.has(i);
      const text =
        address(u, j + 1) +
        '  ·  ' +
        (f
          ? '#' +
            (i + 1) +
            ' ' +
            f.name +
            '  /  ' +
            name +
            (overlap ? ' · Overlap' : bad ? ' · Check address' : '')
          : 'Free · Click to set route start');
      const value = bytes?.[j];
      const info = value === undefined ? text : text + ' · DMX ' + value;
      titles.push(info);
      const state = !f ? 'free' : bad ? 'error' : selected.has(i) ? 'chosen' : !f.enabled ? 'muted' : 'used';
      const label = first;
      const style =
        value === undefined
          ? f
            ? '--band:' + bandColor[f.group]
            : ''
          : '--value:' + Math.round(value / 2.55) + '%';
      const content =
        value === undefined ? (label && f && !bad && i < 999 ? i + 1 : bad ? '!' : '') : f ? value : '';
      return (
        (j % 32 === 0 ? `<span>${String(j + 1).padStart(3, '0')}</span>` : '') +
        `<button type="button" data-ps="slot:${j}" aria-label="${esc(info)}" tabindex="${j === 0 ? '0' : '-1'}" class="${state}${first ? ' first' : ''}${last ? ' last' : ''}${i % 2 === 1 ? ' alt' : ''}${i >= 99 ? ' wide' : ''}${value !== undefined && value > 149 ? ' hot' : value === 0 ? ' zero' : ''}" style="${style}">${content}</button>`
      );
    })
    .join('');
  const totals = s.atlas.totals;
  const all = Array.from(new Set([...s.patch.universes, u])).sort((a, b) => a - b);
  const first = Math.max(0, Math.min(all.length - 24, all.indexOf(u) - 11));
  const strip = all
    .slice(first, first + 24)
    .map((n) => {
      const count = totals.get(n) ?? 0;
      return `<button type="button" data-ps="u:${n}" aria-pressed="${n === u}" title="Universe ${n} · ${count} channels in use"><i style="height:${Math.max(3, count / 5.12)}%"></i><span>${n}</span></button>`;
    })
    .join('');
  return { html, slots, titles, strip, used: totals.get(u) ?? 0 };
}

const header = (fields: string[]) => `<thead><tr>${fields.map((t) => `<th>${t}</th>`).join('')}</tr></thead>`;
const table = (titles: string[], rows: string[], cls = '') =>
  rows.length
    ? `<table class="${cls}">${header(titles)}<tbody>${rows.join('')}</tbody></table>`
    : '<div class="ps-empty">No matches in this view</div>';
export function patchTable(s: Snapshot, visible: number[], selected: Set<number>, sheet: boolean) {
  const editKeys: SheetKey[] = [
    'name',
    'group',
    'dmxUniverse',
    'dmxChannel',
    'circuit',
    'watts',
    'cable',
    'focus',
    'x',
    'y',
    'depth',
  ];
  return table(
    [
      '',
      'No.',
      ...(sheet ? editKeys.map((k) => sheetFields[k]) : ['Fixture', 'Start', 'End', 'Ch', 'Mode', 'State']),
    ],
    visible.map((i) => {
      const f = s.fixtures[i],
        row = s.patch.rows[i],
        error = row.errors[0];
      const cell = (value: string) => `<td title="${esc(value)}">${esc(value)}</td>`;
      const values = sheet
        ? editKeys.map((k) => `<td>${psCell(i, k, sheetFields[k], f[k])}</td>`).join('')
        : `<td title="${esc(f.name)}">${dot(f)}${esc(f.name)}</td><td>${start(f)}</td><td>${row.spans.length ? address(row.endUniverse, row.endChannel) : '—'}</td><td>${row.channels}</td>${cell(modeName(f))}<td title="${esc(error ?? '')}" class="${error ? 'ps-alert' : ''}">${error ? 'Check' : f.enabled ? 'On' : 'Muted'}</td>`;
      return `<tr data-fi="${i}" aria-selected="${selected.has(i)}"><td><input type="checkbox" data-ps="toggle:${i}" aria-label="Select fixture ${i + 1}" ${selected.has(i) ? 'checked' : ''}></td><td class="${s.modified.has(i) ? 'ps-edited' : ''}">${i + 1}</td>${values}</tr>`;
    }),
    sheet ? 'ps-sheet' : 'ps-list',
  );
}
export type Merge = { rows: SheetChange[]; accept: Set<number> };
export function compareTable(s: Snapshot, changes: Change[], from: number, merge?: Merge) {
  return table(
    [
      ...(merge ? ['Use'] : []),
      'No.',
      'Fixture',
      'Field',
      ...(merge ? ['Original'] : []),
      merge ? 'In Studio' : 'Before',
      merge ? 'Incoming' : 'After',
    ],
    changes.map(({ index: i, label, before, after }, j) => {
      const n = from + j,
        c = merge?.rows[n];
      const check = merge
        ? `<td><input type="checkbox" data-ps="accept:${n}" aria-label="Accept change ${n + 1}" ${merge.accept.has(n) ? 'checked' : ''}></td>`
        : '';
      return `<tr class="${c?.conflict ? 'ps-conflict' : ''}">${check}<td>${i + 1}</td><td>${dot(s.fixtures[i])}${esc(s.fixtures[i].name)}</td><td>${esc(label)}${c?.conflict ? ' · Check' : ''}</td>${merge ? '<td>' + esc(c?.base ?? '—') + '</td>' : ''}<td>${esc(before || '—')}</td><td>${esc(after || '—')}</td></tr>`;
    }),
    'ps-compare',
  );
}
export function reviewBar(s: Snapshot, songs?: number, merge?: Merge) {
  if (merge) {
    const flagged = merge.rows.filter((c) => c.conflict).length;
    return `<b>Worksheet · ${merge.accept.size} of ${merge.rows.length} selected</b><p>${flagged} to check. Unchecked fields keep their Studio values.</p><div>${b('safe', 'Clean only', undefined, 'ps-box') + b('all', 'Take all', undefined, 'ps-box') + b('none', 'None') + b('cancel', 'Cancel') + b('merge', 'Stage edits', 'Check', 'ps-main')}</div>`;
  }
  const count = s.modified.size;
  const issues = s.patch.valid
    ? ''
    : `<p class="ps-alert">${esc(s.patch.errors.slice(0, 2).join(' · '))}</p>`;
  return `<div><b>${count ? count + (count === 1 ? ' fixture' : ' fixtures') + ' · ' + s.changes.length + (s.changes.length === 1 ? ' change' : ' changes') : 'No staged changes'}</b><div class="ps-spacer"></div>${b('map', 'Back to map') + b('apply', songs ? 'Apply to ' + songs + (songs === 1 ? ' song' : ' songs') : 'Apply patch', 'Check', 'ps-main')}</div>${issues}${count ? '<p>Review the full draft below. ' + (songs ? 'Skipped songs stay unchanged. ' : '') + 'Verify mode settings and electrical details against your rig.</p>' : '<p>Use Route, Modes, Details or AI to stage edits.</p>'}`;
}
