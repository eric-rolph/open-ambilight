import { spareId,assertSpare } from './cadSpare';
import { firstBeamCue, type AimHold } from './cadAimHold';
import { mountModeReview } from './cadModeReview';
import { mountCadMarkReview } from './cadMarkReview';
import { openSectionDesk } from './sectionDesk';
import { assignSuggestions, groupSections, inferMoment, resumeSections, sectionMusic, type Passage } from './sectionScore';
import type { CadProductionDraft } from './cadProductionDraft';
import { adaptedReplacements, adaptationPreview, rehearsalIds, spareIds, type CadAdaptation } from './cadAdapt';
import { openAdaptation } from './cadAdaptDialog';
import { factory } from './patchCommands';
import { cadAlternatives } from './cadReplacements';
import {
  chooseProductionCues,
  productionChanges,
  readScoreStyle,
  activeFixtureIds,
  virtualReplacements,
  type ProductionReview,
} from './cadProduction';
import type { Request, Response } from './cadProduction.worker';
import { callNumber } from './callNumbers';
import { trackingAt } from './tracking';
import { isLauncher } from './audio';
import { localRequest } from './directorRequest';
import { connectionLabel } from './modelConnection';
import { styles } from './score';
import { download, esc } from './ui';
import { equipmentRequest } from './cadSpareRequest';
import { openCrewSheet } from './cadSpareSheet';
import { slotAddress } from './outputReview';
import type { Show, Fixture, Cue } from './model';
import type { SongMap } from './songScan';
import type { CadCue } from './mvrCadChoreography';

// A replacement may affect steps not directly referencing the moved head.
// A rescore may change any look, including cues with no mount changes.
export function productionRows(show: Show, moved: CadCue[]): CadCue[] {
  const byKey = new Map(moved.map((r) => [(r.slot ?? 'main') + '/' + r.index, r]));
  function row(stack: Cue[], cue: Cue, index: number, slot?: number): CadCue {
    const prior = byKey.get((slot ?? 'main') + '/' + index);
    const layers = cue.layers.filter((l) => l.enabled);
    return {
      index,
      slot,
      name: cue.name,
      incomingFade: prior?.incomingFade,
      adjusted: prior?.adjusted ?? 0,
      skipped: prior?.skipped ?? 0,
      layers: layers.length,
      effects: [...new Set(layers.map((l) => l.effect))],
      paths: layers.filter((l) => l.focusPath?.active || l.point).length,
      tracked: trackingAt(stack, cue)?.size ?? 0,
      focuses: Object.keys(cue.focus).length,
    };
  }
  return [
    ...show.cues.map((c, i) => row(show.cues, c, i)),
    ...(show.executors ?? []).flatMap((x) => x.steps.map((c, i) => row(x.steps, c, i, x.slot))),
  ];
}

export const productionControls = `<details id="mi-production" hidden>
  <summary>Adapt equipment and score <span id="mi-badge"></span></summary>
  <div class="mi-lineup">
    <label>Fixture<select id="mi-unit"></select></label>
    <label>Replacement mode<select id="mi-mode"></select></label>
    <button type="button" class="box" id="mi-add-mode">Add replacement</button>
  </div>
  <div id="mi-mode-review" hidden></div>
  <p class="mi-alert" id="mi-omitted" role="status" hidden></p>
  <ul id="mi-picks" hidden></ul>
  <div id="mi-mute" hidden>Replacements keep their address and start muted. Check channel resolution and optics before enabling output.</div>
  <div class="mi-scoring">
    <label>Lighting score<select id="mi-score"><option value="">Keep current lighting</option>${Object.entries(
      styles,
    )
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join('')}</select></label>
    <button type="button" class="box" id="mi-sections">Score by section</button>
    <button type="button" id="mi-prepare" class="box" disabled>Prepare revision</button>
    <button type="button" id="mi-clear" hidden>Reset options</button>
  </div>
  <details id="mi-ai"><summary>Ask AI to suggest a style</summary>
    <p id="mi-route"></p>
    <div class="mi-ask" hidden><input id="mi-brief" aria-label="Musical direction" maxlength="1200" placeholder="A quiet opening, then a bright release on the drop">
    <button type="button" id="mi-suggest" class="box">Suggest style</button></div>
    <p id="mi-reply" role="status"></p>
  </details>
  <div id="mi-ready" role="status"></div>
  <details id="mi-originals" hidden>
    <summary></summary>
    <small>These cues keep their original lighting and video through future drafts in this review, even when the current score leaves them unchanged.</small>
    <ul id="mi-held-cues"></ul>
  </details>
  <div id="mi-scoreboard" hidden>
    <div class="mi-title"><strong id="mi-decision"></strong><small>Choose a cue to compare its lighting</small></div>
    <div id="mi-ribbon" role="group" aria-label="Score by cue"></div>
    <small id="mi-proof"></small>
    <button type="button" id="mi-beam-jump" class="box" hidden>Compare beam positions</button>
    <button type="button" id="mi-spare-sheet" class="box" hidden>View crew sheet</button>
    <button type="button" id="mi-spare-report" class="box" hidden>Save request JSON</button>
    <div id="mi-mark-impact" hidden></div>
  </div>
</details>`;

