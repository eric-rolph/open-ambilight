import type { Show } from './model';
import type { MvrStudy } from './mvrScene';
import { stableUuid } from './mvr';
import { cadAlternatives } from './cadReplacements';
import { reviewPairs, type PairingDecisions, type PairReview } from './cadPairing';
import { esc, download } from './ui';
import './cadPairing.css';

const numbered = (n: number, singular: string, plural = singular + 's') =>
  n + ' ' + (n === 1 ? singular : plural);

export function pairingPanel(
  root: HTMLElement,
  show: Show,
  study: MvrStudy,
  decisions: PairingDecisions,
  source: string,
  excluded: ReadonlySet<number>,
  changed: () => void,
) {
  const rig = study.rig!;
  const links = rig.cadLinks!;
  let page = 0;
  const pageSize = 12;
  const localLabel = (i: number) => {
    const f = show.fixtures[i];
    return '#' + (i + 1) + ' · ' + f.name + ' · ' + f.dmxUniverse + '.' + f.dmxChannel;
  };
  const path = (i: number) => links[i].path.join(' / ');
  const reset = () => {
    decisions.retain = false;
    render();
    changed();
  };
  function render(focus?: number) {
    const report = reviewPairs(show, study, decisions);
    const oldTop = root.querySelector('#mi-pair-rows')?.scrollTop ?? 0;
    const { paired, retained, pending, exceptions, manual, skipped, needs } = report;
    const count = paired.size - manual;
    const cards = exceptions.slice(page * pageSize, (page + 1) * pageSize);
    const more = exceptions.length > pageSize;
    root.innerHTML = `
      <div class="mi-title">
        <strong>Match fixtures</strong>
        <span id="mi-pair-status" role="status">${count} verified by ID · ${manual} paired manually · ${skipped} set aside · <b class="${pending ? 'mi-pair-warning' : 'mi-pair-done'}">${pending ? pending + ' to review' : 'All rows reviewed'}</b></span>
      </div>
      <p>Only verified profile matches are listed. Setting a unit aside leaves it out of this revision.</p>
      <div id="mi-pair-rows"></div>
      ${more ? '<div class="mi-title"><button type="button" data-page="-1">Previous</button><span>Page ' + (page + 1) + ' of ' + Math.ceil(exceptions.length / pageSize) + '</span><button type="button" data-page="1">Next</button></div>' : ''}
      <div class="mi-title mi-pair-actions">
        <div>
          ${
            retained.length
              ? '<details><summary>' +
                numbered(retained.length, 'Studio fixture') +
                ' without a match</summary><ul>' +
                retained.map((i) => '<li>' + esc(localLabel(i)) + '</li>').join('') +
                '</ul></details>'
              : ''
          }
          <label ${retained.length ? '' : 'hidden'}>
            <input id="mi-retain" type="checkbox" ${pending ? 'disabled' : ''} ${decisions.retain ? 'checked' : ''}>
            Keep ${numbered(retained.length, 'unmatched Studio fixture')} in the patch
          </label>
        </div>
        <button id="mi-save-pairs" type="button" class="box">Save match report</button>
      </div>
      ${needs.size ? '<p class="mi-pair-warning">Check the ' + numbered(needs.size, 'mode change') + ' in Adapt equipment and score. Prepare the revision to verify cue compatibility. Replacements start muted.</p>' : ''}`;
    for (const row of cards) {
      const i = row.incoming;
      const f = rig.fixtures[i],
        link = links[i];
      const div = document.createElement('div');
      div.className = 'mi-pair-row';
      const modeChange = row.owner !== undefined && row.candidates.length > 0;
      const type = row.reason ? 'Unavailable' : modeChange ? 'Changed mode' : 'New ID';
      const key = row.choice;
      div.innerHTML = `<div>
        <span class="mi-pair-kind">${type}</span> <b>${esc(f.name)}</b>
        <small>${esc(link.mode)} · ${f.dmxUniverse}.${f.dmxChannel}</small>
        ${path(i) ? '<small>' + esc(path(i)) + '</small>' : ''}
        <details><summary>Profile and ID</summary><p>${esc(link.spec)}</p><p>${esc(link.uuid)}</p></details>
        ${row.reason ? '<p class="mi-pair-warning">' + esc(row.reason) + '</p>' : ''}
      </div>`;
      const label = document.createElement('label');
      label.textContent = modeChange ? 'Review the incoming mode' : 'Studio fixture';
      const select = document.createElement('select');
      select.dataset.pair = String(i);
      select.setAttribute('aria-label', 'Match ' + f.name + ' · incoming ' + (i + 1));
      select.add(new Option('Choose an action…', ''));
      for (const option of row.candidates) {
        const text = option.mode
          ? cadAlternatives(show.fixtures[option.local], true).find((a) => a.key === option.mode)?.label
          : '';
        const item = new Option(localLabel(option.local) + (text ? ' → ' + text : ''), String(option.local));
        item.disabled = paired.has(option.local) && key !== option.local;
        select.add(item);
      }
      select.add(
        new Option(
          row.owner === undefined ? 'Set incoming unit aside' : 'Keep Studio · skip this unit',
          'skip',
        ),
      );
      select.value = key === undefined ? '' : String(key);
      select.onchange = () => {
        if (select.value) decisions.picks.set(i, select.value === 'skip' ? 'skip' : Number(select.value));
        else decisions.picks.delete(i);
        decisions.retain = false;
        render(i);
        changed();
      };
      label.append(select);
      if (typeof key === 'number') {
        const hint = document.createElement('small');
        hint.textContent = select.selectedOptions[0].text;
        label.append(hint);
      }
      div.append(label);
      root.querySelector('#mi-pair-rows')!.append(div);
    }
    if (focus !== undefined) root.querySelector('#mi-pair-rows')!.scrollTop = oldTop;
    if (focus !== undefined)
      root.querySelector<HTMLSelectElement>('[data-pair="' + focus + '"]')?.focus({ preventScroll: true });
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-page]')) {
      const next = page + Number(button.dataset.page);
      button.disabled = next < 0 || next * pageSize >= exceptions.length;
      button.onclick = () => {
        page = next;
        render();
        root.querySelector('select')?.focus();
      };
    }
    const retain = root.querySelector<HTMLInputElement>('#mi-retain')!;
    retain.onchange = () => {
      decisions.retain = retain.checked;
      changed();
    };
    root.querySelector<HTMLButtonElement>('#mi-save-pairs')!.onclick = () => {
      const data = pairingReport(show, study, report, decisions, source, excluded);
      download('Fixture matches.json', JSON.stringify(data, null, 2), 'application/json');
    };
  }
  render();
  return {
    clear() {
      decisions.picks.clear();
      page = 0;
      reset();
    },
  };
}

