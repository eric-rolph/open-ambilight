import { mountModeReview } from './cadModeReview';
import { mountCadMarkReview } from './cadMarkReview';
import { openSectionDesk } from './sectionDesk';
import type { Passage } from './sectionScore';
import { cadAlternatives, cadReplacements } from './cadReplacements';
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
import { esc } from './ui';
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
  <div id="mi-scoreboard" hidden>
    <div class="mi-title"><strong id="mi-decision"></strong><small>Choose a cue to compare its lighting</small></div>
    <div id="mi-ribbon" role="group" aria-label="Score by cue"></div>
    <small id="mi-proof"></small>
    <div id="mi-mark-impact" hidden></div>
  </div>
</details>`;

export const scoreChoice = `<div id="mi-look" hidden>
  <div class="mi-title"><label><input type="checkbox" id="mi-keep"> Keep original lighting for this cue</label><span id="mi-kept"></span></div>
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
  const modeReview = mountModeReview(find('mode-review'), (key) => {
    mode.value = key;
    mode.dispatchEvent(new Event('change'));
    mode.focus();
  });
  const sectionButton = button('sections');
  let parts: Passage[] | undefined;
  const keep = find<HTMLInputElement>('keep');
  const simulate = find<HTMLInputElement>('virtual');
  let rehearsal: Show | undefined;
  function updateRehearsal() {
    const available = !!review?.auditionIds.size && !!proposed;
    find('simulate').hidden = !available;
    if (!available) simulate.checked = false;
    rehearsal =
      available && simulate.checked
        ? virtualReplacements(activeFixtureIds(original), proposed!, review!.auditionIds)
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
  const choices = new Map<string, string>(),
    held = new Set<number>();
  // Remember operator decisions across fresh drafts by persistent cue ID.
  // A locked or unchanged cue can disappear from the changed set temporarily.
  const originalLooks = new Set<string>();
  const required = new Map<string, string>();
  const labels = new Map<string, string>();
  let changes: ProductionReview['changes'] = [];
  let review: ProductionReview | undefined, proposed: Show | undefined, cad: Show | undefined;
  let request: AbortController | undefined,
    initialized = false;
  let asking = false;
  const needsReview = () => !!(choices.size || score.value || request);
  function cancel() {
    request?.abort();
    request = undefined;
    asking = false;
    suggest.textContent = 'Suggest style';
    prepare.textContent = 'Prepare revision';
  }
  function clearReview() {
    held.clear();
    review = undefined;
    proposed = undefined;
    updateRehearsal();
    look.hidden = true;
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
  function refreshModes() {
    find('mode-review').hidden = !cad;
    if (cad && initialized) modeReview.update(cad, unit.value, choices, mode.value, required.has(unit.value));
  }
  function unitOptions() {
    const f = (cad ?? original).fixtures[unit.selectedIndex];
    const alternatives = f ? cadAlternatives(f) : [];
    mode.replaceChildren(
      new Option(alternatives.length ? 'Choose a compatible mode' : 'No matching factory mode', ''),
      ...alternatives.map((a) => new Option(a.label, a.key)),
    );
    mode.disabled = required.has(f?.id) || !alternatives.length;
    add.disabled = true;
    add.textContent = required.has(f?.id)
      ? 'From drawing'
      : choices.has(f?.id)
        ? 'Change replacement'
        : 'Add replacement';
    refreshModes();
  }
  function renderPicks() {
    const items: HTMLElement[] = [];
    for (const f of (cad ?? original).fixtures) {
      if (!choices.has(f.id)) continue;
      const li = document.createElement('li');
      li.innerHTML =
        '<span><b>' + esc(f.name) + '</b> · ' + esc(unitTitle(f)) + ' → ' + esc(labels.get(f.id)) + '</span>';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove replacement for ' + f.name);
      remove.onclick = () => {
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
    unitOptions();
  }
  function listFixtures() {
    const selected = unit.value;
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
    add.disabled = !mode.value || choices.get(unit.value) === mode.value;
    refreshModes();
  };
  add.onclick = () => {
    if (!unit.value || !mode.value || required.has(unit.value)) return;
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
  score.onchange = () => {
    if (score.value !== 'sections') resetSections();
    changed();
  };
  sectionButton.onclick = () => {
    if (!cad || request) return;
    const source = cad;
    try {
      const equipment = cadReplacements(source, choices);
      const base = virtualReplacements(activeFixtureIds(original), equipment, new Set(choices.keys()));
      openSectionDesk({
        base,
        parts,
        map: music(),
        index: 0,
        brief: brief.value,
        cad: true,
        current: () => !signal.aborted && source === cad && !request && !!host.closest('dialog')?.open,
        stage(selection) {
          parts = selection;
          let option = score.querySelector<HTMLOptionElement>('option[value="sections"]');
          if (!option) score.add((option = new Option('', 'sections')));
          option.textContent = 'Custom · ' + parts.length + ' sections';
          score.value = 'sections';
          sectionButton.textContent = 'Edit sections';
          changed();
        },
      });
    } catch (e) {
      error(e);
    }
  };
  button('clear').onclick = () => {
    for (const id of choices.keys())
      if (!required.has(id)) {
        choices.delete(id);
        labels.delete(id);
      }
    originalLooks.clear();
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
      (n === 1 ? ' cue rescored' : ' cues rescored');
    find('badge').textContent = label;
    status.className = 'mi-verified';
    status.textContent =
      label + ' · ' + review.channels.toLocaleString() + ' slots in ' + review.universes + ' universes';
    find('scoreboard').hidden = false;
    find('decision').textContent = review.summary || 'Existing score retained';
    find('proof').textContent =
      review.tracking.carried +
      ' tracking instructions carried · ' +
      review.retained.length +
      ' cues with protected programming · ' +
      held.size +
      ' original looks selected' +
      (retargeted
        ? ' · Updated pickup colors in ' + retargeted + (retargeted === 1 ? ' earlier cue' : ' earlier cues')
        : '');
    ribbon.replaceChildren(
      ...proposed.cues.map((cue, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        const n = callNumber(cue, i);
        const state = held.has(i)
          ? 'Original lighting'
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

  function selected(index?: number) {
    look.hidden = true;
    if (!review) return;
    ribbon.querySelector('[aria-current]')?.removeAttribute('aria-current');
    if (index === undefined) return;
    ribbon.children[index]?.setAttribute('aria-current', 'true');
    if (!review.changed.has(index)) return;
    look.hidden = false;
    keep.checked = held.has(index);
    const retained = review.retained.find((r) => r.index === index);
    find('kept').textContent = retained?.fields
      ? retained.fields + ' protected fields retained'
      : 'Timing retained';
    const edits = changes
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
    keep.onchange = () => {
      if (!review) return;
      if (keep.checked) held.add(index);
      else held.delete(index);
      try {
        proposed = chooseProductionCues(review, held);
        const id = review.show.cues[index].id;
        if (keep.checked) originalLooks.add(id);
        else originalLooks.delete(id);
        renderDecision();
        refresh();
      } catch (e) {
        if (keep.checked) held.delete(index);
        else held.add(index);
        keep.checked = held.has(index);
        error(e);
      }
    };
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
  function run(ask: boolean) {
    if (!cad || request) return;
    const direction = brief.value.trim();
    if (ask && !direction) {
      brief.focus();
      find('reply').textContent = 'Describe the lighting you want.';
      return;
    }
    if (!ask) clear();
    else find('reply').textContent = 'Requesting a style…';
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
            if (score.value !== style) clearReview();
            resetSections();
            score.value = style;
            find('reply').textContent =
              'Suggested ' + styles[style] + '. Adjust the style or prepare the revision.';
          } else {
            const next = data.review;
            for (const i of next.changed) {
              if (originalLooks.has(next.show.cues[i].id)) held.add(i);
            }
            proposed = chooseProductionCues(next, held);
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
        style: parts ? '' : score.value,
        sections: parts,
        music: music(),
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
  return {
    invalidate: clear,
    resetPairs() {
      clear();
      choices.clear();
      labels.clear();
      required.clear();
      renderPicks();
    },
    requireModes(modes: ReadonlyMap<string, string>) {
      if (modes.size === required.size && [...modes].every(([id, key]) => required.get(id) === key)) return;
      clear();
      for (const id of required.keys()) {
        choices.delete(id);
        labels.delete(id);
      }
      required.clear();
      for (const [id, key] of modes) {
        const fixture = original.fixtures.find((f) => f.id === id)!;
        const candidate = cadAlternatives(fixture, true).find((c) => c.key === key);
        if (!candidate) throw Error('Verify the new mode in Patch before using this drawing.');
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
      return !!review && !!(choices.size || review.changed.size > held.size);
    },
    update(enabled: boolean, source?: Show) {
      root.hidden = !enabled;
      const index = unit.selectedIndex;
      const previous = (cad ?? original).fixtures;
      cad = source;
      const current = (cad ?? original).fixtures;
      if (
        initialized &&
        (previous.length !== current.length ||
          previous.some((f, i) => current[i].id !== f.id || current[i].name !== f.name))
      )
        listFixtures();
      else if (initialized && previous[index]?.dmxChannel !== current[index]?.dmxChannel) unitOptions();
      else refreshModes();
      sectionButton.disabled = !cad || !!request;
      prepare.disabled = !cad || !!request || !(choices.size || score.value) || !!review;
      suggest.disabled = !cad || (!!request && !asking);
      button('clear').hidden = !needsReview() && !originalLooks.size;
      if (!review) {
        find('badge').textContent = needsReview() ? 'Review pending' : 'Optional';
        status.textContent = !cad
          ? 'Resolve the drawing conflicts first.'
          : request
            ? 'Preparing a detached preview…'
            : needsReview()
              ? 'Prepare the revision to compare your changes.' +
                (originalLooks.size ? ' Keeping ' + originalLooks.size + ' original looks.' : '')
              : 'Add a replacement or choose a new score. The original stays available for comparison.';
      }
    },
  };
}