export const scoreChoice = `<div id="mi-look" hidden>
  <div class="mi-title"><label><input type="checkbox" id="mi-keep"> <span id="mi-keep-label">Keep original lighting for this cue</span></label><span id="mi-kept"></span></div>
  <details><summary id="mi-diff-label"></summary><div id="mi-fields"></div></details>
</div>`;

function swatches(cue: Cue) {
  // Set CSS only from explicitly validated color literals.
  const colors = cue.layers
    .filter((l) => l.enabled)
    .flatMap((l) => l.colors.slice(0, 2))
    .filter((c) => /^#[a-f0-9]{6}$/i.test(c))
    .slice(0, 4);
  return colors.map((color) => '<i style="background:' + color + '"></i>').join('');
}
function unitTitle(f: Fixture) {
  const p = f.personality;
  return p
    ? p.name + ' · ' + p.mode
    : f.profile + ' · ' + f.ledCount + (f.ledCount === 1 ? ' cell' : ' cells');
}

// This panel owns only the proposed changes. The caller owns the immutable
// Studio source, the CAD selection and the single final history transaction.
export function productionPanel(
  host: HTMLElement,
  original: Show,
  signal: AbortSignal,
  music: () => SongMap | undefined,
  refresh: () => void,
  inspect: (index: number) => void,
) {
  const find = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>('#mi-' + id)!;
  const button = (id: string) => find<HTMLButtonElement>(id);
  const unit = find<HTMLSelectElement>('unit'),
    mode = find<HTMLSelectElement>('mode'),
    score = find<HTMLSelectElement>('score');
  const root = find<HTMLDetailsElement>('production'),
    brief = find<HTMLInputElement>('brief');
  const prepare = button('prepare'),
    add = button('add-mode'),
    suggest = button('suggest');
  const status = find('ready'),
    picks = find('picks'),
    ribbon = find('ribbon'),
    look = find('look');
  const moves = mountCadMarkReview(find('mark-impact'), inspect);
  const modeReview = mountModeReview(find('mode-review'), (key, stage) => {
    mode.value = key;
    mode.dispatchEvent(new Event('change'));
    if (stage && !add.disabled) add.click();
    else mode.focus();
  }, (key, close) => adapt(unit.value, key, close));
  const sectionButton = button('sections');
  let parts: Passage[] | undefined;
  const keep = find<HTMLInputElement>('keep');
  const simulate = find<HTMLInputElement>('virtual');
  let rehearsal: Show | undefined;
  function updateRehearsal() {
    const available = !!review?.auditionIds.size && !!proposed;
    find('simulate').hidden = !available;
    if (!available) simulate.checked = false;
    const hint = find('simulate').lastChild;
    if (hint?.nodeType === Node.TEXT_NODE) hint.textContent = review?.receivers.size
      ? ' Rehearse replacements and receiving fixtures virtually. Apply keeps all of them muted.'
      : ' Rehearse replacement fixtures virtually. Previews and DMX differences reflect the simulation. Apply keeps replacements muted.';
    rehearsal =
      available && simulate.checked
        ? virtualReplacements(activeFixtureIds(original), proposed!, review!.auditionIds, review!.planned)
        : undefined;
    find('proposed-label').textContent = rehearsal
      ? 'Proposed · virtual replacements on'
      : review?.modes.size
        ? 'Proposed · replacements muted'
        : 'Proposed';
  }
  simulate.onchange = () => {
    updateRehearsal();
    refresh();
  };
  const adaptations = new Map<string, CadAdaptation>();
  const choices = new Map<string, string>(),
    held = new Set<number>();
  // Remember operator decisions across fresh drafts by persistent cue ID.
  // A locked or unchanged cue can disappear from the changed set temporarily.
  const originalLooks = new Set<string>();
  const required = new Map<string, string>();
  const labels = new Map<string, string>();
  const omitted = new Map<string, string>();
  let changes: ProductionReview['changes'] = [];
  let review: ProductionReview | undefined, proposed: Show | undefined, cad: Show | undefined;
  let request: AbortController | undefined,
    initialized = false;
  let asking = false;
  const needsReview = () => !!(choices.size || score.value || originalLooks.size || request);
  function cancel() {
    request?.abort();
    request = undefined;
    asking = false;
    suggest.textContent = 'Suggest style';
    prepare.textContent = 'Prepare revision';
  }
  function clearReview() {
    held.clear();
    changes = [];
    review = undefined;
    proposed = undefined;
    updateRehearsal();
    ribbon.replaceChildren();
    keep.checked = false;
    keep.onchange = null;
    look.hidden = true;
    find('fields').replaceChildren();
    find('decision').textContent = find('proof').textContent = '';
    find('scoreboard').hidden = true;
    status.textContent = '';
    status.className = '';
    find('reply').textContent = '';
  }
  function clear() {
    cancel();
    clearReview();
  }
  function cancelSuggestion() {
    cancel();
    find('reply').textContent = '';
    refresh();
  }
  signal.addEventListener('abort', cancel, { once: true });
  function changed() {
    clear();
    refresh();
  }
  function receiving(id: string) {
    return [...adaptations.values()].some(plan => plan.routes.some(r => r.to === id));
  }
  function adapt(id: string, key: string, close?: () => void) {
    const source = cad;
    if (!source || request || required.has(id) || receiving(id)) {
      root.open = true;
      return error(Error('Resolve drawing choices and release any assigned cues on this mount first.'));
    }
    openAdaptation(host, source, id, key, choices, adaptations,
      () => source === cad && !signal.aborted && !request && !!host.closest('dialog')?.open,
      (plan) => {
        close?.();
        omitted.delete(id);
        choices.set(id, key);
        adaptations.set(id, plan);
        labels.delete(id);
        initialized = true;
        root.open = true;
        listFixtures(id);
        changed();
        requestAnimationFrame(() => {
          const buttons = picks.querySelectorAll<HTMLButtonElement>('[data-edit-adaptation]');
          Array.from(buttons).find(b => b.dataset.editAdaptation === id)?.focus();
        });
      }, music());
  }
  function refreshModes() {
    find('mode-review').hidden = !cad;
    const id = unit.value;
    const reserved = receiving(id);
    let source = cad, staged: ReadonlyMap<string, string> = choices;
    if (cad && initialized && adaptations.size) {
      try {
        ({ show: source, choices: staged } = adaptationPreview(cad, id, choices, adaptations));
      } catch { /* Keep the patch conflicts visible until the operator revises the plan. */ }
    }
    const report = source && initialized && modeReview.update(source, id, staged, mode.value,
      required.has(id) || reserved, adaptations.has(id));
    add.disabled = mode.disabled || !mode.value || choices.get(unit.value) === mode.value ||
      !report || !report.rows.some(r => r.key === mode.value && r.fit);
  }
  function unitOptions() {
    const f = (cad ?? original).fixtures[unit.selectedIndex];
    const alternatives = f ? cadAlternatives(f) : [];
    mode.replaceChildren(
      new Option(alternatives.length ? 'Choose a mode to preview' : 'No matching factory mode', ''),
      ...alternatives.map((a) => new Option(a.label, a.key)),
    );
    mode.disabled = !cad || receiving(f?.id) || required.has(f?.id) || !alternatives.length;
    add.disabled = true;
    add.textContent = receiving(f?.id) ? 'Receiving cues' : required.has(f?.id)
      ? 'From drawing'
      : choices.has(f?.id)
        ? 'Change replacement'
        : 'Add replacement';
    refreshModes();
  }
  function renderPicks() {
    const note = find('omitted');
    note.hidden = !omitted.size;
    note.textContent = omitted.size
      ? 'Pairing changed. Manual replacements cleared for ' + Array.from(omitted.values()).join(', ') + '. Review these fixtures again.'
      : '';
    const items: HTMLElement[] = [];
    for (const f of (cad ?? original).fixtures) {
      const key = choices.get(f.id);
      if (!key) continue;
      const transfer = adaptations.get(f.id);
      if (transfer) {
        const p = factory.find(p => p.catalog === key);
        if (p) labels.set(f.id, p.name + ' · ' + p.mode);
      } else if (!labels.has(f.id)) {
        const candidate = cadAlternatives(f, true).find((option) => option.key === key);
        if (candidate) labels.set(f.id, candidate.label);
      }
      const li = document.createElement('li');
      li.dataset.fixtureId = f.id;
      li.dataset.modeKey = key;
      li.innerHTML =
        '<span><b>' + esc(f.name) + '</b> · ' + esc(unitTitle(f)) + ' → ' + esc(labels.get(f.id) ?? 'Review unavailable mode') + '</span>';
      if (transfer) {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.dataset.editAdaptation = f.id;
        edit.textContent = 'Edit transfer';
        edit.onclick = () => adapt(f.id, key);
        const ids = new Set(transfer.routes.map(r => r.to));
        const destinations = (cad ?? original).fixtures.filter(t => ids.has(t.id)).map(t => t.name);
        if (transfer.spare) {
          const { universe, start, zoomRate } = transfer.spare;
          destinations.push('Extra fixture · U' + slotAddress(universe, start) +
            (zoomRate === undefined ? '' : ' · Zoom limit '+zoomRate+'°/s'));
        }
        const detail = document.createElement('small');
        detail.textContent = destinations.length
          ? transfer.routes.length + ' assignments → ' + destinations.join(', ')
          : 'Shared optics limited on this fixture';
        if (transfer.holds?.length) detail.textContent += ' · ' + transfer.holds.length +
          (transfer.holds.length === 1 ? ' beam target' : ' beam targets');
        li.firstElementChild!.append(document.createElement('br'), detail);
        li.append(edit);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove replacement for ' + f.name);
      remove.onclick = () => {
        adaptations.delete(f.id);
        choices.delete(f.id);
        labels.delete(f.id);
        unit.value = f.id;
        renderPicks();
        changed();
        unit.focus();
      };
      if (required.has(f.id)) {
        const source = document.createElement('small');
        source.textContent = 'From drawing';
        li.append(source);
      } else li.append(remove);
      items.push(li);
    }
    picks.replaceChildren(...items);
    picks.hidden = find('mute').hidden = !choices.size;
    find('mute').textContent = spareIds(adaptations).size
      ? 'Extra fixtures are for planning. Verify mounting, power, cable, address and focus. All replacements and receiving fixtures stay muted.'
      : adaptations.size
      ? 'Replacements and receiving fixtures stay muted. Use virtual rehearsal to check the new beam and the transferred cues.'
      : 'Replacements keep their address and start muted. Check channel resolution and optics before enabling output.';
    unitOptions();
  }
  function listFixtures(selected = unit.value) {
    unit.replaceChildren(
      ...(cad ?? original).fixtures.map(
        (f, i) => new Option(i + 1 + ' · ' + f.name + ' / ' + unitTitle(f), f.id),
      ),
    );
    if (selected) unit.value = selected;
    if (unit.selectedIndex < 0) unit.selectedIndex = 0;
    renderPicks();
  }
  root.ontoggle = () => {
    if (!root.open || initialized) return;
    initialized = true;
    listFixtures();
  };
  unit.onchange = unitOptions;
  mode.onchange = () => {
    refreshModes();
  };
  add.onclick = () => {
    if (add.disabled || !cad || !unit.value || !mode.value || required.has(unit.value)) return;
    omitted.delete(unit.value);
    adaptations.delete(unit.value);
    choices.set(unit.value, mode.value);
    labels.set(unit.value, mode.selectedOptions[0].text);
    renderPicks();
    changed();
  };
  function resetSections() {
    parts = undefined;
    score.querySelector('option[value="sections"]')?.remove();
    sectionButton.textContent = 'Score by section';
  }
  function setSections(selection: Passage[]) {
    parts = selection;
    let option = score.querySelector<HTMLOptionElement>('option[value="sections"]');
    if (!option) score.add((option = new Option('', 'sections')));
    option.textContent = 'Custom · ' + parts.length + (parts.length === 1 ? ' section' : ' sections');
    score.value = 'sections';
    sectionButton.textContent = 'Edit sections';
  }
  function confirmSectionLoss(action: string) {
    if (!parts) return true;
    const pinned = parts.filter((p) => p.pinned).length;
    const led = parts.filter((p) => p.pixels).length;
    return confirm(
      action + '\n\n' +
        'This discards ' + parts.length + (parts.length === 1 ? ' custom section' : ' custom sections') +
        ' from this draft (' + pinned + ' pinned, ' + led + ' with LED track requests).\n\n' +
        'Cancel keeps your section edits.',
    );
  }
  score.onchange = () => {
    if (score.value === 'sections') return;
    // Cancel must also preserve the prepared preview, including cue holds.
    if (!confirmSectionLoss('Replace the custom score with “' + score.selectedOptions[0].text + '”?')) {
      score.value = 'sections';
      return;
    }
    resetSections();
    changed();
  };
  sectionButton.onclick = () => {
    if (!cad || request) return;
    const source = cad;
    try {
      const equipment = adaptedReplacements(source, choices, adaptations);
      const base = virtualReplacements(activeFixtureIds(original), equipment, rehearsalIds(choices, adaptations), spareIds(adaptations));
      openSectionDesk({
        base,
        parts,
        map: music(),
        index: 0,
        brief: brief.value,
        cad: true,
        current: () => !signal.aborted && source === cad && !request && !!host.closest('dialog')?.open,
        stage(selection) {
          setSections(selection);
          changed();
        },
      });
    } catch (e) {
      error(e);
    }
  };
  button('clear').onclick = () => {
    if (!confirmSectionLoss('Reset manual replacements, lighting score and original cue choices?')) return;
    adaptations.clear();
    for (const id of choices.keys())
      if (!required.has(id)) {
        choices.delete(id);
        labels.delete(id);
      }
    originalLooks.clear();
    omitted.clear();
    resetSections();
    score.value = '';
    renderPicks();
    changed();
  };

  function renderDecision() {
    if (!review || !proposed) return;
    updateRehearsal();
    changes = productionChanges(review, proposed);
    const retargeted = review.pickups.filter(
      ({ source, target }) =>
        held.has(target) && !held.has(source) && proposed!.cues[source] !== review!.show.cues[source],
    ).length;
    moves.update(review.equipment, proposed);
    const n = review.changed.size - held.size,
      count = choices.size;
    const label =
      count +
      (count === 1 ? ' replacement' : ' replacements') +
      ' · ' +
      n +
      (n === 1 ? ' cue rescored' : ' cues rescored') +
      (review.wall ? ' · ' + changes.filter(change => change.type === 'wall').length + ' wall shot changes' : '');
    find('badge').textContent = label;
    status.className = 'mi-verified';
    status.textContent =
      label + ' · ' + review.channels.toLocaleString() + ' slots in ' + review.universes + ' universes' +
      (review.planned.size ? ' · ' + review.planned.size + (review.planned.size === 1 ? ' extra fixture' : ' extra fixtures') : '');
    find('scoreboard').hidden = false;
    button('spare-report').hidden = button('spare-sheet').hidden = !review.planned.size;
    const jump = button('beam-jump');
    const first = firstBeamCue(review.routed, adaptations);
    jump.hidden = first === undefined;
    jump.onclick = () => {
      if (request || !review || first === undefined) return;
      simulate.checked = true;
      updateRehearsal();
      const aim = find<HTMLSelectElement>('aim');
      aim.value = 'motor';
      aim.dispatchEvent(new Event('change'));
      find('beam').setAttribute('data-jump', '');
      find<HTMLDetailsElement>('beam').open = true;
      inspect(first);
    };
    const handoff = (sheet: boolean) => {
      if (!review || !cad || !review.planned.size || request) return;
      try {
        const report = equipmentRequest(cad, review.equipment, choices, adaptations);
        if (sheet) return openCrewSheet(root.closest('dialog'), cad.name, report);
        download('Studio equipment request.json', JSON.stringify(report, null, 2));
      } catch (e) {
        status.textContent = e instanceof Error ? e.message : 'Prepare the revision again.';
      }
    };
    button('spare-report').onclick = () => handoff(false);
    button('spare-sheet').onclick = () => handoff(true);
    find('decision').textContent = review.summary || 'Existing score retained';
    find('proof').textContent =
      (adaptations.size ? [...adaptations.values()].reduce((n, plan) => n + plan.routes.length, 0) +
        ' assignments · ' + rehearsalIds(choices, adaptations).size + ' muted fixtures · ' : '') +
      review.tracking.carried +
      ' tracking instructions carried · ' +
      review.retained.length +
      ' cues with protected programming · ' +
      held.size +
      (held.size === 1 ? ' original look selected' : ' original looks selected') +
      (originalLooks.size > held.size ? ' · ' + (originalLooks.size - held.size) + ' already unchanged' : '') +
      (retargeted
        ? ' · Updated pickup colors in ' + retargeted + (retargeted === 1 ? ' earlier cue' : ' earlier cues')
        : '');
    ribbon.replaceChildren(
      ...proposed.cues.map((cue, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        const n = callNumber(cue, i);
        const state = held.has(i)
          ? review!.wall?.affected.includes(i) ? 'Original lighting and wall' : 'Original lighting'
          : review!.changed.has(i)
            ? 'Rescored'
            : 'Unchanged score';
        b.title = 'Cue ' + n + ' · ' + cue.name + ' · ' + state;
        b.setAttribute('aria-label', b.title);
        b.classList.toggle('mi-original', held.has(i));
        b.innerHTML = '<span>' + swatches(cue) + '</span>' + esc(n);
        b.onclick = () => inspect(i);
        return b;
      }),
    );
  }

  function changeOriginal(index: number, retain: boolean) {
    const id = original.cues[index].id;
    try {
      // Resolve the entire new selection before recording the decision. A
      // failed recomposition must leave the last prepared preview intact.
      if (review?.changed.has(index)) {
        const next = new Set(held);
        if (retain) next.add(index);
        else next.delete(index);
        proposed = chooseProductionCues(review, next);
        if (retain) held.add(index);
        else held.delete(index);
      }
      if (retain) originalLooks.add(id);
      else originalLooks.delete(id);
      if (request) cancel();
      if (!needsReview()) clearReview();
      else renderDecision();
      refresh();
    } catch (e) {
      keep.checked = held.has(index);
      error(e);
    }
  }
  function renderOriginals() {
    const panel = find<HTMLDetailsElement>('originals');
    const list = find('held-cues');
    panel.hidden = !originalLooks.size;
    panel.querySelector('summary')!.textContent = 'Keep original lighting · ' + originalLooks.size;
    const entries: HTMLElement[] = [];
    if (originalLooks.size) {
      original.cues.forEach((cue, index) => {
        if (!originalLooks.has(cue.id)) return;
        const li = document.createElement('li');
        const label = 'Cue ' + callNumber(cue, index) + ' · ' + cue.name;
        const text = document.createElement('span');
        text.textContent = label;
        const release = document.createElement('button');
        release.type = 'button';
        release.textContent = 'Release';
        release.setAttribute('aria-label', 'Release original lighting for ' + label);
        release.disabled = !!request;
        const row = entries.length;
        release.onclick = () => {
          changeOriginal(index, false);
          const next = list.children[row] ?? list.lastElementChild;
          (next?.querySelector('button') ?? (panel.hidden ? score : panel.querySelector('summary')))?.focus();
        };
        li.append(text, release);
        entries.push(li);
      });
    }
    list.replaceChildren(...entries);
  }

  function selected(index?: number) {
    look.hidden = true;
    keep.onchange = null;
    if (!review) return;
    ribbon.querySelector('[aria-current]')?.removeAttribute('aria-current');
    if (index === undefined) return;
    ribbon.children[index]?.setAttribute('aria-current', 'true');
    if (!review.changed.has(index)) return;
    look.hidden = false;
    find('keep-label').textContent = review.wall?.affected.includes(index)
      ? 'Keep original lighting and wall for this cue' : 'Keep original lighting for this cue';
    keep.checked = held.has(index);
    const retained = review.retained.find((r) => r.index === index);
    find('kept').textContent = retained?.fields
      ? retained.fields + ' protected fields retained'
      : 'Timing retained';
    const edits = (keep.checked && review.wall ? review.changes : changes)
      .filter((c) => c.cue === index)
      .flatMap((c) => c.fields)
      .filter((f) => !f.label.startsWith('Mark · '));
    const timing = moves.fields(index);
    const fields = [...edits, ...timing];
    find('diff-label').textContent =
      edits.length +
      ' proposed edits' +
      (keep.checked ? ' excluded' : '') +
      (timing.length ? ' · ' + timing.length + ' move timing changes in current draft' : '');
    find('fields').innerHTML =
      (fields.length
        ? '<div class="mi-column-head"><span>Parameter</span><span>Original</span><span>Rescored</span></div>'
        : '') +
      fields
        .map(
          (f) =>
            '<div><span>' +
            esc(f.label) +
            '</span><span>' +
            esc(f.before) +
            '</span><b>' +
            esc(f.after) +
            '</b></div>',
        )
        .join('');
    keep.onchange = () => changeOriginal(index, keep.checked);
  }
  function error(e: unknown) {
    status.textContent = e instanceof Error ? e.message : 'Could not prepare the revision.';
    root.open = true;
    status.className = 'mi-alert';
  }
  const ai = find<HTMLDetailsElement>('ai');
  ai.ontoggle = () => {
    const local = isLauncher();
    find('route').textContent = local
      ? connectionLabel() +
        ' · Send your direction, cue counts, available controls and a music summary. Approve any suggestion here.'
      : 'Open Studio with the local launcher to connect a model. The score menu works here without a connection.';
    host.querySelector<HTMLElement>('.mi-ask')!.hidden = !local;
  };
  brief.oninput = () => {
    if (asking) cancelSuggestion();
    find('reply').textContent = '';
  };
  function run(ask: boolean, revision?: Map<string, CadAdaptation>) {
    if (!cad || request) return;
    const analysis = music();
    let sections = parts;
    // A single-style model suggestion must also respect pins from a score
    // already applied to this show, even before opening the section editor.
    if (ask && !sections && cad.cues.some((cue) => cue.scoreOrigin?.pinned)) {
      const map = sectionMusic(cad, analysis);
      sections = resumeSections(cad, groupSections(map?.moments ?? cad.cues.map(inferMoment), cad.duration));
    }
    if (ask && sections?.every((part) => part.pinned)) {
      find('reply').textContent = 'All sections are pinned. Unpin a section before asking for suggestions.';
      return;
    }
    const direction = brief.value.trim();
    if (ask && !direction) {
      brief.focus();
      find('reply').textContent = 'Describe the lighting you want.';
      return;
    }
    if (ask) find('reply').textContent = 'Requesting a style…';
    else if (!revision) clear();
    else status.textContent = 'Rechecking beam targets and cue ownership…';
    asking = ask;
    const job = (request = new AbortController());
    const valid = () =>
      !signal.aborted &&
      !job.signal.aborted &&
      request === job &&
      host.isConnected &&
      host.closest('dialog')?.open;
    const source = cad;
    refresh();
    if (!valid()) return;
    if (ask) suggest.textContent = 'Cancel request';
    else prepare.textContent = 'Preparing…';
    let worker: Worker | undefined;
    const stop = () => worker?.terminate();
    job.signal.addEventListener('abort', stop, { once: true });
    const failure = (e: unknown) => {
      if (!valid()) return;
      cancel();
      refresh();
      if (ask) find('reply').textContent = e instanceof Error ? e.message : 'Suggestion failed.';
      else error(e);
    };
    try {
      worker = new Worker(new URL('./cadProduction.worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = (e) => failure(Error(e.message || 'Could not load the revision worker.'));
      worker.onmessage = async ({ data }: MessageEvent<Response>) => {
        if (!valid()) return;
        stop();
        try {
          if ('error' in data) throw Error(data.error);
          if ('context' in data) {
            const reply = await localRequest(
              'direct',
              { task: 'plan', brief: direction, context: data.context },
              job.signal,
            );
            if (!valid()) return;
            const style = readScoreStyle(reply);
            clearReview();
            if (sections) setSections(assignSuggestions(sections, sections.map(() => style), 'model'));
            else score.value = style;
            find('reply').textContent =
              'Suggested ' + styles[style] +
              (sections ? ' for unpinned sections. Edit sections or prepare the revision.' :
                '. Adjust the style or prepare the revision.');
          } else {
            const next = data.review;
            const retained = new Set([...next.changed].filter(i => originalLooks.has(next.show.cues[i].id)));
            const compiled = chooseProductionCues(next, retained);
            // Keep the previous draft intact until the new aim, rig and score pass together.
            if (revision) {
              adaptations.clear();
              for (const [key, plan] of revision) adaptations.set(key, plan);
              renderPicks();
            }
            held.clear();
            for (const i of retained) held.add(i);
            proposed = compiled;
            review = next;
            renderDecision();
          }
          cancel();
          refresh();
        } catch (e) {
          failure(e);
        }
      };
      worker.postMessage({
        show: source,
        active: activeFixtureIds(original),
        choices,
        adaptations: revision ?? adaptations,
        style: parts ? '' : score.value,
        sections: parts,
        music: analysis,
        suggest: ask,
      } satisfies Request);
    } catch (e) {
      failure(e);
    }
  }
  prepare.onclick = () => run(false);
  suggest.onclick = () => {
    if (asking) cancelSuggestion();
    else run(true);
  };
  function omitMode(id: string) {
    for (const [source, plan] of adaptations)
      if (plan.routes.some(r => r.to === id)) omitMode(source);
    adaptations.delete(id);
    if (!choices.has(id)) return;
    const fixture = (cad ?? original).fixtures.find((f) => f.id === id);
    omitted.set(id, (fixture?.name ?? id) + ' (' + choices.get(id) + ')');
    choices.delete(id);
    labels.delete(id);
    root.open = true;
  }
  function clearRequired() {
    for (const id of required.keys()) {
      choices.delete(id);
      labels.delete(id);
    }
    required.clear();
  }
  let reloadFixtures = false;
  return {
    adapt,
    invalidate: clear,
    get busy() {
      return !!request;
    },
    draft(): CadProductionDraft | undefined {
      if (request) throw Error('Wait for the current revision or suggestion before saving.');
      const manual = new Map([...choices].filter(([id]) => !required.has(id)));
      if (!manual.size && !score.value && !originalLooks.size) return;
      return {
        choices: manual,
        ...(adaptations.size ? { adaptations: structuredClone(adaptations) } : {}),
        style: parts ? '' : score.value,
        ...(parts && { sections: structuredClone(parts) }),
        originalLooks: new Set(originalLooks),
      };
    },
    // readCadReview verified this intent against the resolved drawing. Rebuild
    // labels on the next update so added fixtures use their reconciled IDs.
    // No previous approval, request or virtual playback survives a restore.
    restore(saved?: CadProductionDraft) {
      clear();
      adaptations.clear();
      choices.clear();
      labels.clear();
      required.clear();
      originalLooks.clear();
      omitted.clear();
      resetSections();
      score.value = saved?.style ?? '';
      brief.value = '';
      ai.open = false;
      find<HTMLDetailsElement>('originals').open = false;
      if (saved) {
        for (const [id, plan] of saved.adaptations ?? []) adaptations.set(id, structuredClone(plan));
        for (const [id, key] of saved.choices) choices.set(id, key);
        for (const id of saved.originalLooks) originalLooks.add(id);
        if (saved.sections) setSections(structuredClone(saved.sections));
        root.open = true;
      }
      reloadFixtures = true;
    },
    resetPairs(repaired?: number[], changedId?: string) {
      clear();
      clearRequired();
      // An unlinked unit can return later under the same fixture ID. Require
      // a new choice for that unit, while keeping unrelated manual work.
      if (repaired) {
        for (const row of repaired) omitMode(original.fixtures[row].id);
        if (changedId) omitMode(changedId);
      } else {
        for (const id of choices.keys()) omitMode(id);
      }
      renderPicks();
    },
    requireModes(modes: ReadonlyMap<string, string>) {
      if (modes.size === required.size && [...modes].every(([id, key]) => required.get(id) === key)) return;
      clear();
      clearRequired();
      for (const [id, key] of modes) {
        const fixture = original.fixtures.find((f) => f.id === id)!;
        const candidate = cadAlternatives(fixture, true).find((c) => c.key === key);
        if (!candidate) throw Error('Verify the new mode in Patch before using this drawing.');
        omitMode(id);
        required.set(id, key);
        choices.set(id, key);
        labels.set(id, candidate.label);
      }
      renderPicks();
      if (required.size) root.open = true;
    },
    selected,
    get review() {
      return review;
    },
    get transfers(): ReadonlyMap<string, CadAdaptation> { return adaptations; },
    editAim(source: string, index: number, to: string, point?: Omit<AimHold,'index'|'to'>, spareRate?:number|null) {
      const plan = adaptations.get(source);
      if (!plan || !cad || !review || !proposed || request) throw Error('Prepare the revision first.');
      const { holds = [], ...base } = plan;
      // The lens limit belongs to the extra fixture, never to a cue or
      // a different receiver. Revalidate every existing hold in the worker.
      if (spareRate !== undefined) {
        if(!point?.widths || !plan.spare || to!==spareId(source))throw Error('Review the spare and its width marks first.');
        const spare = {...plan.spare};
        if(spareRate === null)delete spare.zoomRate;
        else spare.zoomRate=spareRate;
        assertSpare(spare);
        base.spare=spare;
      }
      const targets = holds.filter(h => h.index !== index || h.to !== to);
      if (point) targets.push({index, to, x: point.x, depth: point.depth,
        ...(point.diameter === undefined ? {} : { diameter: point.diameter }),
        ...(point.path ? {path:point.path.map(k=>({...k}))} : {}),
        ...(point.widths ? {widths:point.widths.map(k=>({...k}))} : {})});
      const next = new Map(adaptations);
      next.set(source, targets.length ? {...base, holds: targets} : base);
      run(false, next);
    },
    get rehearsal() {
      return rehearsal;
    },
    get proposed() {
      return proposed;
    },
    get pending() {
      return !!request || (needsReview() && !review);
    },
    get hasManualProposal() {
      return !!(
        request ||
        score.value ||
        originalLooks.size ||
        [...choices.keys()].some((id) => !required.has(id))
      );
    },
    get hasChanges() {
      return !!review && !!(choices.size || review.changed.size > held.size ||
        (review.wall && changes.some(change => change.type === 'wall')));
    },
    update(enabled: boolean, source?: Show) {
      root.hidden = !enabled;
      const available = !!cad;
      const index = unit.selectedIndex;
      const previous = (cad ?? original).fixtures;
      cad = source;
      const current = (cad ?? original).fixtures;
      if (reloadFixtures) {
        initialized = true;
        reloadFixtures = false;
        listFixtures(choices.keys().next().value ?? '');
      } else if (
        initialized &&
        (previous.length !== current.length ||
          previous.some((f, i) => current[i].id !== f.id || current[i].name !== f.name))
      )
        listFixtures();
      else if (initialized && (available !== !!cad || previous[index]?.dmxChannel !== current[index]?.dmxChannel)) unitOptions();
      else refreshModes();
      renderOriginals();
      sectionButton.disabled = !cad || !!request;
      prepare.disabled = !cad || !!request || !needsReview() || !!review;
      suggest.disabled = !cad || (!!request && !asking);
      button('clear').hidden = !needsReview() && !omitted.size;
      if (!review) {
        find('badge').textContent = needsReview() ? 'Review pending' : 'Optional';
        status.textContent = !cad
          ? 'Resolve the drawing conflicts first.'
          : request
            ? 'Preparing a detached preview…'
            : needsReview()
              ? 'Prepare the revision to compare your changes.' +
                (originalLooks.size ? ' Keeping ' + originalLooks.size + (originalLooks.size === 1 ? ' original look.' : ' original looks.') : '')
              : 'Add a replacement or choose a new score. The original stays available for comparison.';
      }
    },
  };
}