function pairingReport(
  show: Show,
  study: MvrStudy,
  report: PairReview,
  decisions: PairingDecisions,
  file: string,
  excluded: ReadonlySet<number>,
) {
  const pairs = new Map([...report.paired].map(([local, incoming]) => [incoming, local]));
  const rig = study.rig!;
  return {
    format: 'open-ambilight/fixture-review-1',
    file,
    scope: 'Proposed fixture matches only. No output approval.',
    rows: rig.cadLinks!.map((link, i) => {
      const local = pairs.get(i);
      const f = local === undefined ? undefined : show.fixtures[local];
      return {
        incoming: rig.fixtures[i].name,
        uuid: link.uuid,
        mode: link.mode,
        spec: link.spec,
        path: link.path,
        reason: link.reason,
        decision: f
          ? decisions.picks.has(i)
            ? 'paired'
            : 'same UUID'
          : decisions.picks.get(i) === 'skip'
            ? 'set aside'
            : 'unresolved',
        studioUuid: f && stableUuid(f.id),
        studio: f?.name,
        excluded: local !== undefined && excluded.has(local),
        proposedMode: local !== undefined && !excluded.has(local) && f ? report.needs.get(f.id) : undefined,
      };
    }),
    unmatchedStudio: report.retained.map((i) => ({
      name: show.fixtures[i].name,
      uuid: stableUuid(show.fixtures[i].id),
      decision: decisions.retain ? 'keep' : 'unresolved',
    })),
  };
}
