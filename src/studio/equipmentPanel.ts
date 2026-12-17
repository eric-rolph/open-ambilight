import { estimatedFit } from './prismPreview';
import { mountBladeEditor } from './bladeEditor';
import { mountPhotometry } from './photometryEditor';
import { type Show, groups, validateShow, cueAt } from './model';
import type { Moment } from './songScan';
import { buildPatch } from './patch';
import { isLauncher } from './audio';
import { dialog, open, download, esc, opts, clock, icon } from './ui';
import { inventory } from './equipment';
import { scoreImpact } from './scoreImpact';
import { callLabel } from './callNumbers';
import { productionBatch } from './productionModel';
import { filterRig, fixtureList, unitDetail, instructions, lensView, cueEditor, pal } from './equipmentView';
import { arcFallback, scanArc } from './arcMusic';
import { measureDemo } from './arcDemo';
import { NIGHTFALL_LENGTH } from './nightfall';
import { productionWords } from './productionWords';
import { connectionLabel } from './modelConnection';
import { productionNotes, refineDirection } from './productionNotes';
import { productionStory } from './productionStory';
import { learnDirection } from './productionTaste';
import { productionPreview } from './productionPreview';
import { opticalInventory } from './productionOptics';
import {
  frameScreen,
  chapters,
  scopeNames,
  treatments,
  directStory,
  draftTargets,
  importDirection,
  exportDirection,
  type Scope,
  type Treatment,
} from './productionDirection';
import { aiArc } from './arcPlan';
import { arcStyles, type ArcStyle } from './arcDesign';
import type { ArcPalette, ArcShape } from './arcLook';
import type { PixelKind, PixelPattern } from './pixelLook';
import {
  virtualKit,
  availableSurfaces,
  directProduction,
  compileProduction,
  productionReview,
  type Compiled,
  type Proposal,
  type Sim,
  type Policies,
} from './productionScore';
import { projectionConflicts } from './projection';
import './equipmentPanel.css';

const el = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#eq-' + id)!;
const input = (id: string) => el<HTMLInputElement>(id);
const button = (id: string) => el<HTMLButtonElement>(id);
const val = (id: string) => input(id).value;
const check = (id: string, label: string, on: boolean, disabled = false) =>
  `<label class="eq-check"><input id="eq-${id}" type="checkbox" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}>${label}</label>`;
