import './revision.css';
import { isLauncher } from './audio';
import { suggestRevision } from './creativeEdit';
import { guardProgram } from './programming';
import { attributes } from './library';
import { sameFrame } from './framing';
import {
  type Cue,
  type Fixture,
  type Layer,
  type Colors,
  effects,
  moves,
  blends,
  signals,
  patterns,
  groups,
} from './model';
import { dialog, open, opts, esc, icon, field, clock } from './ui';
import {
  parseRevision,
  layerFrames,
  framingChanges,
  validateRevision,
  targets,
  reviseCues,
  section,
  type Scope,
  type Revision,
} from './revision';
import { isHousePath } from './aerial';
import { visibleColors } from './arcColor';

const samples = [
  ['Glacial fan', 'Ice, blue and violet. Opening fan, 5° beams, travel 85%.'],
  ['Gold on kick', 'Amber and gold, pulse on kick, level 85%, fade 0.3s.'],
  ['Pull back', '30% dimmer, half speed, hold focus.'],
  ['Iris reveal', 'Iris 100%, frost 0%, fade 1.2s.'],
  ['Diffuse wash', 'Frost 70%, zoom 30, fade 2s.'],
  ['Portrait cut', 'Frame portrait, blade top 18%, frame rotate -8°, fade 1.5s.'],
  ['Tilt wall', 'Crimson and red, tilt curtain, tilt wave, phase 70%.'],
];
const caption: Record<keyof Revision, string> = {
  colors: 'Palette',
  movement: 'Path',
  effect: 'Effect',
  signal: 'Audio',
  blend: 'Blend',
  level: 'Intensity',
  speed: 'Speed',
  travel: 'Travel',
  phase: 'Phase',
  spread: 'Spread',
  amount: 'Audio amount',
  zoom: 'Zoom',
  focusDistance: 'Lens focus',
  iris: 'Iris diameter',
  frost: 'Frost diffusion',
  gobo: 'Gobo',
  framing: 'Framing blades',
  fade: 'Cue fade',
  levelFactor: 'Intensity',
  speedFactor: 'Speed',
};
const labels: Record<string, Record<string, string>> = {
  movement: moves,
  effect: effects,
  signal: signals,
  blend: blends,
  gobo: patterns,
};
function display(prop: keyof Revision, value: unknown) {
  if (value === undefined) return 'Inherit';
  if (prop === 'colors')
    return `<span class="rev-swatches">${(value as Colors).map((c) => `<i style="background:${esc(c)}" title="${esc(c)}"></i>`).join('')}</span>`;
  if (typeof value === 'number') {
    if (prop === 'zoom') return +value.toFixed(1) + '°';
    if (prop === 'speed') return +value.toFixed(2) + '×';
    if (prop === 'fade') return +value.toFixed(2) + ' s';
    return Math.round(value * 100) + '%';
  }
  return esc(labels[prop]?.[String(value)] ?? String(value));
}

