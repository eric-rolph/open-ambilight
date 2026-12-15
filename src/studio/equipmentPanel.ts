import { estimatedFit } from './prismPreview';
import { type Show, groups, validateShow } from './model';
import type { Moment } from './songScan';
import { buildPatch } from './patch';
import { isLauncher } from './audio';
import { dialog, open, download, esc, opts, clock, pad, icon } from './ui';
import { inventory } from './equipment';
import { productionBatch } from './productionModel';
import { filterRig, fixtureList, unitDetail, instructions, lensView, cueEditor, pal } from './equipmentView';
import { arcFallback, scanArc } from './arcMusic';
import { measureDemo } from './arcDemo';
import { NIGHTFALL_LENGTH } from './nightfall';
import { aiArc, composeArc } from './arcPlan';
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
  track: { buffer?: AudioBuffer; moments?: Moment[]; demo: boolean; bpm: number },
  score: boolean,
) {
  const rig = inventory(s.fixtures),
    patch = buildPatch(s.fixtures),
    surfaces = availableSurfaces(rig);
  const ids = s.cues.flatMap((c, i) => (c.arc?.locked ? [] : [i]));
  const fixtures = s.fixtures.slice();
  const pinned = new Set<number>();
  const usable = !!ids.length && !!rig.enabled.length;
  const sim = virtualKit(s);
  let chosen = Math.max(
    0,
    s.fixtures.findIndex((f) => f.id === selected),
  );
  let page = score ? 'score' : 'rig',
    busy = false;
  let source = track.moments?.some((m) => s.cues.some((c) => c.time === m.time))
    ? 'Phrase map + estimates'
    : s.cues.some((c) => c.live)
      ? 'Live readings + estimates'
      : 'Cue estimates';
  let meters = arcFallback(s, track.moments);
  let plan: Proposal[] | undefined, compiled: Compiled | undefined;
  const life = new AbortController(),
    signal = life.signal;
  let job: AbortController | undefined;
  const style = () => val('style') as ArcStyle;
  const kit = () => (['laser', 'fog', 'confetti'] as Sim[]).filter((k) => input(k).checked);
  const surface = () => (val('surface') as PixelKind) || undefined;
  const policy = (): Policies => ({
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
  <div id="eq-top"><nav aria-label="Production"><button id="eq-rig-tab">${icon('SlidersHorizontal', 15)}Equipment</button><button id="eq-score-tab">${icon('ChartSpline', 15)}Production score</button></nav><span>${rig.enabled.length} / ${fixtures.length} enabled · ${patch.universes.length} universes · ${+s.bpm.toFixed(2)} BPM</span></div>
  <div id="eq-rig" class="eq-grid"><div class="eq-card eq-select">
   <div class="eq-line"><input type="search" id="eq-find" placeholder="Search by number, name or mode" aria-label="Find fixtures"><select id="eq-group" aria-label="Fixture group">${opts({ '': 'All groups', ...groups }, '')}</select></div>
   <div class="eq-line"><small id="eq-found"></small><button id="eq-prev">Previous</button><button id="eq-next">Next</button></div>
   <div id="eq-list"></div></div>
   <div class="eq-card" id="eq-detail"></div></div>
  <div id="eq-score" hidden>
    <div class="eq-line eq-score-tools"><select id="eq-style" aria-label="Creative direction">${opts(arcStyles, 'festival')}</select><select id="eq-surface" aria-label="Pixel surface">${opts({ ...Object.fromEntries(surfaces.map((k) => [k, k === 'matrix' ? 'Matrix wall' : 'LED strips'])), '': 'No pixel feed' }, surfaces[0] ?? '')}</select>
     <button id="eq-draft" class="primary">${icon('Sparkles', 15)}Redraft</button><button id="eq-undo" class="box" disabled>Undo redraft</button><span id="eq-source"></span></div>
    <details id="eq-settings"><summary>Scoring options & AI brief</summary>
    <div class="eq-line eq-wrap"><strong>Apply to</strong>${check('lighting', 'Unlocked light arcs', true)}${check('pixels', 'Pixel tracks', !!surfaces.length, !surfaces.length)}${check('replace', 'Replace existing pixels', false, !surfaces.length)}${check('effects', 'Virtual FX', true)}${check('vectors', 'Design new vectors', !s.projection, !!s.projection)}</div>
    <div class="eq-line eq-wrap"><strong>Simulated equipment</strong>${check('laser', 'Laser', sim.includes('laser'))}${check('fog', 'Fog', sim.includes('fog'))}${check('confetti', 'Confetti', sim.includes('confetti'))}<small>Existing FX clips stay in place. No hardware output.</small></div>
    ${isLauncher() ? `<div class="eq-line"><input type="text" id="eq-brief" aria-label="AI direction" maxlength="760" placeholder="Describe the emotional arc and key moments"><button id="eq-model" class="box">Ask configured AI</button></div><small>Uses the current AI connection with cue summaries and equipment counts.</small>` : '<small>Hosted Studio scores locally using musical rules. Open the local launcher for a model-directed brief.</small>'}
    </details>
    <div class="eq-grid"><div class="eq-card eq-select"><div id="eq-graph" aria-label="Energy across the show"></div><div class="eq-line"><strong>Decisions</strong><small id="eq-total"></small><button id="eq-all">All</button><button id="eq-none">None</button></div><div id="eq-cues"></div></div>
    <div class="eq-card" id="eq-editor"></div></div>
  </div>
  <div class="eq-line eq-foot">${check('match', 'Match preview to patch', !!s.equipmentPreview)}<span id="eq-message" role="status"></span><button id="eq-export" class="box">Review JSON</button><button data-act="close">Cancel</button><button id="eq-save" class="primary">Apply</button></div></div>`,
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
  function renderPage() {
    el('rig').hidden = page !== 'rig';
    el('score').hidden = page !== 'score';
    for (const k of ['rig', 'score']) button(k + '-tab').setAttribute('aria-pressed', String(page === k));
    if (page === 'score' && !plan && !busy) draft();
    if (page === 'score' && plan) paintCue();
  }
  function showUnit(scroll = false) {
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
    el('detail').scrollTop = 0;
    if (chosen === -1) return;
    const rows = () => {
      el('channels').innerHTML = instructions(base, chosen, val('filter'));
    };
    rows();
    input('filter').oninput = rows;
    if (input('rpm')) {
      const keys = Object.keys(estimatedFit) as (keyof typeof estimatedFit)[];
      const updateFit = (restore = false) => {
        const f = { ...fixtures[chosen] };
        if (restore) {
          for (const key of keys) input(key).value = String(estimatedFit[key]);
          delete f.prismFit;
        } else {
          if (keys.some(key => !input(key).validity.valid)) {
            el('prism-status').textContent = 'Check values and limits';
            button('save').disabled = true;
            return;
          }
          const fit = {...estimatedFit, catalog: f.personality!.catalog!};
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
          message('Check the beam angle and transmission.', true);
          button('save').disabled = true;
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
  button('rig-tab').onclick = () => {
    page = 'rig';
    renderPage();
  };
  button('score-tab').onclick = () => {
    page = 'score';
    renderPage();
  };
  function review() {
    const base = { ...s, fixtures };
    const p = policy();
    compiled = undefined;
    button('save').disabled = button('export').disabled = true;
    try {
      if (plan) compiled = compileProduction(base, plan, p, kit());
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
      const changed = counts.some(Boolean) || n || p.match !== !!s.equipmentPreview;
      button('save').disabled = busy || !changed || !!el('detail').querySelector('.eq-prisms input:invalid');
      button('export').disabled = busy;
      button('save').textContent = plan ? 'Apply draft' : 'Apply';
      const summary = counts[0] + ' light · ' + counts[1] + ' pixel · ' + counts[2] + ' FX';
      el('total').textContent = summary;
      message(
        !patch.valid
          ? 'Patch needs review · ' + patch.errors[0]
          : conflicts
            ? conflicts + ' projected overlaps · Specialist review required'
            : plan
              ? summary + (n ? ' · ' + n + ' fittings' : '')
              : n
                ? n + ' optical changes'
                : 'Unmapped controls are preview only.',
        !patch.valid || !!conflicts,
      );
    } catch (e) {
      fail(e);
    }
  }
  function paintList(scroll = false) {
    if (!plan) return;
    const host = el('cues'),
      top = host.scrollTop;
    host.innerHTML = plan
      .map((d, i) => {
        const c = s.cues[i],
          change = compiled?.decisions[i];
        const colors = pal(s, d, i);
        return `<button data-eq-cue="${i}" aria-pressed="${index === i}" class="${d.use ? '' : 'muted'}">
      <b>${pad(i + 1)}</b><span>${esc(c.name)}<small>${clock(c.time, true)} · ${esc(change?.note || d.light.shape)}${pinned.has(i) ? ' · Pinned' : ''}</small></span>
      <span>${change?.effect ? esc(change.effect) : ''}${change?.pixels ? ' ▦' : ''}</span>
      <span class="eq-swatch">${colors.map((color) => `<i style="background:${esc(color)}"></i>`).join('')}</span>
      <b>${d.use ? d.light.level + '%' : '–'}</b></button>`;
      })
      .join('');
    host.scrollTop = top;
    const active = host.children[index] as HTMLElement;
    if (active && scroll) host.scrollTop = active.offsetTop - host.clientHeight * 0.38;
    el('graph').innerHTML = plan
      .map(
        (d, i) =>
          `<button data-eq-cue="${i}" aria-pressed="${i === index}" title="${esc(s.cues[i].name)} · ${meters[i].energy}% energy" style="--h:${Math.max(5, meters[i].energy)}%;--ink:${esc(pal(s, d, i)[1])}"></button>`,
      )
      .join('');
  }
  function paintCue(scroll = false) {
    if (!plan) return;
    const d = plan[index];
    const editor = el('editor');
    editor.innerHTML = cueEditor(s, index, rig, d, meters[index], kit());
    const vector = () => {
      el('vector').hidden =
        !!s.projection ||
        !input('vectors').checked ||
        d.effect !== 'laser' ||
        compiled?.decisions.findIndex((c) => c.effect === 'laser') !== index;
      el('accent').hidden = !d.effect;
    };
    vector();
    if (!s.cues[index].arc?.locked) {
      editor.insertAdjacentHTML(
        'beforeend',
        check('pin', 'Keep this row when redrafting', pinned.has(index)),
      );
      input('pin').onchange = () => {
        if (input('pin').checked) pinned.add(index);
        else pinned.delete(index);
        paintList();
      };
    }
    const protect = () => {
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
      d.effect = (val('effect') as Sim) || undefined;
      d.pattern = (val('pattern') as PixelPattern) || undefined;
      d.formation = val('formation') as Proposal['formation'];
      d.motif = val('motif') as Proposal['motif'];
      review();
      vector();
      paintList();
    };
    for (const key of ['use', 'palette', 'shape', 'effect', 'pattern', 'motif', 'formation'])
      input(key).onchange = edit;
    paintList(scroll);
  }
  const pick = (event: Event) => {
    const target = (event.target as Element).closest<HTMLElement>('[data-eq-cue]');
    if (target) {
      index = Number(target.dataset.eqCue);
      paintCue(true);
    }
  };
  el('cues').onclick = el('graph').onclick = pick;
  let previous: Proposal[] | undefined;
  button('undo').onclick = () => {
    if (!previous) return;
    plan = previous;
    previous = undefined;
    button('undo').disabled = true;
    review();
    paintCue();
  };
  function setBusy(on: boolean) {
    busy = on;
    for (const id of ['draft', 'all', 'none']) button(id).disabled = on || !usable;
    if (button('model')) button('model').disabled = on || !usable;
    button('undo').disabled = on || !previous;
    input('surface').disabled = on;
    input('style').disabled = on;
    el('settings').inert = on;
    el('editor').inert = on;
    el('source').textContent = source;
    review();
  }
  function draft(model?: Show, choices?: ReturnType<typeof productionBatch>['choices']) {
    if (!usable) {
      el('editor').textContent = 'Enable a fixture and unlock at least one Song arc cue.';
      return;
    }
    try {
      const target = ids.filter((i) => !pinned.has(i) && (!plan || plan[i].use));
      if (!target.length) throw Error('Include at least one unpinned row to redraft.');
      const scored = model ?? composeArc(s, meters, target, style());
      previous = plan;
      plan = directProduction(s, meters, scored, surface(), kit());
      if (choices) for (const [i, choice] of choices) Object.assign(plan[i], choice);
      if (previous) for (const [i, old] of previous.entries()) if (pinned.has(i) || !old.use) plan[i] = old;
      button('undo').disabled = !previous;
      if (!model) el('source').textContent = source;
      review();
      paintCue(true);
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
  if (button('model'))
    button('model').onclick = async () => {
      const brief = val('brief').trim();
      if (!brief) {
        message('Enter a creative brief.', true);
        return;
      }
      setBusy(true);
      job = new AbortController();
      try {
        const current = policy();
        const batch = productionBatch(
          rig,
          current.pixels ? surface() : undefined,
          current.effects ? kit() : [],
        );
        const target = ids.filter((i) => !pinned.has(i) && (plan?.[i].use ?? true));
        const result = await aiArc(
          s,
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
          fail(e);
        }
      }
    };
  button('export').onclick = () => {
    if (compiled)
      download('Production review.json', JSON.stringify(productionReview(compiled, meters, source), null, 2));
  };
  button('save').onclick = () => {
    if (!compiled || busy) return;
    try {
      save(compiled.show);
      dialog.close();
    } catch (e) {
      fail(e);
    }
  };
  showUnit(true);
  const buffer = track.buffer;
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
