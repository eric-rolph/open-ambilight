import type { Show } from './model';
import type { MvrStudy } from './mvrScene';
import { stableUuid } from './mvr';
import { localMountEdits, type originalRows } from './mvrCad';
import { inspectCadMode } from './cadModeDialog';
import { reviewCadModes } from './cadModeFit';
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
  changed: (repaired?: number[], changedId?: string) => void,
  refresh: () => void,
  adapt?: (id: string, key: string) => void,
) {
  const rig = study.rig!;
  const links = rig.cadLinks!;
  let page = 0;
  let localPage = 0;
  const retire = (decisions.retire ??= new Set());
  const discard = (decisions.discard ??= new Set());
  let baseline: ReturnType<typeof originalRows> | undefined;
  let native = false;
  const templates = (decisions.templates ??= new Map());
  const supports = (decisions.supports ??= new Map());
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
  function render(focus?: number, localFocus?: number) {
    const report = reviewPairs(show, study, decisions);
    const oldTop = root.querySelector(`#mi-pair-rows[data-sheet="${page}"]`)?.scrollTop ?? 0;
    const oldLocalTop = root.querySelector(`#mi-local-rows[data-sheet="${localPage}"]`)?.scrollTop ?? 0;
    const { paired, retained, pending, exceptions, manual, skipped, needs } = report;
    const count = paired.size - manual;
    const keep = retained.length - retire.size;
    const localChanges = new Map(
      retained.map((i) => [i, baseline ? localMountEdits(show.fixtures[i], baseline[i], native) : []]),
    );
    const unconfirmed = [...retire].filter((i) => localChanges.get(i)?.length && !discard.has(i));
    const message = pending
      ? pending + ' to review'
      : unconfirmed.length
        ? 'Review local changes on #' + (unconfirmed[0] + 1)
        : keep && !decisions.retain
          ? 'Review unmatched fixtures'
          : report.blocked || (!baseline ? 'Compare the original' : '');
    localPage = Math.min(localPage, Math.max(0, Math.ceil(retained.length / pageSize) - 1));
    const cards = exceptions.slice(page * pageSize, (page + 1) * pageSize);
    const more = exceptions.length > pageSize;
    root.innerHTML = `
      <div class="mi-title">
        <strong>Match fixtures</strong>
        <span id="mi-pair-status" role="status">${count} verified by ID · ${manual} paired manually · ${report.additions.size} added · ${skipped} set aside · <b class="${message ? 'mi-pair-warning' : 'mi-pair-done'}">${esc(message || 'All rows reviewed')}</b></span>
      </div>
      <p ${exceptions.length ? '' : 'hidden'}>Pair to keep existing programming, add a separate muted unit or set the incoming unit aside.</p>
      <div id="mi-pair-rows" data-sheet="${page}" ${exceptions.length ? '' : 'hidden'}></div>
      ${more ? '<div class="mi-title"><button type="button" data-page="-1">Previous</button><span>Page ' + (page + 1) + ' of ' + Math.ceil(exceptions.length / pageSize) + '</span><button type="button" data-page="1">Next</button></div>' : ''}
      <div id="mi-unmatched" ${retained.length ? '' : 'hidden'}>
        <div class="mi-title"><strong>Unmatched in Studio</strong><span>${retained.length} total · ${retire.size} to remove</span></div>
        <p>${pending ? 'Finish matching incoming units first.' : 'Keep programmed fixtures or pair them above. Removal is available only for missing units with no stored instructions.'}</p>
        <div id="mi-local-rows" data-sheet="${localPage}"></div>
        ${retained.length > pageSize ? '<div class="mi-title"><button type="button" id="mi-local-prev">Previous units</button><small>' + (localPage + 1) + ' / ' + Math.ceil(retained.length / pageSize) + '</small><button type="button" id="mi-local-next">Next units</button></div>' : ''}
      </div>
      <div class="mi-title mi-pair-actions">
        <div>
          <label ${keep ? '' : 'hidden'}>
            <input id="mi-retain" type="checkbox" ${pending ? 'disabled' : ''} ${decisions.retain ? 'checked' : ''}>
            Keep ${numbered(keep, 'unmatched Studio fixture')} in the patch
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
      const unit = row.owner === undefined ? undefined : show.fixtures[row.owner];
      const stock = link.stock;
      if (unit && stock && stock !== unit.personality?.catalog) {
        const inspect = document.createElement('button');
        inspect.type = 'button';
        inspect.className = 'box';
        inspect.dataset.pairInspect = String(i);
        inspect.textContent = 'Inspect programming';
        inspect.onclick = () => {
          const choices = new Map<string, string>();
          const modes = reviewCadModes(show, unit.id, choices);
          if (modes) inspectCadMode(root, show, unit.id, stock, choices, modes, {
            incoming: { uuid: link.uuid, mode: link.mode, universe: f.dmxUniverse, channel: f.dmxChannel },
          });
        };
        div.firstElementChild!.append(inspect);
        if (adapt && key === 'skip' && decisions.retain && !report.blocked &&
            retained.includes(row.owner!) && !retire.has(row.owner!)) {
          const action = document.createElement('button');
          action.type = 'button';
          action.className = 'box';
          action.dataset.pairAdapt = String(i);
          action.textContent = 'Adapt on Studio mount…';
          action.title = 'Use the incoming mode at the retained Studio position and address.';
          action.onclick = () => adapt(unit.id, stock);
          div.firstElementChild!.append(action);
        }
      }
      const label = document.createElement('label');
      label.textContent = modeChange ? 'Review the incoming mode' : 'Incoming fixture action';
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
      if (row.canAdd) select.add(new Option('Add new fixture · muted', 'add'));
      select.add(
        new Option(
          row.owner === undefined ? 'Set incoming unit aside' : 'Keep Studio · skip this unit',
          'skip',
        ),
      );
      select.value = key === undefined ? '' : String(key);
      select.onchange = () => {
        templates.delete(i);
        supports.delete(i);
        if (select.value)
          decisions.picks.set(
            i,
            select.value === 'skip' || select.value === 'add' ? select.value : Number(select.value),
          );
        else decisions.picks.delete(i);
        retire.clear();
        discard.clear();
        decisions.retain = false;
        render(i);
        changed(
          [key, decisions.picks.get(i)].filter((id): id is number => typeof id === 'number'),
          key === 'add' || select.value === 'add' ? link.uuid : undefined,
        );
      };
      label.append(select);
      if (typeof key === 'number') {
        const hint = document.createElement('small');
        hint.textContent = select.selectedOptions[0].text;
        label.append(hint);
      }
      div.append(label);
      if (key === 'add') {
        const picker = document.createElement('label');
        picker.className = 'mi-template';
        picker.textContent = 'Use profile and group from';
        const donor = document.createElement('select');
        donor.dataset.template = String(i);
        donor.setAttribute('aria-label', 'Profile and group for ' + f.name);
        donor.add(new Option('Choose a verified template…', ''));
        for (const index of link.compatible)
          donor.add(new Option(localLabel(index) + ' · ' + show.fixtures[index].group, String(index)));
        donor.value = String(templates.get(i) ?? '');
        donor.onchange = () => {
          supports.delete(i);
          if (donor.value) templates.set(i, Number(donor.value));
          else templates.delete(i);
          decisions.retain = false;
          render(i);
          root
            .querySelector<HTMLSelectElement>('[data-template="' + i + '"]')
            ?.focus({ preventScroll: true });
          changed([], link.uuid);
        };
        const hint = document.createElement('small');
        hint.textContent =
          'Uses the incoming address, name, position, orientation and plot target. Check power and calibration in Patch. No cue assignments copied.';
        picker.append(donor, hint);
        div.append(picker);
        if (templates.has(i) && show.set?.some((p) => p.fixtureId === undefined)) {
          const holder = document.createElement('label');
          holder.textContent = 'Move with a Studio set piece';
          const support = document.createElement('select');
          support.dataset.support = String(i);
          support.setAttribute('aria-label', 'Support for ' + f.name);
          support.add(new Option('Independent · keep drawing position', ''));
          for (const [index, piece] of show.set.entries()) {
            if (piece.fixtureId === undefined)
              support.add(new Option('#' + (index + 1) + ' · ' + piece.name, String(index)));
          }
          support.value = String(supports.get(i) ?? '');
          support.onchange = () => {
            if (support.value) supports.set(i, Number(support.value));
            else supports.delete(i);
            refresh();
          };
          const message = document.createElement('small');
          message.textContent = 'Link at the current position. This does not check load or clearance.';
          holder.append(support, message);
          div.append(holder);
        }
      }
      root.querySelector('#mi-pair-rows')!.append(div);
    }
    const local = root.querySelector<HTMLElement>('#mi-local-rows')!;
    for (const i of retained.slice(localPage * pageSize, (localPage + 1) * pageSize)) {
      const item = document.createElement('div');
      item.className = 'mi-pair-row';
      const refs = report.impacts.get(show.fixtures[i].id) ?? [];
      const allowed = report.canRetire.has(i);
      const edits = localChanges.get(i)!;
      const note = !report.missing.has(i)
        ? 'ID still present in drawing'
        : !allowed
          ? 'Keep this fixture or pair a replacement to preserve its programming.'
          : refs.length
            ? 'Removal detaches the listed hang'
            : 'No stored references';
      item.innerHTML = `<div><b>${esc(localLabel(i))}</b>
        <small>${note}</small>
        ${edits.length ? '<small class="mi-pair-warning">Changed locally · ' + esc(edits.join(', ')) + '</small>' : ''}
        ${refs.length ? '<details><summary>' + numbered(refs.length, 'reference') + '</summary><ul></ul></details>' : ''}
        </div><label class="mi-remove"><input type="checkbox" data-retire="${i}" ${pending || !allowed || !baseline ? 'disabled' : ''} ${retire.has(i) ? 'checked' : ''}> ${refs.length && allowed ? 'Remove and detach' : 'Remove from patch'}</label>`;
      const details = item.querySelector('details');
      if (details)
        details.ontoggle = () => {
          if (!details.open) return;
          details.ontoggle = null;
          details.querySelector('ul')!.innerHTML = refs
            .map(
              (ref) =>
                '<li><b>' + esc(ref.kind) + ' · ' + esc(ref.label) + '</b> ' + esc(ref.detail) + '</li>',
            )
            .join('');
        };
      const box = item.querySelector('input')!;
      box.setAttribute(
        'aria-label',
        'Remove ' + localLabel(i) + (allowed && refs.length ? ' and detach' : ''),
      );
      box.onchange = () => {
        discard.delete(i);
        if (box.checked) retire.add(i);
        else retire.delete(i);
        decisions.retain = false;
        render(undefined, i);
        changed([], show.fixtures[i].id);
      };
      if (retire.has(i) && edits.length) {
        const warning = document.createElement('label');
        warning.className = 'mi-remove mi-confirm-loss';
        const confirm = document.createElement('input');
        confirm.type = 'checkbox';
        confirm.dataset.discard = String(i);
        confirm.checked = discard.has(i);
        confirm.onchange = () => {
          if (confirm.checked) discard.add(i);
          else discard.delete(i);
          render();
          root.querySelector<HTMLInputElement>('[data-discard="' + i + '"]')?.focus({ preventScroll: true });
          refresh();
        };
        warning.append(confirm, 'Discard local edits to ' + show.fixtures[i].name + ' on removal');
        item.append(warning);
      }
      local.append(item);
    }
    local.scrollTop = oldLocalTop;
    if (localFocus !== undefined)
      local
        .querySelector<HTMLInputElement>('[data-retire="' + localFocus + '"]')
        ?.focus({ preventScroll: true });
    if (retained.length > pageSize) {
      for (const step of [-1, 1]) {
        const b = root.querySelector<HTMLButtonElement>(step < 0 ? '#mi-local-prev' : '#mi-local-next')!;
        b.disabled = localPage + step < 0 || (localPage + step) * pageSize >= retained.length;
        b.onclick = () => {
          localPage += step;
          render();
          root.querySelector<HTMLElement>('#mi-local-rows')?.scrollIntoView({ block: 'nearest' });
        };
      }
    }
    root.querySelector('#mi-pair-rows')!.scrollTop = oldTop;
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
      render();
      root.querySelector<HTMLInputElement>('#mi-retain')?.focus({ preventScroll: true });
      refresh();
    };
    root.querySelector<HTMLButtonElement>('#mi-save-pairs')!.onclick = () => {
      const data = pairingReport(show, study, report, decisions, source, excluded, localChanges);
      download('Fixture matches.json', JSON.stringify(data, null, 2), 'application/json');
    };
  }
  render();
  return {
    original(rows?: ReturnType<typeof originalRows>, fromStudio = false) {
      baseline = rows;
      native = fromStudio;
      discard.clear();
      render();
    },
    redraw() {
      localPage = page = 0;
      render();
    },
    clear() {
      decisions.picks.clear();
      retire.clear();
      discard.clear();
      templates.clear();
      supports.clear();
      localPage = 0;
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
  localChanges: Map<number, string[]>,
) {
  const reasons = new Map(report.exceptions.map(row => [row.incoming, row.reason]));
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
        reason: reasons.get(i) || link.reason,
        inspectionMode: link.stock,
        decision: f
          ? decisions.picks.has(i)
            ? 'paired'
            : 'same UUID'
          : report.additions.has(i)
            ? 'add muted'
            : decisions.picks.get(i) === 'skip'
              ? 'set aside'
              : 'unresolved',
        studioUuid: f && stableUuid(f.id),
        templateUuid: report.additions.has(i)
          ? stableUuid(show.fixtures[report.additions.get(i)!].id)
          : undefined,
        support: decisions.supports?.has(i) ? show.set![decisions.supports.get(i)!].name : undefined,
        studio: f?.name,
        excluded: local !== undefined && excluded.has(local),
        proposedMode: local !== undefined && !excluded.has(local) && f ? report.needs.get(f.id) : undefined,
      };
    }),
    unmatchedStudio: report.retained.map((i) => ({
      name: show.fixtures[i].name,
      uuid: stableUuid(show.fixtures[i].id),
      localChanges: localChanges.get(i),
      decision: report.retire.has(i)
        ? localChanges.get(i)?.length && !decisions.discard?.has(i)
          ? 'removal pending'
          : 'remove'
        : decisions.retain
          ? 'keep'
          : 'unresolved',
      references: report.impacts.get(show.fixtures[i].id) ?? [],
    })),
  };
}
