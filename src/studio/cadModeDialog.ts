import { isAccentRole } from './cadAccents';
import { adaptationCandidate } from './cadReplacements';
import type { Show } from './model';
import { changes, problems, type Report, type Row } from './cadModeDescription';
import { cadModeImpact, type CadModeTrace } from './cadModeImpact';
import { download, esc } from './ui';
import './cadModeDialog.css';

type Actions = {
  adapt?: (key: string, close: () => void) => void;
  select?: (key: string, stage?: boolean) => void;
  incoming?: { uuid: string; mode: string; universe: number; channel: number };
};
const names = { blocked: 'Blocked', precision: 'Lower precision', review: 'Review', preserved: 'Preserved' };
const size = 32;

function matchesTransfer(row: CadModeTrace, query: string) {
  return !!query && row.transfers?.some(step => [step.route, step.detail].join(' ').toLowerCase().includes(query));
}

function trace(row: CadModeTrace, show: Show, query: string) {
  const total =
    row.playback === undefined
      ? show.cues.length
      : show.executors?.find((x) => x.slot === row.playback)?.steps.length;
  const start = row.first,
    end = row.last ?? start;
  const history = row.transfers?.length
    ? `<details${matchesTransfer(row, query) ? ' open' : ''}>
        <summary>Transfer history (${row.transfers.length})</summary>
        ${row.transfers.map(step => `<div>${esc(step.route)}<small>${esc(step.detail)}</small></div>`).join('')}
      </details>`
    : '';
  const span =
    start && end && total
      ? `<div class="mi-span" aria-hidden="true"><i style="margin-left:${(100 * (start - 1)) / total}%;width:${(100 * (end - start + 1)) / total}%"></i></div>
       <small>${row.playback === undefined ? 'Cue order' : 'Step order'} ${start}${end === start ? '' : '–' + end} of ${total}</small>`
      : '';
  return `<li data-impact-status="${row.status}" data-protected="${row.protected}">
    <div><strong>${names[row.status]}</strong><small>${esc(row.kind)}</small></div>
    <div><b>${esc(row.label)}</b>${span}</div>
    <div>${esc(row.detail)}<small>${row.protected ? '<em>Protected</em>' + (row.owner ? ' · ' : '') : ''}${esc(row.owner || '')}</small>${history}</div>
  </li>`;
}

/** A comparison is read only until the operator explicitly stages a proposal.
 * Matching a returned profile does not confer permission to pair or install it. */