export function openEquipment(
  s: Show,
  index: number,
  selected: string,
  save: (show: Show) => void,
  track: {
    music?: import('./outputPanel').TraceMusic;
    listen?: () => AudioBuffer | undefined;
    recording?: boolean;
    buffer?: AudioBuffer;
    moments?: Moment[];
    demo: boolean;
    bpm: number;
  },
  score: boolean | 'review',
  studio?: Show,
  editLayer?: (cue: number, layer: number, time: number) => void,
) {
  const rig = inventory(s.fixtures),
    patch = buildPatch(s.fixtures),
    surfaces = availableSurfaces(rig);
  const ids = s.cues.flatMap((c, i) => (c.arc?.locked ? [] : [i]));
  const fixtures = s.fixtures.slice();
  const pinned = new Set<number>();
  const usable = !!ids.length && !!rig.enabled.length;
  const sim = virtualKit(s);
  const lenses = opticalInventory(s);
  const examples = new Map<number, { before: Proposal; after: Proposal }>();
  let chosen = Math.max(
    0,
    s.fixtures.findIndex((f) => f.id === selected),
  );
  let page = score === 'review' ? 'impact' : score ? 'score' : 'rig',
    busy = false;
  let source = track.moments?.some((m) => s.cues.some((c) => c.time === m.time))
    ? 'Phrase map + estimates'
    : s.cues.some((c) => c.live)
      ? 'Live readings + estimates'
      : 'Cue estimates';
  let meters = arcFallback(s, track.moments);
  if (track.recording && track.moments?.length) source = 'Nightfall map + estimates';
  let story = productionStory(s, meters);
  let preview: ReturnType<typeof productionPreview> | undefined;
  let plan: Proposal[] | undefined, compiled: Compiled | undefined;
  const life = new AbortController(),
    signal = life.signal;
  let job: AbortController | undefined;
  const style = () => val('style') as ArcStyle;
  const kit = () => (['laser', 'fog', 'confetti'] as Sim[]).filter((k) => input(k).checked);
  const surface = () => (val('surface') as PixelKind) || undefined;
  const policy = (): Policies => ({
    optics: input('optics').checked,
    lighting: input('lighting').checked,
    pixels: input('pixels').checked,
    replacePixels: input('replace').checked,
    effects: input('effects').checked,
    projection: input('vectors').checked,
    match: input('match').checked,
  });
  const message = (t: string, error = false) => {
    el('message').textContent = t;
    el('message').classList.toggle('warn', error);
  };
  const fail = (e: unknown) => {
    if (!signal.aborted) message(e instanceof Error ? e.message : 'Review the changes.', true);
  };
  open(
    'Equipment & score',
    `<div id="eq">
  <div id="eq-top"><nav aria-label="Production"><button id="eq-rig-tab">${icon('SlidersHorizontal', 15)}Equipment</button><button id="eq-score-tab">${icon('ChartSpline', 15)}Production score</button><button id="eq-impact-tab">${icon('Activity', 15)}Rig fit</button></nav><span>${rig.enabled.length} / ${fixtures.length} enabled · ${patch.universes.length} ${patch.universes.length === 1 ? 'universe' : 'universes'} · ${+s.bpm.toFixed(2)} BPM</span></div>
  <div id="eq-rig" class="eq-grid"><div class="eq-card eq-select">
   <div class="eq-line"><input type="search" id="eq-find" placeholder="Search by number, name or mode" aria-label="Find fixtures"><select id="eq-group" aria-label="Fixture group">${opts({ '': 'All groups', ...groups }, '')}</select></div>
   <div class="eq-line"><small id="eq-found"></small><button id="eq-prev">Previous</button><button id="eq-next">Next</button></div>
   <div id="eq-list"></div></div>
   <div class="eq-card" id="eq-detail"></div></div>
  <div id="eq-impact" hidden></div>
  <div id="eq-score" hidden>
    <div class="eq-line eq-score-tools"><select id="eq-scope" aria-label="Redraft scope">${opts(scopeNames, 'song')}</select><select id="eq-style" aria-label="Creative direction">${opts(arcStyles, 'festival')}</select><select id="eq-treatment" aria-label="Arrangement">${opts(treatments, 'build')}</select><select id="eq-surface" aria-label="Pixel surface">${opts({ ...Object.fromEntries(surfaces.map((k) => [k, k === 'matrix' ? 'Matrix wall' : 'LED strips'])), '': 'No pixel feed' }, surfaces[0] ?? '')}</select>
     <button id="eq-draft" class="primary">${icon('Sparkles', 15)}Redraft</button><button id="eq-learn" title="Use your pinned changes as examples for musically similar cues" class="box" disabled>Learn from edits</button><button class="box" id="eq-artists" disabled>${icon('SlidersHorizontal',14)}Artist profiles</button><button id="eq-undo" class="box" disabled>Undo redraft</button><button id="eq-stop" class="box" hidden>Cancel AI</button><span id="eq-source"></span></div>
    <div id="eq-direction" class="eq-line"><input type="text" id="eq-brief" aria-label="Production direction" maxlength="760" placeholder="Impacts glacier strike. Impacts wall facets ember 45%." autocomplete="off"><button id="eq-words" class="box" title="Make specific edits in the current scope without a model">Edit by text</button>${isLauncher() ? `<button id="eq-model" class="primary" title="${esc(connectionLabel())}">Ask configured AI</button>` : ''}
    <button id="eq-options" class="box" aria-label="Show direction examples" aria-expanded="false" title="Direction examples">?</button></div>
    <div id="eq-examples" hidden>Try a precise edit. Choose an example, then press Edit by text.<div class="eq-line eq-wrap">${['Impacts glacier strike. Pullbacks motion 5.', 'Cue ' + (index + 1) + ' gold level 80.', ...(surfaces.length ? ['Impacts wall facets ember 45%.'] : []), ...(lenses.fan ? ['Impacts optical fan.'] : [])].map((x) => `<button class="box" data-example>${esc(x)}</button>`).join('')}</div>
    <small>Cue numbers in text commands refer to row numbers. Target song sections, impacts, pullbacks or reprises. Edit by text uses exact local commands. ${isLauncher() ? `For a free-form brief, Ask configured AI sends your words, musical summaries and equipment counts to ${esc(connectionLabel())}.` : 'Use the local launcher for free-form AI direction.'}</small></div>
    <details id="eq-settings"><summary>Scoring options & portable direction</summary>
    <div class="eq-line eq-wrap"><strong>Apply to</strong>${check('lighting', 'Unlocked light arcs', true)}${check('optics', 'Tracked optics', !!lenses.clear, !lenses.clear)}${check('pixels', 'Pixel tracks', !!surfaces.length, !surfaces.length)}${check('replace', 'Replace existing pixels', false, !surfaces.length)}${check('effects', 'Virtual FX', true)}${check('vectors', 'Design new vectors', !s.projection, !!s.projection)}</div>
    <div class="eq-line eq-wrap"><strong>Simulated equipment</strong>${check('laser', 'Laser', sim.includes('laser'))}${check('fog', 'Fog', sim.includes('fog'))}${check('confetti', 'Confetti', sim.includes('confetti'))}<small>Existing FX clips stay in place. No hardware output.</small></div>
    <small>${isLauncher() ? `AI connection · ${esc(connectionLabel())}. The selected model receives your brief, musical summaries and equipment counts.` : 'Browser scoring and example learning run locally. Use the Studio launcher for free-form AI briefs.'}</small>
    <div class="eq-line eq-wrap"><button class="box" id="eq-carry">Save direction</button><button class="box" id="eq-load">Load direction</button><input type="file" id="eq-file" accept=".json" hidden><small>Transfer the draft between rigs with matching cue times. Loading respects scope, pins and locks.</small></div>
    </details>
    <div class="eq-grid"><div class="eq-card eq-select"><div id="eq-graph" aria-label="Energy across the show"></div><div class="eq-line"><small id="eq-total"></small><button id="eq-all">All</button><button id="eq-none">None</button></div><div id="eq-cues"></div></div>
    <div class="eq-card" id="eq-stage"><div id="eq-preview"></div><div id="eq-story"></div><details id="eq-notes" hidden><summary id="eq-notes-label"></summary><div id="eq-issues"></div><button id="eq-refine" class="box">Refine draft</button><small>Only adjust included cues in scope. Keep original clips and pinned edits.</small></details></div>
    <div class="eq-card" id="eq-editor"></div></div>
  </div>
  <div class="eq-line eq-foot">${check('match', 'Match preview to patch', !!s.equipmentPreview)}<span id="eq-message" role="status"></span><button id="eq-check" hidden>Review</button><button id="eq-export" class="box">Review JSON</button><button data-act="close">Cancel</button><button id="eq-save" class="primary">Apply</button>
    <div id="eq-confirm" class="eq-line" hidden>
      <button type="button" id="eq-keep" class="primary">Return to score</button>
      <button type="button" id="eq-discard" class="box">Discard score edits &amp; apply</button>
    </div></div></div>`,
  );
  dialog.classList.add('equipment-panel');
  dialog.addEventListener(
    'close',
    () => {
      life.abort();
      job?.abort();
    },
    { once: true },
  );
  let impact: ReturnType<typeof scoreImpact> | undefined;
  let sampleTime: number | undefined, returnTime: number | undefined;
  function inspectImpact() {
    if (page !== 'impact') return;
    if (!compiled) return impact?.clear();
    preview ??= productionPreview(el('preview'), s, track, signal);
    preview.update(compiled.show, index, meters[index], plan?.[index].peak ?? s.cues[index].time, meters);
    impact ??= scoreImpact(el('impact'), unit => {
      returnTime = impact?.position();
      chosen = unit;
      input('find').value = input('group').value = '';
      page = 'rig';
      showUnit(true);
      renderPage();
      el('detail').scrollIntoView({ block: 'nearest' });
      el('detail').tabIndex = -1;
      el('detail').focus({ preventScroll: true });
    }, signal);
    const original = plan ? s : studio ?? s;
    const baseline = plan && studio ? 'Director' : 'Studio';
    const name = plan ? 'Proposed score' : studio ? 'Director draft' : 'Current show';
    const source = track.recording ? 'Nightfall measured' : track.buffer ? 'Local PCM' : 'Cue summary';
    const clean = !plan && !studio && !busy && !invalidFit() &&
      fixtures.every((f, i) => f === s.fixtures[i]) && policy().match === !!s.equipmentPreview;
    impact.update({
      edit: clean && editLayer ? (layer, time) => {
        try {
          editLayer(index, layer, time);
          dialog.close();
        } catch (e) { fail(e); }
      } : undefined,
      original, current: compiled.show, index, preview, source, name, baseline, time: sampleTime,
      onCue: i => {
        index = i;
        sampleTime = undefined;
        inspectImpact();
      },
    });
    sampleTime = undefined;
  }
  function renderPage() {
    el('rig').hidden = page !== 'rig';
    el('score').hidden = page !== 'score';
    el('impact').hidden = page !== 'impact';
    input('match').closest('label')!.hidden = page === 'impact';
    review();
    if (page !== 'score') button('check').hidden = true;
    for (const k of ['rig', 'score', 'impact']) button(k + '-tab').setAttribute('aria-pressed', String(page === k));
    if (page === 'score') preview ??= productionPreview(el('preview'), s, track, signal);
    else preview?.pause();
    if (page === 'score' && !plan && !busy) draft();
    if (page === 'score' && plan) paintCue(true);
    if (page === 'impact') inspectImpact();
  }
  function invalidFit() {
    return !!el('detail').querySelector('.eq-prisms input:invalid, [data-invalid]') ||
      (!!input('accessory')?.value.trim() && (!input('angle').validity.valid ||
        !input('gain').validity.valid || !Number.isFinite(input('gain').valueAsNumber)));
  }
  function showUnit(scroll = false) {
    const hadInvalidFit = invalidFit();
    const list = filterRig(s, val('find'), val('group'));
    if (!list.includes(chosen)) chosen = list[0] ?? -1;
    const offset = Math.max(0, Math.floor(list.indexOf(chosen) / 100) * 100);
    el('found').textContent = list.length
      ? offset + 1 + '–' + Math.min(list.length, offset + 100) + ' of ' + list.length
      : '0 matching';
    button('prev').disabled = offset === 0;
    button('next').disabled = offset + 100 >= list.length;
    button('prev').onclick = () => {
      chosen = list[offset - 100];
      showUnit(true);
    };
    button('next').onclick = () => {
      chosen = list[offset + 100];
      showUnit(true);
    };
    const host = el('list'),
      top = host.scrollTop;
    host.innerHTML = fixtureList(s, list, chosen);
    host.scrollTop = top;
    const active = host.querySelector<HTMLElement>('[aria-pressed=true]');
    if (scroll && active) host.scrollTop = active.offsetTop - host.offsetTop;
    const base = { ...s, fixtures };
    el('detail').innerHTML = unitDetail(base, chosen, patch);
    if (hadInvalidFit) review();
    el('detail').scrollTop = 0;
    if (chosen === -1) return;
    const rows = () => {
      el('channels').innerHTML = instructions(base, chosen, val('filter'), input('sample')?.value);
    };
    rows();
    input('filter').oninput = rows;
    if (input('sample')) input('sample').oninput = rows;
    mountPhotometry(el('detail'), fixtures, chosen, review);
    mountBladeEditor(el('detail'), base, fixtures[chosen], index, (fit, invalid) => {
      if (!invalid) {
        const unit = { ...fixtures[chosen] };
        if (fit) unit.bladeFit = fit;
        else delete unit.bladeFit;
        fixtures[chosen] = unit;
      }
      review();
    });
    if (input('rpm')) {
      const keys = Object.keys(estimatedFit) as (keyof typeof estimatedFit)[];
      const updateFit = (restore = false) => {
        const f = { ...fixtures[chosen] };
        if (restore) {
          for (const key of keys) input(key).value = String(estimatedFit[key]);
          delete f.prismFit;
        } else {
          if (keys.some((key) => !input(key).validity.valid)) {
            el('prism-status').textContent = 'Check values and limits';
            review();
            return;
          }
          const fit = { ...estimatedFit, catalog: f.personality!.catalog! };
          for (const key of keys) fit[key] = input(key).valueAsNumber;
          f.prismFit = fit;
        }
        el('prism-status').textContent = restore ? 'Estimated values' : 'Custom values';
        fixtures[chosen] = f;
        review();
      };
      for (const key of keys) input(key).oninput = () => updateFit();
      button('estimate').onclick = () => updateFit(true);
    }
    if (input('accessory')) {
      el('lens-view').innerHTML = lensView(fixtures[chosen]);
      const update = () => {
        const f = { ...fixtures[chosen] },
          name = val('accessory').trim();
        const angle = input('angle').valueAsNumber,
          t = input('gain').valueAsNumber;
        if (!name) delete f.accessory;
        else if (!input('gain').validity.valid || !Number.isFinite(t) || !input('angle').validity.valid) {
          review();
          return;
        } else f.accessory = { name, transmission: t / 100, ...(Number.isFinite(angle) ? { angle } : {}) };
        fixtures[chosen] = f;
        el('lens-view').innerHTML = lensView(f);
        review();
      };
      for (const key of ['accessory', 'angle', 'gain']) input(key).oninput = update;
    }
  }
  el('list').onclick = (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-eq-unit]');
    if (b) {
      chosen = Number(b.dataset.eqUnit);
      showUnit();
    }
  };
  input('find').oninput = input('group').onchange = () => showUnit(true);
  function changePage(next: string) {
    page = next;
    renderPage();
    dialog.scrollTop = 0;
  }
  button('impact-tab').onclick = () => {
    if (page === 'impact') return;
    if (page === 'score' && plan && preview) {
      sampleTime = preview.position();
      index = cueAt(s.cues, sampleTime);
    }
    changePage('impact');
  };
  button('rig-tab').onclick = () => {
    if (page === 'impact') returnTime = impact?.position();
    if (page === 'score') returnTime = undefined;
    changePage('rig');
  };
  button('score-tab').onclick = () => {
    if (page === 'score') return;
    const time = page === 'impact' ? impact?.position() : returnTime;
    returnTime = undefined;
    changePage('score');
    if (time !== undefined && plan) preview?.seek(time);
  };
  function review() {
    el('confirm').hidden = true;
    button('save').hidden = page === 'impact';
    const base = { ...s, fixtures };
    const p = policy();
    compiled = undefined;
    button('save').disabled = button('export').disabled = true;
    try {
      // Equipment-only saves must not commit the score generated on another tab.
      if (plan && page !== 'rig') compiled = compileProduction(base, plan, p, kit());
      else {
        if (p.match) base.equipmentPreview = true;
        else delete base.equipmentPreview;
        compiled = {
          show: validateShow(base),
          decisions: s.cues.map(() => ({ light: false, pixels: false, note: 'Current show' })),
        };
      }
      const changes = compiled.decisions;
      const counts = [
        changes.filter((c) => c.light).length,
        changes.filter((c) => c.pixels).length,
        changes.filter((c) => c.effect).length,
      ];
      const n = fixtures.filter((f, i) => f !== s.fixtures[i]).length;
      const conflicts = compiled.show.projection ? projectionConflicts(compiled.show.projection).length : 0;
      const moved = changes.reduce((sum, c) => sum + (c.optics?.applied ?? 0), 0);
      const changed = moved || counts.some(Boolean) || n || p.match !== !!s.equipmentPreview;
      const invalid = invalidFit();
      button('save').disabled = busy || !changed || invalid;
      button('export').disabled = busy || invalid;
      button('save').textContent = page === 'rig'
        ? studio ? 'Keep Director + equipment' : plan ? 'Apply equipment only' : 'Apply equipment'
        : n ? 'Apply draft + equipment' : 'Apply draft';
      const summary = counts[0] + ' light · ' + counts[1] + ' pixel · ' + counts[2] + ' FX';
      el('total').textContent = summary;
      message(
        invalid ? 'Check the selected fixture’s optical settings in Equipment.'
        : !patch.valid
          ? 'Patch needs review · ' + patch.errors[0]
          : conflicts
            ? conflicts + ' projected overlaps · Specialist review required'
            : page === 'rig' && plan
              ? 'Saving here discards the unsaved score edits. Use Production score to apply both.'
            : page === 'impact' && !plan
              ? 'Review only · Current layers and their mapped controls'
            : plan
              ? summary + (moved ? ' · ' + moved + ' optical moves' : '') + (n ? ' · ' + n + ' fittings' : '')
              : n
                ? n + (n === 1 ? ' optical change' : ' optical changes')
                : 'Unmapped controls are preview only.',
        invalid || !patch.valid || !!conflicts || (page === 'rig' && !!plan),
      );
    } catch (e) {
      fail(e);
    }
  }
  function learnStatus() {
    const count = [...examples.keys()].filter((i) => plan?.[i].use && pinned.has(i)).length;
    button('artists').disabled = busy || !plan || !compiled;
    button('learn').disabled = busy || !count;
    button('learn').textContent = 'Learn from edits' + (count ? ' · ' + count : '');
  }
  function explain() {
    if (!plan || page !== 'score') return;
    const d = plan[index],
      b = story[index],
      c = s.cues[index],
      row = compiled?.decisions[index];
    const a = b.anchor;
    const previousLevel = compiled?.show.cues[index - 1]?.arc?.level ?? 100;
    const delta = (compiled?.show.cues[index]?.arc?.level ?? 100) - previousLevel;
    const current = compiled?.show.cues[index];
    const status = c.arc?.locked ? 'Locked' : !d.use ? 'Original' : (d.origin ?? 'Score');
    const selected = story.flatMap((v, i) => (v.role === 'impact' ? [i] : []));
    const suggested = selected.filter((i) => i > index)[0] ?? selected[0];
    const reason = status === 'Original' || status === 'Locked' ? 'Original programming retained.' : d.reason;
    const examplesReady = [...examples.keys()].some((i) => pinned.has(i) && plan?.[i].use);
    el('story').innerHTML =
      `<div class="eq-line eq-wrap"><strong>${chapters[b.role]}</strong><span>${status}</span>
    ${index && current ? `<small>${delta > 0 ? '+' : ''}${delta} level points</small>` : ''}
    ${a === undefined ? '' : `<button data-eq-cue="${a}">Theme · ${callLabel(s.cues[a], a)}</button>`}
    ${suggested !== undefined && suggested !== index ? `<button data-eq-cue="${suggested}">Next impact · ${callLabel(s.cues[suggested], suggested)}</button>` : ''}</div>
    <p>${esc(reason)}</p>
    ${!examplesReady ? '<small>Adjust a color, level or optic, then use Learn from edits to carry it into similar cues.</small>' : pinned.has(index) && examples.has(index) ? '<small>This edit is pinned. Learn from edits can apply it to similar cues in the selected scope.</small>' : ''}
    ${d.adaptation ? `<small class="warn">${esc(d.adaptation)}</small>` : ''}
    ${c.videoCall ? `<small>Video call · ${esc(c.videoCall.deck)} / ${esc(c.videoCall.label)} · Review only</small>` : ''}`;
    const label = el('optical-note');
    if (label) {
      const notes = [
        row?.optics?.detail ??
          (!lenses.clear
            ? 'No verified wheel slots on this rig.'
            : !policy().optics
              ? 'Optical scoring disabled.'
              : ''),
        !policy().lighting ? 'Light arcs disabled.' : '',
        row?.note.trim(),
        d.effect && !policy().effects ? 'Virtual FX disabled.' : '',
        d.pattern && !policy().pixels ? 'Pixel scoring disabled.' : '',
      ].filter(Boolean);
      label.textContent = notes.join(' · ');
      label.hidden = !notes.length;
    }
    preview?.update(compiled?.show, index, meters[index], d.peak, meters);
    learnStatus();
    showNotes();
  }
  function paintList(scroll = false) {
    explain();
    if (!plan) return;
    const host = el('cues'),
      top = host.scrollTop;
    host.innerHTML = plan
      .map((d, i) => {
        const c = s.cues[i],
          change = compiled?.decisions[i];
        const actual = compiled?.show ?? s;
        const colors = pal(actual, i);
        const level = actual.cues[i].arc?.level ?? 100;
        const row = c.callNumber === undefined ? '' : 'Row ' + (i + 1) + ' · ';
        return `<button data-eq-cue="${i}" aria-pressed="${index === i}" class="${d.use ? '' : 'muted'}">
      <b>${callLabel(c, i)}</b><span>${esc(c.name)}<small>${row}${clock(c.time, true)} · ${esc(change?.note || chapters[story[i].role])}${pinned.has(i) ? ' · Pinned' : ''}</small></span>
      <span>${change?.effect ? esc(change.effect) : ''}${change?.pixels ? ' ▦' : ''}</span>
      <span class="eq-swatch">${colors.map((color) => `<i style="background:${esc(color)}"></i>`).join('')}</span>
      <b>${level}%</b></button>`;
      })
      .join('');
    host.scrollTop = top;
    const active = host.children[index] as HTMLElement;
    if (active && scroll) host.scrollTop = active.offsetTop - host.clientHeight * 0.38;
    el('graph').innerHTML = plan
      .map(
        (d, i) =>
          `<button data-eq-cue="${i}" aria-pressed="${i === index}" title="${esc(s.cues[i].name)} · ${meters[i].energy}% energy" style="--h:${Math.max(5, meters[i].energy)}%;--ink:${esc(pal(compiled?.show ?? s, i)[1])}"></button>`,
      )
      .join('');
  }
  function paintCue(scroll = false) {
    if (!plan) return;
    const d = plan[index];
    const editor = el('editor');
    editor.innerHTML = cueEditor(s, index, rig, d, meters[index], kit(), lenses);
    if (button('review-fit')) button('review-fit').onclick = () => {
      button('impact-tab').click();
      input('impact-cue')?.focus();
    };
    const vector = () => {
      el('vector').hidden =
        !!s.projection ||
        !input('vectors').checked ||
        d.effect !== 'laser' ||
        compiled?.decisions.findIndex((c) => c.effect === 'laser') !== index;
      el('accent').hidden = !d.effect;
      el('backing-row').hidden = !d.pattern || !d.surface;
    };
    vector();
    if (!s.cues[index].arc?.locked) {
      editor.insertAdjacentHTML(
        'beforeend',
        check('pin', 'Keep this row when redrafting', pinned.has(index)),
      );
      input('pin').onchange = () => {
        if (input('pin').checked) pinned.add(index);
        else {
          pinned.delete(index);
          examples.delete(index);
        }
        learnStatus();
        paintList();
      };
    }
    const protect = () => {
      if (!examples.has(index)) examples.set(index, { before: structuredClone(d), after: d });
      else examples.get(index)!.after = d;
      d.origin = 'Edited';
      pinned.add(index);
      if (input('pin')) input('pin').checked = true;
    };
    for (const k of ['level', 'motion', 'width'] as const)
      input(k).oninput = () => {
        protect();
        d.light[k] = Number(val(k));
        input(k).nextElementSibling!.textContent = val(k) + '%';
        review();
        paintList();
      };
    const edit = () => {
      protect();
      d.use = input('use').checked;
      d.light.palette = val('palette') as ArcPalette;
      d.light.shape = val('shape') as ArcShape;
      const effect = (val('effect') as Sim) || undefined;
      // A new effect takes its design from the current look. Preserve an existing
      // clip's independent light settings while editing pixels, timing or optics.
      if (effect !== d.effect) delete d.effectLight;
      d.effect = effect;
      d.pattern = (val('pattern') as PixelPattern) || undefined;
      d.backing = val('backing') as Proposal['backing'];
      d.formation = val('formation') as Proposal['formation'];
      d.motif = val('motif') as Proposal['motif'];
      d.optic = val('optic') as Proposal['optic'];
      review();
      vector();
      paintList();
    };
    input('pixel-level').onchange = () => {
      const field = input('pixel-level');
      if (!field.validity.valid || !Number.isInteger(field.valueAsNumber)) {
        field.value = String(d.pixelLevel ?? d.light.level);
        message('Choose a whole pixel level from 0 to 100.', true);
        return;
      }
      protect();
      d.pixelLevel = field.valueAsNumber;
      review();
      paintList();
    };
    input('offset').onchange = () => {
      const offset = input('offset');
      if (!offset.validity.valid || !Number.isFinite(offset.valueAsNumber)) {
        offset.value = String(+(d.peak - s.cues[index].time).toFixed(4));
        message('Choose a time inside this cue.', true);
        return;
      }
      protect();
      d.peak = s.cues[index].time + offset.valueAsNumber;
      review();
      paintList();
    };
    for (const key of [
      'backing',
      'optic',
      'use',
      'palette',
      'shape',
      'effect',
      'pattern',
      'motif',
      'formation',
    ])
      input(key).onchange = edit;
    paintList(scroll);
  }
  const pick = (event: Event) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-eq-cue]');
    if (target) {
      el('stage').scrollTop = 0;
      el('editor').scrollTop = 0;
      index = Number(target.dataset.eqCue);
      paintCue(true);
    }
  };
  el('story').onclick = el('cues').onclick = el('graph').onclick = pick;
  const targets = () => draftTargets(s, story, pinned, plan, val('scope') as Scope, index);
  const notes = () =>
    compiled && plan ? productionNotes(s, compiled, plan, story, targets(), policy()) : [];
  function showNotes() {
    const issues = notes(),
      fixes = issues.filter((n) => n.fix).length;
    el('notes').hidden = !issues.length;
    button('check').hidden = page !== 'score' || !issues.length;
    button('check').textContent = 'Review · ' + issues.length;
    button('check').title = issues[0]?.reason ?? '';
    el('notes-label').textContent = 'Review · ' + issues.length + ' production notes';
    el('issues').innerHTML = issues
      .map(
        (n) =>
          `<button data-eq-cue="${n.index}">${callLabel(s.cues[n.index], n.index)} · ${esc(n.reason)}${n.fix === 'dim' ? ' → Lower lead-in to ' + n.level + '%' : n.fix === 'thin' ? ' → Skip added FX' : ''}</button>`,
      )
      .join('');
    button('refine').disabled = busy || !fixes;
    button('refine').textContent = fixes ? 'Refine draft · ' + fixes + ' edits' : 'No edits in scope';
  }
  button('check').onclick = () => {
    el<HTMLDetailsElement>('notes').open = true;
    el('notes').scrollIntoView({ block: 'center' });
  };
  input('scope').onchange = showNotes;
  el('issues').onclick = pick;
  button('refine').onclick = () => {
    if (!plan || busy) return;
    const edits = notes().filter((n) => n.fix);
    if (!edits.length) return;
    index = edits[0].index;
    propose(refineDirection(plan, edits));
    notifyDraft('Refined ' + edits.length + ' decisions. Use Undo redraft to compare.');
  };
  let previous: Proposal[] | undefined;
  function notifyDraft(text: string) {
    if (compiled && !el('message').classList.contains('warn')) message(text);
  }
  // The automatic first pass isn't an operator edit. Protect later changes,
  // including text and model edits, scope exclusions, and manual pins.
  const scoreState = () => JSON.stringify([plan, { ...policy(), match: undefined }, kit(), [...pinned]]);
  let initialScore: string | undefined;
  function propose(rows: Proposal[]) {
    previous = plan ? structuredClone(plan) : undefined;
    plan = rows;
    initialScore ??= scoreState();
    button('undo').disabled = !previous;
    el('stage').scrollTop = 0;
    review();
    paintCue(true);
  }
  button('artists').onclick = async () => {
    if (!plan || busy || !compiled) return;
    const stamp = scoreState();
    const current = () => button('artists').isConnected && !busy && scoreState() === stamp;
    try {
      preview?.pause();
      const { openArtistDesk } = await import('./artistDesk');
      if (!current()) return;
      openArtistDesk({
        show: { ...s, fixtures }, rows:plan, story, meters, scope:(el('scope') as HTMLSelectElement).selectedOptions[0].text,
        targets:targets(), policy:policy(), kit:kit(), music:track.music,
        pins:[...examples].filter(([i])=>pinned.has(i) && plan![i].use),
        use(rows, count) {
          if (!current()) throw Error('The score changed. Reopen Artist profiles to compare again.');
          propose(rows);
          notifyDraft('Artist preferences · ' + count + ' cues updated. Review the draft before applying.');
        },
      });
    } catch (e) { fail(e); }
  };
  button('learn').onclick = () => {
    if (!plan || busy) return;
    try {
      const sources = new Map([...examples].filter(([i]) => plan?.[i].use && pinned.has(i)));
      const result = learnDirection(sources, plan, story, meters, targets(), s);
      if (!result.changed)
        throw Error(
          'No close matches in scope. Edit a color, level, movement, pattern or optic and try Whole song.',
        );
      propose(result.rows);
      notifyDraft(
        'Learned from your edits · ' + result.changed + ' cues updated. Review the draft before applying.',
      );
    } catch (e) {
      fail(e);
    }
  };
  button('carry').onclick = () => {
    if (plan) download('Creative direction.json', JSON.stringify(exportDirection(s, plan), null, 2));
  };
  button('load').onclick = () => input('file').click();
  input('file').onchange = async () => {
    const file = input('file').files?.[0];
    input('file').value = '';
    if (!file || !plan || busy) return;
    setBusy(true);
    try {
      if (file.size > 2_000_000) throw Error('Choose a direction file under 2 MB.');
      const text = await file.text();
      if (signal.aborted) return;
      const rows = importDirection(text, s, plan, targets(), surface(), kit());
      const loaded = rows.filter((r, i) => r !== plan?.[i]);
      setBusy(false);
      propose(rows);
      notifyDraft(
        loaded.length +
          ' cues loaded · ' +
          loaded.filter((r) => r.adaptation).length +
          ' adapted to this rig',
      );
    } catch (e) {
      if (!signal.aborted) {
        setBusy(false);
        fail(e);
      }
    }
  };
  button('undo').onclick = () => {
    if (!previous) return;
    plan = previous.map((row, i) => (pinned.has(i) && plan?.[i] ? plan[i] : row));
    for (const d of plan) {
      if (d.effect && !kit().includes(d.effect)) d.effect = undefined;
      if (d.surface !== surface()) {
        d.surface = surface();
        d.pattern = d.surface ? (d.pattern ?? 'silk') : undefined;
      }
    }
    el('source').textContent = source;
    previous = undefined;
    button('undo').disabled = true;
    el('stage').scrollTop = 0;
    review();
    paintCue();
  };
  function setBusy(on: boolean) {
    busy = on;
    for (const id of ['draft', 'all', 'none', 'load', 'carry']) button(id).disabled = on || !usable;
    el('direction').inert = el('notes').inert = on;
    el('examples').inert = on;
    button('words').disabled = on || !usable;
    if (button('model')) button('model').disabled = on || !usable;
    if (button('stop')) button('stop').hidden = !job || !on;
    button('undo').disabled = on || !previous;
    input('surface').disabled = on;
    input('style').disabled = input('scope').disabled = input('treatment').disabled = on;
    el('cues').inert = el('graph').inert = el('story').inert = on;
    learnStatus();
    el('settings').inert = on;
    el('editor').inert = on;
    button('check').disabled = on;
    el('rig').inert = on && !!plan;
    button('rig-tab').disabled = on && !!plan;
    button('impact-tab').disabled = on && !!plan;
    if (on) preview?.pause();
    el('source').textContent = source;
    review();
  }
  function draft(model?: Show, choices?: ReturnType<typeof productionBatch>['choices']) {
    if (!usable) {
      el('editor').textContent = 'Enable a fixture and unlock at least one Song arc cue.';
      return;
    }
    try {
      const target = targets();
      if (!target.length) throw Error('Include at least one unpinned row to redraft.');
      if (model && choices && plan) {
        const scored = directProduction(s, meters, model, surface(), kit());
        const rows = plan.slice(),
          p = policy();
        for (const i of target) {
          const choice = choices.get(i);
          if (!choice) throw Error('Incomplete model response. The draft is unchanged.');
          const d = { ...scored[i], ...choice, origin: 'AI' as const };
          const keep = plan[i];
          if (!p.lighting) d.light = keep.light;
          if (!p.pixels)
            Object.assign(d, { pattern: keep.pattern, pixelLevel: keep.pixelLevel, backing: keep.backing });
          else if (d.surface) frameScreen(d, story[i]);
          if (!p.optics) d.optic = keep.optic;
          if (!p.effects)
            Object.assign(d, {
              effect: keep.effect,
              motif: keep.motif,
              formation: keep.formation,
              peak: keep.peak,
            });
          rows[i] = d;
        }
        propose(rows);
      } else {
        el('source').textContent = source;
        propose(
          directStory(
            s,
            meters,
            story,
            target,
            style(),
            val('treatment') as Treatment,
            surface(),
            kit(),
            lenses,
            plan,
          ),
        );
      }
    } catch (e) {
      fail(e);
    }
  }
  button('draft').onclick = () => draft();
  for (const id of ['all', 'none'])
    button(id).onclick = () => {
      plan?.forEach((d, i) => (d.use = id === 'all' && !s.cues[i].arc?.locked));
      review();
      paintCue();
    };
  input('surface').onchange = () => {
    const target = surface();
    if (plan)
      for (const d of plan) {
        d.surface = target;
        d.pattern = target ? (d.pattern ?? 'silk') : undefined;
      }
    input('pixels').checked = !!target;
    review();
    paintCue();
  };
  for (const k of [
    'lighting',
    'optics',
    'pixels',
    'replace',
    'effects',
    'vectors',
    'match',
    'laser',
    'fog',
    'confetti',
  ])
    input(k).onchange = () => {
      if (plan) for (const d of plan) if (d.effect && !kit().includes(d.effect)) d.effect = undefined;
      review();
      paintCue();
    };
  button('options').onclick = () => {
    const panel = el('examples');
    panel.hidden = !panel.hidden;
    button('options').setAttribute('aria-expanded', String(!panel.hidden));
  };
  el('examples').onclick = (event) => {
    const example = (event.target as Element).closest('[data-example]');
    if (example) {
      input('brief').value = example.textContent ?? '';
      button('options').click();
      input('brief').focus();
    }
  };
  button('words').onclick = () => {
    if (!plan || busy) return;
    try {
      const result = productionWords(s, plan, story, targets(), val('brief'), policy());
      index = result.first;
      propose(result.rows);
      notifyDraft('Text direction · ' + result.changed + ' cues updated. Review before applying.');
    } catch (e) {
      fail(e);
    }
  };
  input('brief').onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      button('words').click();
    }
  };
  button('stop').onclick = () => job?.abort();
  if (button('model'))
    button('model').onclick = async () => {
      const brief = val('brief').trim();
      if (!brief) {
        message('Enter a creative brief.', true);
        return;
      }
      job = new AbortController();
      setBusy(true);
      try {
        const current = policy();
        const batch = productionBatch(
          rig,
          current.pixels ? surface() : undefined,
          current.effects ? kit() : [],
          { story, optics: current.optics ? lenses : {}, reviewed: plan },
        );
        const target = targets();
        const context = plan
          ? {
              ...s,
              cues: s.cues.map((c, i) =>
                plan?.[i]?.use && !c.arc?.locked ? { ...c, arc: plan[i].light } : c,
              ),
            }
          : s;
        const result = await aiArc(
          context,
          meters,
          target,
          style(),
          brief,
          job.signal,
          (n, m) => {
            message('Scoring part ' + n + ' of ' + m);
          },
          batch,
        );
        if (signal.aborted) return;
        setBusy(false);
        draft(result.show, batch.choices);
        review();
        paintCue();
        el('source').textContent = result.title || 'AI proposal';
        el('source').title = result.story;
      } catch (e) {
        if (!signal.aborted) {
          setBusy(false);
          if (job?.signal.aborted) message('AI redraft canceled. Your draft is unchanged.');
          else fail(e);
        }
      } finally {
        job = undefined;
      }
    };
  button('export').onclick = () => {
    if (compiled)
      download(
        'Production review.json',
        JSON.stringify(
          {
            ...productionReview(compiled, meters, source),
            story,
            notes: page === 'rig' ? [] : notes().map(({ index, ...n }) => ({ cue: index + 1, ...n })),
            scoring: page === 'rig' || !plan ? undefined : policy(),
            view: page === 'rig' ? 'equipment' : plan ? 'proposal' : studio ? 'director' : 'current',
            adaptations: page === 'rig' ? undefined : plan?.flatMap((d, i) =>
              d.adaptation ? [{ cue: i + 1, reason: d.adaptation }] : [],
            ),
          },
          null,
          2,
        ),
      );
  };
  button('keep').onclick = () => {
    button('score-tab').click();
    button('score-tab').focus();
  };
  button('discard').onclick = () => {
    if (page === 'rig' && !el('confirm').hidden) commitReview();
  };
  button('save').onclick = () => {
    if (page === 'rig' && plan && scoreState() !== initialScore) {
      button('save').hidden = true;
      el('confirm').hidden = false;
      message(studio ? 'Keep the Director draft and equipment, but lose the score edits?' :
        'Apply equipment and lose the score edits? Return to Production score to save both.', true);
      button('keep').focus();
      return;
    }
    commitReview();
  };
  function commitReview() {
    if (!compiled || busy || page === 'impact' || button('save').disabled) return;
    try {
      save(compiled.show);
      dialog.close();
    } catch (e) {
      fail(e);
    }
  }
  showUnit(true);
  const buffer =
    track.recording && !s.cues.some((c) => c.live) && track.moments?.length ? undefined : track.buffer;
  const demo =
    track.demo && !buffer && Math.abs(s.duration - NIGHTFALL_LENGTH) < 0.001 && !s.cues.some((c) => c.live);
  if (buffer || demo) {
    setBusy(true);
    const progress = (fraction: number) => {
      if (!signal.aborted) el('source').textContent = 'Analyzing audio · ' + Math.round(100 * fraction) + '%';
    };
    (buffer ? scanArc(buffer, s, signal, progress) : measureDemo(s, track.bpm, signal, progress))
      .then((rows) => {
        if (signal.aborted) return;
        meters = rows;
        story = productionStory(s, meters);
        source = 'Measured audio';
        setBusy(false);
        renderPage();
      })
      .catch((e) => {
        if (!signal.aborted) {
          setBusy(false);
          renderPage();
          fail(e);
        }
      });
  } else setBusy(false);
  renderPage();
}
