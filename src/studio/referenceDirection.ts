import {
  brightest,
  colorSequence,
  directColors,
  selectedLooks,
  type ColorRow,
  type Recipe,
} from './referenceColor';
import { dropMotion } from './referenceMotion';
import { musicEvent } from './referenceTiming';
import type { Placement } from './referenceScore';
import { directReference, interpret, type Design } from './referenceDirector';
import { styles, type Study, type StudyFrame } from './referenceScore';
import { esc, pad } from './ui';
import type { Colors } from './model';

type Controls = {
  local: boolean;
  study: () => Study;
  place: () => Placement;
  beat: () => number;
  chosen: () => number;
  act: (id: string, fn: () => void, event?: string) => void;
  run: (fn: (job: AbortSignal) => Promise<void>) => Promise<void>;
  status: (text: string, warn?: boolean) => void;
  tryOffer: (frames?: StudyFrame[], focus?: number) => void;
  accept: (frames: StudyFrame[], first: number, rehearse?: number[]) => void;
  audition: (
    frames: StudyFrame[],
    indices: number[],
    job: AbortSignal,
  ) => Promise<{ j: number; before: number; after: number }[]>;
};
const fmt = (n: number) => String(+n.toFixed(3));
const describe = (d: Design) =>
  [
    styles[d.style],
    fmt(d.gain) + '×',
    fmt(d.zoom) + '°',
    Math.round(100 * d.travel) + '%',
    fmt(d.fade) + ' s',
  ].join(' · ');
const field = (id: string) => document.getElementById('rf-' + id) as HTMLInputElement;
const button = (id: string) => document.getElementById('rf-' + id) as HTMLButtonElement;
const ramp = (colors: Colors) =>
  'linear-gradient(90deg,' +
  colors.map((c, i) => c + ' ' + (100 * i) / 3 + '% ' + (100 * (i + 1)) / 3 + '%').join(',') +
  ')';
const paletteLabels = ['Body', 'Contrast', 'Accent'];