export function reviewEdits(
  cues: Cue[],
  fixtures: Fixture[],
  start: number,
  initial: number,
  audition: (c?: Cue) => void,
  accept: (cues: Cue[], idx: number, layer: number, author: 'assistant'|'operator') => void,
) {
  const here = cues[start];
  const launcher = isLauncher();
  const seen = new Set([section(here)]);
  const sections: Record<string, string> = {};
  cues.forEach((c, i) => {
    const value = section(c);
    if (!seen.has(value)) sections['section-' + i] = 'Section · ' + value;
    seen.add(value);
  });
  const scopeCues = {
    current: 'This cue',
    repeat: 'Same section · ' + section(here),
    forward: 'From here on',
    all: 'Entire show',
    ...sections,
  };
  const scopeLayers = {
    current: 'Selected layer',
    name: 'Matching layer names',
    lead: 'Lead layer',
    all: 'All layers',
    ...groups,
  };
  const picker = (id: string, label: string, choices: Record<string, string>, key: string) =>
    field(label, `<select id="${id}" aria-label="${label}">${opts(choices, key)}</select>`);
  open(
    'Refine lighting',
    `
  <div class="rev-cue"><small>${clock(here.time)} · ${start + 1} / ${cues.length}</small><strong>${esc(here.name)}</strong></div>
  ${picker('rev-layer', 'Reference layer', Object.fromEntries(here.layers.map((l, i) => [i, l.name + ' · ' + (l.mask ? 'Selection' : l.target === 'all' ? 'All' : groups[l.target])])), String(initial))}
  <div class="pair">${picker('rev-time', 'Cues', scopeCues, 'current')}${picker('rev-which', 'Layers', scopeLayers, 'current')}</div>
  <div id="rev-count"></div>
  ${launcher ? picker('rev-source', 'Interpret with', { local: 'AI · Selected connection', browser: 'Quick commands · offline' }, 'local') : '<small>Quick commands · processed in this browser</small>'}
  <textarea id="rev-prompt" aria-label="Lighting changes" rows="3" maxlength="900" placeholder="Teal and amber. 20% brighter, half speed, 6° beams."></textarea>
  <div class="rev-chips">${samples.map(([name], i) => `<button type="button" data-example="${i}">${name}</button>`).join('')}</div>
  <button class="box" id="rev-build">${icon('Sparkles')} Review changes</button>
  <div id="rev-error" role="alert" hidden></div>
  <div id="rev-include" hidden></div>
  <div id="rev-result" hidden></div>
  <div class="rev-end"><button id="rev-cancel">Cancel</button><button class="primary" id="rev-apply" disabled>${icon('Check')}Apply</button></div>
 `,
  );
  dialog.classList.add('revision');
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#rev-' + id)!;
  const val = (id: string) => $<HTMLSelectElement>(id).value;
  const box = $<HTMLTextAreaElement>('prompt');
  const result = $('result');
  const apply = $<HTMLButtonElement>('apply');
  const generate = $<HTMLButtonElement>('build');
  const error = $('error');
  const count = $('count');
  let proposal: Cue[] | undefined;
  let controller: AbortController | undefined;
  let accepted = false;
  let provider = false;
  const pick = () =>
    targets(cues, start, +val('layer'), { cues: val('time'), layers: val('which') } as Scope);
  const report = (msg: string) => {
    error.textContent = msg;
    error.hidden = !msg;
  };
  function refresh() {
    controller?.abort();
    controller = undefined;
    proposal = undefined;
    apply.disabled = true;
    result.hidden = true;
    result.replaceChildren();
    $('include').hidden = true;
    report('');
    audition();
    const rows = pick(),
      n = new Set(rows.map((r) => r.cueIndex)).size;
    count.textContent = n
      ? `${n} cue${n === 1 ? '' : 's'} · ${rows.length} layer${rows.length === 1 ? '' : 's'}`
      : 'No matching layers. Change the scope.';
    generate.disabled = !n;
    generate.innerHTML = icon('Sparkles') + ' Review changes';
  }
  function offer(edit: Revision, rows: ReturnType<typeof pick>) {
    const fields = $('include');
    fields.hidden = false;
    fields.innerHTML =
      '<div class="rev-label">Keep these changes</div><div class="rev-choices">' +
      (Object.keys(edit) as (keyof Revision)[])
        .map((key) => `<label><input type="checkbox" value="${key}" checked>${caption[key]}</label>`)
        .join('') +
      '</div>';
    fields.onchange = () => {
      const selected = Object.fromEntries(
        Array.from(fields.querySelectorAll<HTMLInputElement>('input:checked'), (c) => [
          c.value,
          edit[c.value as keyof Revision],
        ]),
      );
      result.hidden = true;
      proposal = undefined;
      apply.disabled = true;
      report('');
      audition();
      if (Object.keys(selected).length) review(selected, rows, false);
    };
    review(edit, rows, true);
  }
  function review(edit: Revision, rows: ReturnType<typeof pick>, scroll: boolean) {
    let proposed: Cue[];
    try {
      proposed = reviseCues(cues, rows, edit, fixtures);
      if (provider) guardProgram({cues, fixtures}, {cues:proposed});
    } catch (e) {
      report(e instanceof Error ? e.message : 'Check the selected layers.');
      return;
    }
    const affected = Array.from(new Set(rows.map((r) => r.cueIndex)));
    let current = affected.includes(start) ? start : affected[0];
    proposal = proposed;
    let after = true;
    const entries = Object.keys(edit).map((k) =>
      k === 'speedFactor' ? 'speed' : k === 'levelFactor' ? 'level' : k,
    ) as (keyof Revision)[];
    const diff = (i: number, j: number) => {
      const before = cues[i],
        next = proposed[i];
      const get = (c: Cue, k: keyof Revision) => {
        if (k === 'fade') return c.fade;
        if (k === 'colors') return visibleColors(c, c.layers[j]);
        return c.layers[j][k as keyof Layer];
      };
      const kept = !before.layers[j].keepColor && next.layers[j].keepColor;
      const source = kept
        ? '<div><span>Color</span><b>Follow arc</b><span>→</span><b>Keep color</b></div>'
        : '';
      const fields = entries
        .map((k) => {
          if (k === 'framing')
            return framingChanges(before.layers[j].framing, next.layers[j].framing)
              .map(
                (row) =>
                  `<div><span>${row.label}</span><b>${row.before}</b><span>→</span><b>${row.after}</b></div>`,
              )
              .join('');
          const a = get(before, k),
            b = get(next, k);
          if (
            (k === 'iris' || k === 'frost') &&
            before.layers[j].choreography?.keys.some((key) => key[k] !== undefined)
          )
            return `<div><span>${caption[k]}</span><b>Motion curve</b><span>→</span><b>${display(k, b)}</b></div>`;
          if (JSON.stringify(a) === JSON.stringify(b)) return '';
          return `<div><span>${caption[k]}</span><b>${display(k, a)}</b><span>→</span><b>${display(k, b)}</b></div>`;
        })
        .join('');
      const oldLayer = before.layers[j],
        newLayer = next.layers[j];
      const detachBeam =
        oldLayer.links?.beam &&
        attributes.beam.some((k) =>
          k === 'framing' ? !sameFrame(oldLayer.framing, newLayer.framing) : oldLayer[k] !== newLayer[k],
        );
      return (
        source +
        fields +
        (detachBeam ? '<div><span>Beam palette</span><b>Linked</b><span>→</span><b>Detached</b></div>' : '')
      );
    };
    const edits = rows
      .map(({ cueIndex: i, layerIndex: j }) => ({ i, j, markup: diff(i, j) }))
      .filter((x) => x.markup);
    if (!edits.length) {
      report('These controls already match. Try another look.');
      proposal = undefined;
      return;
    }
    const changedCues = Array.from(new Set(edits.map((e) => e.i)));
    if (!changedCues.includes(current)) current = changedCues[0];
    result.innerHTML = `<div class="rev-label">Stage comparison</div>
     <div class="rev-toggle"><button id="rev-before">Original</button><button id="rev-after">Proposed</button></div>
     <select id="rev-cue" aria-label="Audition cue">${opts(Object.fromEntries(changedCues.map((i) => [i, i + 1 + ' · ' + cues[i].name])), current)}</select>
     <div id="rev-diff"></div>${isHousePath(edit.movement) ? '<small>House paths steer the preview. DMX holds the stored focus.</small>' : ''}
     ${
       (edit.iris !== undefined || edit.frost !== undefined) &&
       edits.some(({ i, j }) =>
         cues[i].layers[j].choreography?.keys.some(
           (k) =>
             (edit.iris !== undefined && k.iris !== undefined) ||
             (edit.frost !== undefined && k.frost !== undefined),
         ),
       )
         ? '<small>Applying a fixed value replaces that control’s curve. All other lanes stay intact.</small>'
         : ''
     }
     <small>Apply updates ${changedCues.length} cue${changedCues.length === 1 ? '' : 's'}. Undo restores the original.</small>`;
    const preview = () => {
      $('before').setAttribute('aria-pressed', String(!after));
      $('after').setAttribute('aria-pressed', String(after));
      $('diff').innerHTML = edits
        .filter((e) => e.i === current)
        .map((e) => `<h4>${esc(cues[e.i].layers[e.j].name)}</h4>${e.markup}`)
        .join('');
      audition(after ? proposed[current] : cues[current]);
    };
    $('before').onclick = () => {
      after = false;
      preview();
    };
    $('after').onclick = () => {
      after = true;
      preview();
    };
    $('cue').onchange = () => {
      current = +val('cue');
      preview();
    };
    result.hidden = false;
    apply.disabled = false;
    preview();
    if (scroll) dialog.scrollTop = dialog.scrollHeight;
  }
  generate.onclick = async () => {
    refresh();
    const prompt = box.value.trim(),
      rows = pick();
    if (!prompt || !rows.length)
      return report('Choose layers and enter a change or try one of the examples.');
    const first = rows.find((r) => r.cueIndex === start) ?? rows[0];
    const cue = cues[first.cueIndex],
      reference = cue.layers[first.layerIndex],
      layer = {
        ...reference,
        colors: visibleColors(cue, reference),
        framing: layerFrames(fixtures)(reference) ?? undefined,
      };
    const task = (controller = new AbortController());
    generate.disabled = true;
    generate.textContent = 'Preparing changes…';
    const local = launcher && val('source') === 'local';
    try {
      const candidate = local
        ? await suggestRevision(prompt, { cue, layer, count: rows.length }, task.signal)
        : parseRevision(prompt, layer);
      if (task.signal.aborted || !dialog.open) return;
      provider = local;
      offer(validateRevision(candidate), rows);
    } catch (e) {
      if (!task.signal.aborted)
        report(
          (e instanceof Error ? e.message : 'Could not interpret the request.') +
            (local ? ' Try Quick commands for an offline edit.' : ''),
        );
    } finally {
      if (!task.signal.aborted) {
        generate.disabled = false;
        generate.innerHTML = icon('Sparkles') + ' Review changes';
      }
    }
  };
  dialog.querySelectorAll<HTMLButtonElement>('[data-example]').forEach(
    (b) =>
      (b.onclick = () => {
        box.value = samples[Number(b.dataset.example)][1];
        refresh();
        box.focus();
      }),
  );
  box.oninput = refresh;
  box.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) generate.click();
  };
  for (const key of ['which', 'time', 'layer', ...(launcher ? ['source'] : [])])
    $(key).onchange = () => {
      if (key === 'time' && val('time').startsWith('section-') && val('which') === 'current')
        $<HTMLSelectElement>('which').value = 'lead';
      if (key === 'time' && val('time') !== 'current' && val('which') === 'current')
        $<HTMLSelectElement>('which').value = 'name';
      if (key === 'which' && val('which') === 'current') $<HTMLSelectElement>('time').value = 'current';
      refresh();
    };
  $('cancel').onclick = () => dialog.close();
  apply.onclick = () => {
    if (!proposal) return;
    try {
      accepted = true;
      const rows = pick();
      const preferred = rows.find((r) => r.cueIndex === +val('cue')) ?? rows[0];
      audition();
      accept(proposal, preferred.cueIndex, preferred.layerIndex, provider ? 'assistant' : 'operator');
      dialog.close();
    } catch (e) {
      accepted = false;
      report(e instanceof Error ? e.message : 'Could not apply changes.');
    }
  };
  dialog.addEventListener(
    'close',
    () => {
      controller?.abort();
      if (!accepted) audition();
    },
    { once: true },
  );
  refresh();
  box.focus();
}
