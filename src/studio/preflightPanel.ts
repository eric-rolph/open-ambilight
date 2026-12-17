import { canLimitZoom, hasMotor } from './fixtureRates';
import { preflight, type PreflightItem } from './preflight';
import type { Show } from './model';
import type { Patch } from './patch';
import { btn, clock, dialog, download, esc, icon, open } from './ui';

const sections = [
  { severity: 'error', title: 'Blocking issues', color: 'var(--red)' },
  { severity: 'review', title: 'Needs review', color: '#f5c073' },
  { severity: 'info', title: 'Notes', color: 'var(--cyan)' },
] as const;

function line(item: PreflightItem, allowCueJump: boolean) {
  const { cueIndex, fixtureIndex } = item;
  const control =
    cueIndex !== undefined && allowCueJump
      ? btn(
          'editCue:' + cueIndex,
          'Clapperboard',
          'Cue ' + (cueIndex + 1),
          'Recall cue ' + (cueIndex + 1) + ' in Design',
          'box',
        )
      : fixtureIndex !== undefined && allowCueJump
        ? btn('patch', 'Table2', 'Patch', 'Open the fixture patch', 'box')
        : item.audience && allowCueJump
          ? btn('audience', 'Eye', 'Audience review', 'Inspect occupied areas and specialist evidence offline', 'box')
          : '';
  return `<div style="display:flex;align-items:center;gap:12px;padding:11px 0;border-top:1px solid var(--line)">
    <div style="flex:1;min-width:0;overflow-wrap:anywhere"><strong style="font-size:13px">${esc(item.title)}</strong>
    <p style="margin:4px 0 0;line-height:1.45;color:var(--muted)">${esc(item.detail)}</p></div>${control}</div>`;
}

export function openPreflight(s: Show, p: Patch, allowCueJump = true) {
  const issues = preflight(s, p);
  const count = (n: number, noun: string) => n.toLocaleString() + ' ' + noun + (n === 1 ? '' : 's');
  const summary = [
    count(s.fixtures.length, 'fixture'),
    count(p.pixels, 'pixel'),
    count(p.universes.length, 'universe'),
    count(s.cues.length, 'cue'),
    clock(s.duration),
  ].join(' · ');
  const blocks = sections.map((section) => ({
    ...section,
    items: issues.filter((i) => i.severity === section.severity),
  }));
  const counts = blocks
    .map(
      ({ title, items, color }) =>
        `<div style="padding:11px 13px;border:1px solid var(--line);border-radius:8px;background:var(--well)"><strong style="display:block;font-size:22px;color:${color}">${items.length}</strong><small>${title}</small></div>`,
    )
    .join('');
  const body = blocks
    .filter((b) => b.items.length)
    .map(
      ({ items, title, color }) => `<div>
    <h3 style="margin:0 0 8px;color:${color}">${title}</h3>${items
      .slice(0, 8)
      .map((i) => line(i, allowCueJump))
      .join('')}
    ${
      items.length > 8
        ? `<details><summary style="cursor:pointer;color:var(--violet)">Show ${items.length - 8} more</summary>${items
            .slice(8)
            .map((i) => line(i, allowCueJump))
            .join('')}</details>`
        : ''
    }</div>`,
    )
    .join('');
  open(
    'Show preflight',
    `<div class="row" style="justify-content:space-between;gap:10px">
    <div style="min-width:0;overflow-wrap:anywhere"><h3>${esc(s.name)}</h3><p>${esc(summary)}</p></div>
    <button type="button" class="box" id="preflightExport" title="Save full report as text">${icon('Download')} Export</button></div>
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">${counts}</div>
    ${allowCueJump && p.valid ? '<div class="row">' +
      btn('rigRehearsal', 'Monitor', 'Rehearse virtual rig', 'Test the timeline without lighting equipment', 'box') +
      '<small>Compare DMX, blackout and dropped frames offline.</small></div>' : ''}
    ${allowCueJump ? btn('rigLab','Gauge','Touring rig lab','Trace cues, inject faults and compare a capture offline','box') : ''}
    ${allowCueJump ? '' : '<small>Editing links are hidden during a set, active output or timecode chase.</small>'}
    ${
      allowCueJump && s.cues.length > 1 && s.fixtures.some((f) => f.enabled && (hasMotor(f) || canLimitZoom(f)))
        ? '<div class="row">' +
          btn(
            'motorAudit',
            'Gauge',
            'Rehearse motors',
            'Simulate movement across the whole cue list',
            'box',
          ) +
          '<small>Check pan, tilt, zoom and settling time across the show.</small></div>'
        : ''
    }
    ${body}`,
    true,
  );
  const file = [
    s.name + ' · Show preflight',
    summary,
    ...blocks.flatMap((b) => [
      '',
      b.title + ' (' + b.items.length + ')',
      ...b.items.map((i) => '- ' + i.title + ' — ' + i.detail),
    ]),
  ].join('\n');
  dialog.querySelector<HTMLButtonElement>('#preflightExport')!.onclick = () =>
    download(s.name.slice(0, 100) + '.preflight.txt', file, 'text/plain;charset=utf-8');
}