export function directionControls({
  local,
  study,
  place,
  beat,
  chosen,
  act,
  run,
  status,
  accept,
  audition,
  tryOffer,
}: Controls) {
  let color = false;
  let scoringDrops = false;
  const expressive = () => color || scoringDrops;
  const first = field('first'),
    last = field('last'),
    list = field('suggestions');
  const proposal = new Map<number, StudyFrame>();
  let count = 0;
  function resetAudition() {
    field('audition').hidden = !proposal.size;
    field('lead-option').hidden = color;
    field('verdict').classList.remove('rf-warn');
    field('verdict').textContent = expressive()
      ? 'Compare with the recording. Your selections stay checked.'
      : 'Audition selects closer matches to the recording.';
    for (const badge of list.querySelectorAll('[data-audition]')) badge.remove();
  }
  function clear() {
    scoringDrops = false;
    proposal.clear();
    tryOffer();
    list.replaceChildren();
    resetAudition();
    button('accept').disabled = true;
  }
  function selectMode(colors: boolean) {
    color = colors;
    field('motion-tools').hidden = colors;
    field('color-tools').hidden = !colors;
    button('motion-mode').setAttribute('aria-pressed', String(!color));
    button('color-mode').setAttribute('aria-pressed', String(color));
    clear();
    if (count) scope();
  }
  const recipe = () => field('recipe').value as Recipe;
  const swatches = () => paletteLabels.map((_, i) => field('custom-' + i).value) as Colors;
  function builtIn() {
    return colorSequence(study(), +first.value, +last.value, recipe(), swatches());
  }
  function scope() {
    clear();
    const a = +first.value,
      b = +last.value;
    const range = study().frames.slice(a, b + 1);
    const locked = range.filter((f) => f.locked).length;
    const n = range.length - locked;
    field('scope').textContent = n
      ? (n === 1 ? '1 editable look' : n + ' editable looks') +
        (locked ? ' · ' + locked + ' locked' : '') +
        (n > 1 ? ' · Brightest ' + pad(brightest(study(), a, b) + 1) : '')
      : 'All selected looks are locked.';
    for (const id of ['still', 'wide', 'direct', 'color-plan', 'color-ai']) {
      const node = button(id);
      if (node) node.disabled = !n;
    }
    const dropIds = range.flatMap((f, i) => (!f.locked && f.music?.kind === 'drop' ? [pad(a + i + 1)] : []));
    if (dropIds.length) field('scope').textContent += ' · Drop ' + dropIds.join(', ');
    button('score-drops').hidden = !dropIds.length;
    if (!color) return;
    const rule = recipe(),
      harmony = rule.startsWith('harmony-');
    field('custom').hidden = !harmony && rule !== 'custom';
    for (const i of [1, 2]) field('custom-' + i).parentElement!.hidden = harmony;
    const noDrop = rule === 'drop' && !dropIds.length;
    button('color-plan').disabled = !n || noDrop;
    const preview = n && !noDrop ? builtIn() : [];
    field('spectrum').innerHTML = range
      .map((f, i) => {
        const colors = preview.find((p) => p.index === a + i)?.colors ?? f.colors;
        return `<i style="background:${ramp(colors)}" class="${f.locked ? 'rf-protected' : ''}"></i>`;
      })
      .join('');
    const note = noDrop
      ? 'Choose Music and align a drop to a look in this range.'
      : rule === 'drop'
        ? 'Dip to midnight before each drop, hit gold, then ease back to blue.'
        : rule === 'rise' || rule === 'tide'
          ? 'Build to the brightest picture and return to the opening palette.'
          : rule === 'rainbow'
            ? 'Advance the hue with each look in the score.'
            : rule === 'source'
              ? 'Use the original measurements for each fixture bank.'
              : harmony
                ? 'Change the base hue to rebuild the harmony.'
                : 'Edit individual swatches in review.';
    field('recipe-note').textContent = note + (study().genre === 'theatre' ? ' Theatre keys stay warm.' : '');
  }
  function range(a: number, b: number) {
    first.value = String(a);
    last.value = String(b);
    scope();
  }
  function refresh(reset = false) {
    const all = study().frames;
    const full = reset || count !== all.length;
    count = all.length;
    const a = full ? 0 : +first.value,
      b = full ? count - 1 : +last.value;
    const html = all
      .map(
        (f, j) =>
          `<option value="${j}">${pad(j + 1)} · ${esc(f.label)}${f.locked ? ' (locked)' : ''}</option>`,
      )
      .join('');
    first.innerHTML = last.innerHTML = html;
    range(a, b);
  }
  function boxes() {
    return Array.from(list.querySelectorAll<HTMLInputElement>('[data-proposal]:checked'), (box) =>
      Number(box.dataset.proposal),
    );
  }
  function tally(focus?: number) {
    const selected = boxes(),
      n = selected.length;
    button('accept').disabled = n === 0;
    button('accept').textContent = n ? 'Keep ' + n + (n === 1 ? ' look' : ' looks') : 'Select looks';
    const verdict = field('verdict');
    verdict.classList.remove('rf-warn');
    try {
      tryOffer(n ? projected(selected) : undefined, focus);
    } catch (e) {
      button('accept').disabled = true;
      verdict.textContent = e instanceof Error ? e.message : String(e);
      verdict.classList.add('rf-warn');
    }
  }
  function projected(indices: number[]) {
    return study().frames.map((f, j) => (!f.locked && indices.includes(j) ? (proposal.get(j) ?? f) : f));
  }
  function showRows(html: string) {
    list.innerHTML = html;
    for (const box of list.querySelectorAll<HTMLInputElement>('[data-proposal]'))
      box.onchange = () => {
        if (field('verdict').classList.contains('rf-warn')) resetAudition();
        tally(Number(box.dataset.proposal));
      };
    resetAudition();
    tally(boxes()[0]);
    field('audition').scrollIntoView({ block: 'start' });
  }
  async function suggest(kind: string, job: AbortSignal) {
    const all = study().frames,
      ids = selectedLooks(study(), +first.value, +last.value);
    const open = ids.map((j) => all[j]);
    clear();
    let plan: Design[],
      note = '';
    const defaults = () => {
      const d = interpret(all, study().genre);
      return ids.map((i) => d[i]);
    };
    if (kind === 'direct' && local) {
      status('Asking the configured model to revise ' + open.length + ' looks…');
      try {
        plan = await directReference(
          field('brief').value.trim(),
          open,
          open.map((f) => f.design),
          study().genre,
          job,
          ids.length === all.length ? undefined : ids.map((i) => i + 1),
          ids.map((i) => musicEvent(study(), place(), i)),
        );
      } catch (e) {
        job.throwIfAborted();
        if (field('brief').value.trim()) throw e;
        note =
          'AI unavailable. Showing built-in interpretation without the brief. ' +
          (e instanceof Error ? e.message : String(e));
        plan = defaults();
      }
    } else if (kind === 'direct') plan = defaults();
    else
      plan = open.map(({ design: d }) =>
        kind === 'still'
          ? { ...d, travel: d.travel * 0.5, reason: 'Reduce movement by half.' }
          : { ...d, zoom: Math.max(2, Math.round(d.zoom * 0.65)), reason: 'Narrow the beam.' },
      );
    job.throwIfAborted();
    motionRows(ids, plan, note);
  }
  function motionRows(ids: number[], plan: Design[], note = '') {
    const all = study().frames;
    const html = ids
      .map((j, i) => {
        const f = all[j],
          d = plan[i];
        proposal.set(j, { ...f, design: d });
        return `<label class="rf-check"><input type="checkbox" data-proposal="${j}" checked><span><b>${pad(j + 1)} · ${esc(f.label)}</b><small>${describe(f.design)}</small><strong>${describe(d)}</strong><small>${esc(d.reason)}</small></span></label>`;
      })
      .join('');
    showRows((note ? `<p class="rf-warn">${esc(note)}</p>` : '') + html);
    status(note || 'Choose revisions to preview. Each row shows the current and proposed settings.', !!note);
  }
  function reviewColors(rows: ColorRow[]) {
    const html = rows
      .map(({ index: j, colors, name }) => {
        const f = study().frames[j];
        proposal.set(j, { ...f, colors });
        const swatches = colors
          .map(
            (c, i) =>
              `<input type="color" aria-label="Look ${j + 1} · ${paletteLabels[i]}" value="${c}" data-swatch="${j}-${i}">`,
          )
          .join('');
        const changed = colors.some((c, i) => c !== f.colors[i]);
        return `<div class="rf-color-row"><label class="rf-check"><input type="checkbox" data-proposal="${j}" ${changed ? 'checked' : ''}><span><b>${pad(j + 1)} · ${esc(f.label)}</b><small id="rf-name-${j}">${esc(name)}${changed ? '' : ' · unchanged'}</small></span></label><div class="rf-change-palette"><i title="Current palette" style="background:${ramp(f.colors)}"></i>→<div class="rf-palette">${swatches}</div></div></div>`;
      })
      .join('');
    showRows(html);
    for (const input of list.querySelectorAll<HTMLInputElement>('[data-swatch]')) {
      input.oninput = () => {
        const [j, i] = input.dataset.swatch!.split('-').map(Number);
        proposal.get(j)!.colors[i] = input.value;
        list.querySelector<HTMLInputElement>('[data-proposal="' + j + '"]')!.checked = true;
        field('name-' + j).textContent = 'Custom palette';
        resetAudition();
        tally(j);
      };
    }
    status('Compare Draft and Proposal on stage. Keep the selected looks to edit them further.');
  }
  async function askColors(job: AbortSignal) {
    clear();
    status('Asking the configured model for a color progression…');
    const rows = await directColors(
      study(),
      +first.value,
      +last.value,
      field('color-brief').value,
      job,
      place(),
    );
    reviewColors(rows);
  }
  async function measure(job: AbortSignal) {
    if (!proposal.size) return;
    const indices = expressive() ? boxes() : [...proposal.keys()];
    if (!indices.length) throw Error('Select a look to audition.');
    const checks = await audition(projected(indices), indices, job);
    job.throwIfAborted();
    resetAudition();
    let improved = 0;
    for (const { j, before, after } of checks) {
      const box = list.querySelector<HTMLInputElement>('[data-proposal="' + j + '"]')!;
      const keep = after + 0.003 < before;
      if (keep) improved++;
      // A music-driven gesture or palette can intentionally differ from the recording.
      if (!expressive()) box.checked = keep;
      const badge = document.createElement('strong');
      badge.setAttribute('data-audition', String(j));
      badge.classList.toggle('rf-warn', !keep && !expressive());
      badge.textContent =
        (expressive() ? 'Distance ' : 'Error ') + before.toFixed(3) + ' → ' + after.toFixed(3);
      box.nextElementSibling!.append(badge);
    }
    const summary =
      improved +
      ' of ' +
      checks.length +
      (expressive()
        ? ' closer to source. Selections unchanged.'
        : ' selected. Review movement and timing separately.');
    field('verdict').textContent = summary;
    tally();
    status(summary);
    field('audition').scrollIntoView({ block: 'start' });
  }
  act('rf-accept', () => {
    const selected = boxes();
    if (!selected.length) throw Error('Select at least one suggestion.');
    const rehearse = !color && field('check-kept')?.checked;
    accept(projected(selected), selected[0], rehearse ? selected : undefined);
    if (rehearse) return;
    status(
      'Kept ' +
        selected.length +
        (selected.length === 1 ? ' revision.' : ' revisions.') +
        ' Undo restores the previous draft.',
    );
  });
  act('rf-dismiss', () => {
    clear();
    status('Suggestions dismissed. The draft is unchanged.');
  });
  act('rf-score-drops', () => {
    const plan = dropMotion(study(), place(), selectedLooks(study(), +first.value, +last.value), beat());
    clear();
    scoringDrops = true;
    motionRows([...plan.keys()], [...plan.values()]);
    status('Play the proposal to check the return. Uncheck any changes to keep the original movement.');
  });
  act('rf-review', () => void run(measure));
  for (const id of ['direct', 'wide', 'still']) act('rf-' + id, () => void run((job) => suggest(id, job)));
  if (local) act('rf-color-ai', () => void run(askColors));
  act('rf-color-plan', () => {
    clear();
    reviewColors(builtIn());
  });
  act('rf-color-mode', () => {
    if (!color) selectMode(true);
  });
  act('rf-motion-mode', () => {
    if (color) selectMode(false);
  });
  act('rf-current', () => range(chosen(), chosen()));
  act('rf-all', () => range(0, count - 1));
  act('rf-first', () => range(+first.value, Math.max(+first.value, +last.value)), 'change');
  act('rf-last', () => range(Math.min(+first.value, +last.value), +last.value), 'change');
  act('rf-recipe', scope, 'change');
  for (const i of [0, 1, 2]) act('rf-custom-' + i, scope, 'input');
  selectMode(false);
  return { refresh, resetAudition };
}