export function inspectCadMode(
  parent: HTMLElement,
  show: Show,
  id: string,
  key: string,
  choices: ReadonlyMap<string, string>,
  report: Report,
  { select, incoming, adapt }: Actions,
) {
  const fixture = show.fixtures.find((f) => f.id === id);
  if (!fixture) return;
  const modal = document.createElement('dialog');
  modal.id = 'mi-mode-impact';
  modal.setAttribute('aria-labelledby', 'mi-impact-title');
  modal.onkeydown = (e) => e.stopPropagation();
  const owner = parent.closest('dialog');
  const close = () => modal.close();
  owner?.addEventListener('close', close);
  modal.onclose = () => {
    owner?.removeEventListener('close', close);
    modal.remove();
  };
  const control = <T extends HTMLElement = HTMLButtonElement>(id: string) =>
    modal.querySelector<T>('#mi-' + id)!;
  const comparison = (row: Row) => {
    const impact = cadModeImpact(show, id, row.key, choices);
    if (!impact) return;
    const fit = row.fit && impact.blockers === 0;
    let canAdapt = false;
    const accentBlocked = impact.rows.some((r) => r.status === 'blocked' && isAccentRole(r.attribute));
    if (adapt && !fit && !accentBlocked && !row.overflow && !row.overlaps.length && !report.stale)
      try {
        adaptationCandidate(fixture, row.key);
        canAdapt = true;
      } catch { /* Structural changes must go through Patch. */ }
    const alternative = !fit && select && report.rows.find((r) => r.fit && r.key !== row.key);
    const issues = problems(row, report);
    if (report.stale)
      issues.push('A staged replacement is missing. Reset the options and review the drawing.');
    if (report.accessory) issues.push('Check the fit of ' + report.accessory + '.');
    const instructions = incoming
      ? 'Preview at the Studio address. ' +
        (fit
          ? 'Review the address and confirm the match separately.'
          : 'Skip this unit or correct the drawing before pairing.')
      : !select
        ? 'The drawing specifies the mode. Review the assignment and address in the drawing.'
        : !fit
          ? canAdapt ? 'Reassign affected cues or inspect a different mode.' : 'Keep the current profile or review a different mode.'
          : 'Replacements start muted. Prepare the revision to check the entire patch.';
    const context =
      fit && !incoming && (impact.precision || impact.review)
        ? [
            impact.precision && impact.precision + ' at lower precision',
            impact.review && impact.review + ' to check in rehearsal',
          ]
            .filter(Boolean)
            .join(' · ') + '. Replacements start muted.'
        : instructions;
    const issuesText = [...issues, ...changes(row), ...impact.notes];
    const count = impact.blockers;
    const verdict = count
      ? count + ' blocked instruction' + (count === 1 ? '' : 's')
      : !fit
        ? 'Replacement blocked'
        : impact.precision + impact.review
          ? 'Review changes'
          : 'Fits this patch';
    const source = report.source,
      candidate = row.summary;
    modal.dataset.mode = row.key;
    modal.innerHTML = `<header>
      <h2 id="mi-impact-title">Programming impact <span>· ${esc(fixture.name)}</span></h2>
      <button type="button" id="mi-impact-close" class="box" autofocus>Close</button>
    </header>
    <section class="mi-compare">
      <div><small>Studio · ${source.channels} slots${impact.muted ? ' · Muted' : ''}</small><b>${esc(source.label)}</b>${report.address}</div>
      <span aria-hidden="true">→</span>
      <div><small>${incoming ? 'Drawing' : 'Proposed'} · ${candidate.channels} slots</small><b>${esc(candidate.label)}</b>${row.address}${row.overflow ? ' + overflow' : ''}${incoming ? ' · Drawing address ' + incoming.universe + '.' + incoming.channel + ' (preview uses Studio start)' : ''}</div>
    </section>
    <div class="mi-outcome">
      <strong class="${fit && !impact.review && !impact.precision ? 'ok' : ''}">${verdict}</strong>
      ${esc(!fit && issues.length ? issues[0] : context)}
      <details><summary>Equipment changes and limits</summary>
        ${!fit && issues.length ? '<p>' + esc(instructions) + '</p>' : ''}
        ${issuesText.map((t) => '<p>' + esc(t) + '</p>').join('')}
      </details>
    </div>
    <div class="mi-tools">
      <select id="mi-impact-filter" aria-label="Filter by programming impact">
        <option value="all">All instructions (${impact.rows.length})</option>
        <option value="protected">Protected (${impact.protected})</option>
        ${(Object.keys(names) as Array<keyof typeof names>)
          .map(
            (s) =>
              '<option value="' +
              s +
              '">' +
              names[s] +
              ' (' +
              impact[s === 'blocked' ? 'blockers' : s] +
              ')</option>',
          )
          .join('')}
      </select>
      <input type="search" id="mi-impact-search" aria-label="Search instructions" placeholder="Cue, control, owner or address">
      <span role="status" id="mi-impact-count"></span>
    </div>
    <ol tabindex="0" aria-label="Stored instructions"></ol>
    <footer>
      <button class="box" id="mi-mode-report" type="button">Save report</button>
      <button class="box" id="mi-impact-back" type="button">Previous</button>
      <button class="box" id="mi-impact-next" type="button">Next</button>
      ${canAdapt ? '<button type="button" class="box" id="mi-adapt">Adapt programming…</button>' : ''}
      ${alternative ? '<button class="primary" type="button" id="mi-mode-alternative">Inspect ' + esc(alternative.summary.label) + '</button>' : ''}
      ${fit && select && row.key !== report.staged ? '<button type="button" class="primary" id="mi-impact-stage">' + (report.staged ? 'Change replacement' : 'Add replacement') + '</button>' : ''}
    </footer>`;
    const list = modal.querySelector('ol')!;
    const filter = control<HTMLSelectElement>('impact-filter'),
      search = control<HTMLInputElement>('impact-search');
    const previous = control('impact-back'),
      next = control('impact-next');
    let page = 0;
    function render(rows: CadModeTrace[]) {
      const q = search.value.trim().toLowerCase();
      const matched = rows.filter(
        (r) =>
          (filter.value === 'all' ||
            (filter.value === 'protected' ? r.protected : filter.value === r.status)) &&
          (!q || [r.label, r.kind, r.attribute, r.detail, r.owner].join(' ').toLowerCase().includes(q) ||
            matchesTransfer(r, q)),
      );
      const start = page * size,
        end = Math.min(start + size, matched.length);
      control('impact-count').textContent = (end ? start + 1 + '–' + end : 0) + ' of ' + matched.length;
      previous.hidden = next.hidden = matched.length <= size;
      previous.disabled = !page;
      next.disabled = end >= matched.length;
      list.innerHTML =
        matched
          .slice(start, end)
          .map((r) => trace(r, show, q))
          .join('') ||
        '<li>' +
          (rows.length ? 'No matching instructions.' : 'No stored instructions for this fixture.') +
          '</li>';
      list.scrollTop = 0;
    }
    const update = (n = 0) => {
      page = n;
      render(impact.rows);
    };
    filter.onchange = search.oninput = () => update();
    previous.onclick = () => update(page - 1);
    next.onclick = () => update(page + 1);
    control('impact-close').onclick = close;
    control('mode-report').onclick = () =>
      download(
        'Programming impact - ' + row.key + '.json',
        JSON.stringify(
          {
            format: 'open-ambilight/mode-impact-1',
            scope: 'Stored programming at the Studio patch address. No hardware or output approval.',
            fixture: { id, name: fixture.name },
            incoming,
            source,
            candidate,
            fit,
            issues,
            before: report.address,
            after: row.address,
            overflow: row.overflow,
            overlaps: row.overlaps,
            changes: changes(row),
            impact,
          },
          null,
          2,
        ),
      );
    if (canAdapt && adapt) control('adapt').onclick = () => adapt(row.key, close);
    if (alternative && select)
      control('mode-alternative').onclick = () => {
        select(alternative.key);
        comparison(alternative);
        control('impact-filter').focus();
      };
    if (fit && select && row.key !== report.staged)
      control('impact-stage').onclick = () => {
        close();
        select(row.key, true);
      };
    update();
  };
  const row = report.rows.find((r) => r.key === key);
  if (row) comparison(row);
  if (!modal.dataset.mode) {
    owner?.removeEventListener('close', close);
    return;
  }
  document.body.append(modal);
  modal.showModal();
}
