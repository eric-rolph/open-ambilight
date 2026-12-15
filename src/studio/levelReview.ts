import './levelReview.css';
import type { Show } from './model';
import type { Review } from './fileExchange';
import { saveEosLevels } from './eosLevels';
import { mapLook, type LookRow } from './intensityLook';
import { applyCueLevels, levelSteps } from './levelCommand';
import { markReview } from './markReview';
import { plotLevels } from './levelPlot';
import { groups, roles } from './stageGroups';
import { esc, icon } from './ui';

type Actions = {
  apply: (next: Show, index: number) => void;
  save: (copy: Uint8Array) => void;
  send?: (commands: string) => void;
  study: () => void;
  notify: (text?: string, error?: boolean) => void;
};
const percent = (value: number) => Number((value * 100).toFixed(4));
const reason = (e: unknown) => (e instanceof Error ? e.message : 'Unable to review levels.');
const plot = (id: string, label: string) =>
  `<figure><figcaption>${label}<span id="lv-${id}-count"></span></figcaption><canvas width="768" height="254" role="img" aria-label="${label} fixture outputs" id="lv-${id}"></canvas></figure>`;

export function levelReview(
  el: HTMLElement,
  s: Show,
  source: NonNullable<Review['levels']>,
  start: number,
  warnings: string[],
  a: Actions,
) {
  const {
    bytes,
    data: { looks },
  } = source;
  const first = Math.max(
    0,
    looks.findIndex((l) => !l.reason),
  );
  el.classList.add('levels-review');
  el.innerHTML = `<div class="lv-source">
 <label>From Eos<select id="lv-look">${looks.map((l, i) => `<option value="${i}" ${first === i ? 'selected' : ''}>${esc(l.id)} · ${esc(l.name)}${l.reason ? ' · Review only' : ''}</option>`).join('')}</select></label>
 <label>Studio cue<select id="lv-cue">${s.cues.map((c, i) => `<option value="${i}" ${start === i ? 'selected' : ''}>${i + 1} · ${esc(c.name)}</option>`).join('')}</select></label>
 <button type="button" class="box" id="lv-study" title="Review every supported look as a separate disabled rehearsal rig">Study all looks</button></div>
 <div id="lv-block" role="alert" class="fe-error" hidden></div>
 <div id="lv-work">
 <div class="lv-pair">${plot('before', 'Current cue')}${plot('after', 'Proposed levels')}</div>
 <div class="lv-line"><span id="lv-total" class="fe-status" role="status"></span>
 <label class="lv-trim">Scale <input type="range" min="0" max="100" value="100" id="lv-scale"><output for="lv-scale" id="lv-scale-label">100%</output></label>
 <button class="box" id="lv-tracked" type="button" title="Copy selected recorded Studio intensities to the draft. Procedural layers are skipped.">Use tracked values</button>
 <button type="button" id="lv-reset">Reset</button></div>
 <div class="lv-line">
 <select aria-label="Filter channels" id="lv-filter"><option value="">All channels</option><option value="review">Needs review</option><option value="tracked">Tracked levels</option><option value="off">Disabled</option></select>
 <input id="lv-find" type="search" placeholder="Channel or fixture" aria-label="Find channel or fixture">
 <small id="lv-page"></small>
 <button type="button" id="lv-prev" aria-label="Previous channels">Previous</button>
 <button type="button" id="lv-next" aria-label="Next channels">Next</button>
 </div>
 <div class="fe-grid"><table><thead><tr><th><input type="checkbox" id="lv-all" aria-label="Use all filtered editable channels" title="Select all matching channels across pages"></th><th>Channel · Studio fixture</th><th>Control</th><th>Current</th><th>File</th><th>Level %</th><th>Scaled</th></tr></thead><tbody id="lv-rows"></tbody></table></div>
 <div id="lv-status" class="fe-error" role="alert" hidden></div>
 <div id="lv-marks" hidden></div>
 <div class="fe-actions"><button type="button" id="lv-apply" class="primary">${icon('Check', 15)}Apply to cue</button><button type="button" id="lv-send" class="box">${icon('Sparkles', 15)}Edit in Assistant</button><button type="button" id="lv-save" class="box">${icon('Download', 15)}Save edited CSV</button></div>
 <small id="lv-summary"></small></div>
 <details class="lv-notes"><summary>Mapping &amp; export notes</summary>
 <p>Draft edits are kept per look while you switch cues. Save before leaving the review. Selected levels are editable moves for this cue only. Layer means the underlying show controls intensity. RGB scales color output. Check patch identities before transferring levels.</p>
 <p>Plots show each fixture’s brightest pixel at cue entry, including group and master levels. Outlines indicate disabled fixtures. Motion, live audio, transitions and optics are excluded.</p>
 <p>Channels match numeric MVR fixture IDs when available and otherwise follow the Studio fixture order. Scale applies to selected rows after individual edits. Saving writes those results into this one look in a copy of the original CSV. Unchecked channels keep the file value.</p>
 ${[...new Set(warnings)].map((w) => `<p>${esc(w)}</p>`).join('')}</details>`;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => el.querySelector<T>('#lv-' + id)!;
  const input = (id: string) => get<HTMLInputElement>(id);
  const button = (id: string) => get<HTMLButtonElement>(id);
  const select = (id: string) => get<HTMLSelectElement>(id);
  const text = (id: string, t: string) => {
    get(id).textContent = t;
  };
  const report = (id: string, t = '') => {
    text(id, t);
    get(id).hidden = !t;
  };
  const run = (action: () => void) => () => {
    try {
      a.notify();
      action();
    } catch (e) {
      a.notify(reason(e), true);
    }
  };
  let rows: LookRow[] = [],
    filtered: number[] = [],
    page = 0,
    index = 0,
    look = looks[first];
  const chosen = new Set<number>(),
    values: number[] = [];
  const scale = input('scale'),
    filter = select('filter'),
    find = input('find'),
    all = input('all');
  const fixture = (r: LookRow) => (r.fixture ? s.fixtures[r.fixture - 1] : undefined);
  const valid = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100;
  // Scale in Eos 0.0001% units so half-steps round up even when a binary float falls just short.
  const effective = (i: number) =>
    Math.round((Math.round(values[i] * 10000) * Number(scale.value)) / 100) / 1_000_000;
  const pageSize = 40;
  let pending = 0;
  const before = get<HTMLCanvasElement>('before'),
    after = get<HTMLCanvasElement>('after');
  function prepare() {
    button('apply').disabled = button('save').disabled = button('send').disabled = true;
    report('status');
    get('marks').hidden = true;
    const list = Array.from(chosen).sort((x, y) => x - y);
    const missing = list.find((i) => !valid(values[i]));
    const selected = list.map((i) => ({ fixture: rows[i].fixture!, value: effective(i) }));
    const tracked = list.filter((i) => rows[i].current !== undefined);
    const count = filtered.reduce((n, i) => n + Number(chosen.has(i)), 0);
    const usable = filtered.filter((i) => !rows[i].reason).length;
    all.disabled = !usable;
    all.checked = !!usable && count === usable;
    all.indeterminate = count > 0 && count < usable;
    button('tracked').disabled = !tracked.length;
    text('scale-label', scale.value + '%');
    scale.style.setProperty('--scaled', scale.value + '%');
    const blocked = rows.filter((r) => r.reason).length;
    text(
      'total',
      list.length + ' / ' + rows.length + ' selected' + (blocked ? ' · ' + blocked + ' skipped' : ''),
    );
    for (const cell of el.querySelectorAll<HTMLElement>('[data-result]')) {
      const i = Number(cell.dataset.result);
      cell.textContent = chosen.has(i) && valid(values[i]) ? percent(effective(i)) + '%' : '—';
    }
    text('summary', '');
    text('after-count', '');
    button('send').hidden = !a.send;
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => {
      if (!el.isConnected) return;
      const clear = () => {
        after.getContext('2d')!.clearRect(0, 0, after.width, after.height);
      };
      try {
        if (missing !== undefined)
          throw Error(
            'Enter 0–100% with up to four decimal places for channel ' + rows[missing].channel + '.',
          );
        if (!list.length) {
          clear();
          after.getContext('2d')!.drawImage(before, 0, 0);
          text('after-count', 'No changes');
          text('summary', 'Select channels to transfer or save.');
          return;
        }
        const next = applyCueLevels(s, index, selected, 'operator');
        const lit = plotLevels(after, next, index);
        text('after-count', lit + ' lit');
        const steps = levelSteps(index, selected);
        const marks = [...markReview(next, s)].flatMap(([n, changes]) =>
          changes.map(
            (m) =>
              `<p>Cue ${n + 1} · ${esc(m.label)} · ${esc(m.before ?? 'None')} → ${esc(m.after ?? 'Removed')} ${esc(m.warning ?? '')}</p>`,
          ),
        );
        get('marks').hidden = !marks.length;
        get('marks').innerHTML = marks.length
          ? `<details open><summary>Check ${marks.length} changes to movement in darkness</summary>${marks.join('')}</details>`
          : '';
        const disabled = list.filter((i) => !fixture(rows[i])?.enabled).length;
        const rgb = list.filter((i) => rows[i].mode === 'RGB').length;
        const changed = list.filter((i) => rows[i].value !== effective(i)).length;
        text(
          'summary',
          `Cue ${index + 1} only · ${list.length - rgb} direct · ${rgb} RGB${disabled ? ' · ' + disabled + ' disabled' : ''} · ${changed} CSV edits. Unchecked rows stay unchanged.${!steps && a.send ? ' Select fewer fixtures to edit in Assistant.' : ''}`,
        );
        button('apply').disabled = button('save').disabled = false;
        button('send').disabled = !steps;
        button('apply').onclick = run(() => a.apply(next, index));
        button('send').onclick = run(() => {
          if (steps) a.send?.(steps.join('\n'));
        });
        button('save').onclick = run(() =>
          a.save(
            saveEosLevels(
              bytes,
              look.id,
              rows.map((r, i) => ({ channel: r.channel, value: chosen.has(i) ? effective(i) : r.value })),
            ),
          ),
        );
      } catch (e) {
        clear();
        report('status', reason(e));
      }
    });
  }
  function table() {
    const slice = filtered.slice(page, page + pageSize);
    text('page', filtered.length ? `${page + 1}–${page + slice.length} of ${filtered.length}` : 'No matches');
    button('prev').disabled = !page;
    button('next').disabled = page + pageSize >= filtered.length;
    const body = get('rows');
    body.innerHTML = slice
      .map((i) => {
        const r = rows[i],
          f = fixture(r);
        const title = `<b>${r.channel}</b> · ${f ? esc(f.name) : 'Unmapped'}${f && !f.enabled ? ' · Disabled' : ''}`;
        const shown = `<td>${r.current === undefined ? (f ? 'Layer' : '—') : percent(r.current) + '%'}</td><td>${percent(r.value)}%</td>`;
        if (r.reason)
          return `<tr><td>—</td><td>${title}</td><td colspan="2" class="fe-error">${esc(r.reason)}</td><td>${percent(r.value)}%</td><td colspan="2">Skipped</td></tr>`;
        return `<tr><td><input type="checkbox" aria-label="Use channel ${r.channel}" data-pick="${i}" ${chosen.has(i) ? 'checked' : ''}></td><td>${title}</td><td>${r.mode}</td>${shown}<td><input type="number" min="0" max="100" step="0.0001" data-level="${i}" aria-label="Channel ${r.channel} level" value="${valid(values[i]) ? values[i] : ''}" ${chosen.has(i) ? '' : 'disabled'}></td><td data-result="${i}"></td></tr>`;
      })
      .join('');
    body.closest('.fe-grid')!.scrollTop = 0;
    prepare();
  }
  function search() {
    page = 0;
    filtered = [];
    rows.forEach((r, i) => {
      const f = fixture(r),
        k = filter.value;
      if (
        k === 'review'
          ? !r.reason
          : k === 'off'
            ? !f || f.enabled
            : k === 'tracked'
              ? r.current === undefined
              : k && f?.group !== k
      )
        return;
      if (
        find.value &&
        !`${r.channel} ${f?.name ?? ''}`.toLowerCase().includes(find.value.trim().toLowerCase())
      )
        return;
      filtered.push(i);
    });
    table();
  }
  // A/B different looks or aim a draft at another cue without losing edits.
  // Manual exclusions belong to the draft. Protection is specific to the target cue.
  const excluded = new Set<number>();
  const drafts = new Map<string, { values: number[]; excluded: number[]; scale: string }>();
  function choose(i: number, include: boolean) {
    if (include) {
      excluded.delete(i);
      chosen.add(i);
    } else {
      excluded.add(i);
      chosen.delete(i);
    }
  }
  let loaded = '';
  function load(reset = false) {
    if (loaded && !reset)
      drafts.set(loaded, { values: values.slice(), excluded: [...excluded], scale: scale.value });
    loaded = '';
    a.notify();
    cancelAnimationFrame(pending);
    get('work').hidden = true;
    report('block');
    index = Number(select('cue').value);
    look = looks[Number(select('look').value)];
    try {
      if (look.reason) throw Error(look.reason);
      rows = mapLook(s, index, look, bytes);
      text('before-count', plotLevels(before, s, index) + ' lit');
      chosen.clear();
      excluded.clear();
      values.length = 0;
      filter.length = 4;
      for (const role of roles)
        if (rows.some((r) => fixture(r)?.group === role)) filter.add(new Option(groups[role], role));
      loaded = look.id;
      if (reset) drafts.delete(loaded);
      const draft = drafts.get(loaded);
      for (const i of draft?.excluded ?? []) excluded.add(i);
      rows.forEach((r, i) => {
        values.push(draft?.values[i] ?? percent(r.value));
        if (!r.reason && !excluded.has(i)) chosen.add(i);
      });
      scale.value = draft?.scale ?? '100';
      filter.value = find.value = '';
      get('work').hidden = false;
      search();
    } catch (e) {
      report('block', reason(e));
    }
  }
  get('rows').oninput = (e) => {
    const target = e.target as HTMLInputElement;
    if (target.dataset.pick !== undefined) {
      const i = Number(target.dataset.pick);
      choose(i, target.checked);
      get('rows').querySelector<HTMLInputElement>(`[data-level="${i}"]`)!.disabled = !target.checked;
    } else if (target.dataset.level !== undefined)
      values[Number(target.dataset.level)] = target.validity.valid ? target.valueAsNumber : NaN;
    prepare();
  };
  all.onchange = () => {
    for (const i of filtered) if (!rows[i].reason) choose(i, all.checked);
    table();
  };
  button('tracked').onclick = () => {
    for (const i of chosen) if (rows[i].current !== undefined) values[i] = percent(rows[i].current!);
    table();
  };
  button('reset').onclick = () => load(true);
  button('prev').onclick = () => {
    page -= pageSize;
    table();
  };
  button('next').onclick = () => {
    page += pageSize;
    table();
  };
  filter.onchange = find.oninput = search;
  select('look').onchange = select('cue').onchange = () => load();
  scale.oninput = prepare;
  button('study').onclick = run(a.study);
  load();
}
