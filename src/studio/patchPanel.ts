import { SYNTH_STUDY } from './nightfall';
import { comparePlacement } from './patchCompare';
import { checkAccentPatch } from './cadAccents';
import { parameterCount } from './dmxParameters';
import { remapDesk } from './deskRig';
import { previewCue } from './patchSample';
import { csv as writeCsv } from './tourData';
import { dialog, download, esc } from './ui';
import { resolveMask, validateShow, type Show, type Fixture } from './model';
import { isLauncher } from './audio';
import { localRequest } from './director';
import { exportCsv } from './exchange';
import { serializeTourShow } from './tourShow';
import { ProfileDesk } from './profileDesk';
import type { Personality } from './personalities';
import { applyWorksheet, readWorksheet, sheetFields, worksheet, type SheetKey } from './patchSync';
import { placeFixtures, type Placement } from './patchPlan';
import {
  annotate,
  swapModes,
  patchContext,
  parsePatchCommands,
  runPatchCommands,
  factory,
  type Notes,
} from './patchCommands';
import { address, makeSnapshot, patchChanges, start } from './patchDesk';
import { psView, psTabs, psTools, psModel, descriptions, policies } from './patchView';
import { categories, grid, patchTable, compareTable, reviewBar, type Merge } from './patchRender';
import './patchStudio.css';

export function openPatchStudio(source: Show, save: (show: Show) => void, options?: { songs: number }) {
  if (!source.fixtures.length) throw Error('Add fixtures to open Patch studio.');
  const root = options ? document.createElement('dialog') : dialog;
  const lifecycle = new AbortController(),
    { signal } = lifecycle;
  const q = (key: string) => root.querySelector<HTMLElement>('#ps-' + key)!;
  const input = (key: string) => q(key) as HTMLInputElement;
  const button = (action: string) => root.querySelector<HTMLButtonElement>('[data-ps="' + action + '"]')!;
  const val = (key: string) => input(key).value.trim();
  const checked = (key: string) => input(key).checked;
  function num(k: string, optional = false) {
    const v = input(k);
    if (v.value === '' && optional && !v.validity.badInput) return 0;
    if (!v.checkValidity() || !Number.isFinite(v.valueAsNumber)) {
      v.reportValidity();
      throw Error('Check ' + (v.labels?.[0]?.textContent ?? k) + '.');
    }
    return v.valueAsNumber;
  }
  let snap = makeSnapshot(source.fixtures, source.fixtures);
  let facets = categories(snap),
    filter = 'all',
    visible = facets.by.all;
  let tool: keyof typeof psTools = 'route',
    tab: keyof typeof psTabs = 'map',
    page = 0;
  let universe = snap.patch.universes[0] ?? 1;
  let selected = new Set<number>([0]),
    anchor = 0;
  let sampling = false,
    bytes: Uint8Array | undefined;
  let currentGrid: ReturnType<typeof grid>;
  const past: Fixture[][] = [],
    future: Fixture[][] = [];
  const pageSize = 80;
  let merge: Merge | undefined, job: AbortController | undefined;
  const active = () => !signal.aborted && root.open && root.classList.contains('ps-dialog');
  const indices = () => Array.from(selected).sort((a, b) => a - b);
  function need() {
    if (!selected.size) throw Error('Select one or more fixtures.');
    return indices();
  }
  function status(msg: string, bad = false) {
    q('message').textContent = msg;
    q('message').classList.toggle('ps-alert', bad);
  }
  const error = (e: unknown) => {
    if (active()) status(e instanceof Error ? e.message : String(e), true);
  };
  const attempt = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      error(e);
    }
  };
  function cancelAI() {
    job?.abort();
    job = undefined;
    if (isLauncher()) button('ask').textContent = 'Draft with AI';
  }
  function placement(): Placement {
    const lastUniverse = num('last', true) || undefined;
    return {
      universe: num('universe'),
      channel: num('channel'),
      policy: val('policy') as Placement['policy'],
      order: val('order') as Placement['order'],
      gap: num('gap'),
      perUniverse: num('limit', true),
      separate: checked('separate'),
      lastUniverse,
    };
  }

  const library: Personality[] = [...factory];
  const unique = new Map<string, Personality>();
  source.fixtures.forEach((f) => {
    if (f.personality) unique.set(JSON.stringify(f.personality), f.personality);
  });
  const stock = new Set(factory.map((p) => JSON.stringify(p)));
  const custom = Array.from(unique)
    .filter(([id]) => !stock.has(id))
    .map(([, p]) => p);
  library.push(...custom);
  function profile() {
    return val('profile') === 'package' ? 'package' : library[Number(val('profile'))];
  }
  function profiles(imported: Personality[] = []) {
    const startAt = library.length;
    library.push(...imported);
    function group(title: string, from: number, end: number) {
      return from === end
        ? ''
        : `<optgroup label="${title}">${library
            .slice(from, end)
            .map(
              (p, j) =>
                `<option value="${from + j}">${esc(p.name + ' · ' + p.mode + ' (' + p.channels.length + ')')}</option>`,
            )
            .join('')}</optgroup>`;
    }
    input('retain').checked = false;
    input('profile').innerHTML =
      `<option value="package">Touring package · 3 types</option>` +
      group('Touring modes', 0, factory.length) +
      group('In this rig', factory.length, factory.length + custom.length) +
      group('Imported', factory.length + custom.length, library.length);
    input('profile').value = String(imported.length ? startAt : 0);
    q('model').innerHTML = psModel(profile());
  }
  function invalidateRoutes() {
    q('choices').hidden = q('newChoices').hidden = true;
  }
  function compare(newModes: boolean) {
    const rows = need(),
      spec = placement();
    const fixtures = newModes ? swapModes(snap.fixtures, rows, profile(), checked('retain')) : snap.fixtures;
    const scores = comparePlacement(fixtures, rows, spec);
    const legal = scores.filter((s) => !s.error);
    const moved = Math.min(...legal.map((s) => s.moved));
    const universes = Math.min(...legal.map((s) => s.universes));
    const area = q(newModes ? 'newChoices' : 'choices');
    area.innerHTML =
      `<div class="ps-scores"><div><span>Placement</span><span>Moved</span><span>Used U</span><span>Last U</span></div>${scores.map((s) => (s.error ? `<p class="ps-alert">${esc(policies[s.policy])} · ${esc(s.error)}</p>` : `<button type="button" data-ps="policy:${s.policy}" aria-pressed="${s.policy === spec.policy}"><span>${{ pack: 'Pack', preserve: 'Keep starts', holes: 'Fill gaps' }[s.policy]}</span><span class="${s.moved === moved ? 'ps-ok' : ''}">${s.moved}</span><span class="${s.universes === universes ? 'ps-ok' : ''}">${s.universes}</span><span>${s.last}</span></button>`)).join('')}</div>` +
      (legal.length
        ? '<small>Choose a row. Green marks the lowest counts across legal placements.</small>'
        : '');
    area.hidden = false;
    area.scrollIntoView({ block: 'nearest' });
    status(
      legal.length
        ? 'Moves count address changes. Universe totals cover the full draft.'
        : 'No valid placement. Adjust the Route settings.',
      !legal.length,
    );
  }
  function modes() {
    button('compareMode').hidden = !checked('repatch');
    q('desc').textContent = descriptions[val('policy') as Placement['policy']];
    q('placement').textContent = checked('repatch')
      ? policies[val('policy') as Placement['policy']] +
        ' from ' +
        address(+val('universe'), +val('channel')) +
        ' · ' +
        input('order').querySelector('option:checked')?.textContent
      : 'Keep current starts · resolve overlaps in Route';
  }
  function panel(k: keyof typeof psTools) {
    tool = k;
    for (const key of Object.keys(psTools)) {
      q(key).hidden = key !== k;
      button(key).setAttribute('aria-pressed', String(key === k));
    }
    modes();
    root.querySelector('.ps-tools')!.scrollTop = 0;
  }

  function map() {
    if (tab !== 'map') return;
    bytes = undefined;
    button('sample').disabled = !snap.patch.valid;
    if (!snap.patch.valid) sampling = false;
    if (sampling) {
      try {
        bytes = previewCue(
          { ...source, fixtures: snap.fixtures },
          snap.patch,
          +val('cue'),
          +val('fraction') / 100,
          checked('blackout'),
          universe,
        );
      } catch (e) {
        sampling = false;
        error(e);
      }
    }
    button('sample').setAttribute('aria-pressed', String(sampling));
    q('sampling').hidden = !sampling;
    q('strip').hidden = sampling;
    q('percent').textContent = val('fraction') + '%';
    q('grid').classList.toggle('ps-values', sampling);
    currentGrid = grid(snap, universe, selected, bytes);
    input('u').value = String(universe);
    q('grid').innerHTML = currentGrid.html;
    q('strip').innerHTML = currentGrid.strip;
    q('used').textContent = currentGrid.used + ' used · ' + (512 - currentGrid.used) + ' free';
    q('slot').textContent = sampling
      ? 'DMX samples · ' + SYNTH_STUDY + ' · Hover a channel for its value.'
      : 'Select a block or click a free channel to set the start.';
    const used = snap.patch.universes;
    button('prevU').disabled = !used.some((n) => n < universe);
    button('nextU').disabled = !used.some((n) => n > universe);
  }
  function list(keep = false) {
    const el = q('table'),
      scroll = keep ? el.scrollTop : 0,
      left = el.scrollLeft;
    const review = tab === 'changes';
    const term = val('query').toLowerCase();
    visible = (facets.by[filter] ?? []).filter((i) => !term || snap.search[i].includes(term));
    const total = review ? (merge?.rows.length ?? snap.changes.length) : visible.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    page = Math.min(page, pages - 1);
    const from = page * pageSize;
    if (review) {
      q('review').innerHTML = reviewBar(snap, options?.songs, merge);
      if (!merge) button('apply').disabled = !snap.patch.valid || !snap.modified.size;
      else button('merge').disabled = !merge.accept.size;
      const rows = merge
        ? merge.rows.slice(from, from + pageSize).map((c) => ({
            index: c.index,
            label: sheetFields[c.key],
            before: String(c.before),
            after: String(c.after),
          }))
        : snap.changes.slice(from, from + pageSize);
      el.innerHTML = compareTable(snap, rows, from, merge);
    } else {
      const displayed = visible.slice(from, from + pageSize);
      const existing = Array.from(el.querySelectorAll<HTMLElement>('tr[data-fi]'));
      // A change event may run between pointerdown and click on the next cell.
      // Preserve those nodes while editing the same sheet page.
      if (
        tab === 'sheet' &&
        keep &&
        existing.length === displayed.length &&
        existing.length &&
        existing.every((row, j) => Number(row.dataset.fi) === displayed[j])
      ) {
        existing.forEach((row, j) => {
          const i = displayed[j];
          row.setAttribute('aria-selected', String(selected.has(i)));
          row.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked = selected.has(i);
          row.children[1].classList.toggle('ps-edited', snap.modified.has(i));
        });
      } else el.innerHTML = patchTable(snap, displayed, selected, tab === 'sheet');
    }
    el.scrollTop = scroll;
    el.scrollLeft = left;
    q('pages').textContent = page + 1 + ' / ' + pages;
    q('total').textContent =
      (total ? from + 1 : 0) +
      '–' +
      Math.min(total, from + pageSize) +
      ' of ' +
      total +
      (review ? (total === 1 ? ' edit' : ' edits') : total === 1 ? ' fixture' : ' fixtures');
    button('prev').disabled = page === 0;
    button('next').disabled = page + 1 >= pages;
    button('select').textContent = visible.length === 1 ? 'Select' : 'Select all ' + visible.length;
    button('select').disabled = !visible.length;
    const offscreen = selected.size - visible.reduce((n, i) => n + Number(selected.has(i)), 0);
    q('count').textContent = selected.size + ' selected';
    if (!review) {
      q('outside').textContent = offscreen ? ' · ' + offscreen + ' outside filter' : '';
    }
  }
  function refresh(keep = false) {
    const { fixtures, patch, modified, problems } = snap;
    if (!facets.by[filter]) filter = 'all';
    root
      .querySelectorAll<HTMLElement>('[data-ps^="filter:"]')
      .forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.ps === 'filter:' + filter)));
    const parameters = (n: number) => n.toLocaleString('en-US') + (n === 1 ? ' parameter' : ' parameters');
    const budget = patch.valid
      ? `<span title="Programmable controls · coarse and fine count together. Fixed and unused slots excluded.">${parameters(patch.rows.reduce((n, row) => n + parameterCount(row), 0))}</span>`
      : '';
    q('summary').innerHTML =
      `<span>${fixtures.length} fixture${fixtures.length === 1 ? '' : 's'}</span>${budget}<span>${patch.universes.length} universe${patch.universes.length === 1 ? '' : 's'}</span><span class="${patch.valid ? 'ps-ok' : 'ps-alert'}">${patch.valid ? 'Clear patch' : (problems.size || patch.errors.length) + ' to check'}</span>`;
    q('selected').textContent =
      selected.size === 1
        ? '#' + (indices()[0] + 1) + '  ' + fixtures[indices()[0]].name
        : selected.size + ' fixtures';
    const footprint = indices().reduce((n, i) => n + patch.rows[i].channels, 0);
    q('meta').innerHTML =
      (patch.valid ? parameters(indices().reduce((n, i) => n + parameterCount(patch.rows[i]), 0)) + ' · ' : '') +
      footprint.toLocaleString('en-US') +
      (footprint === 1 ? ' channel' : ' channels') +
      ' · ' +
      indices().filter((i) => !fixtures[i].enabled).length +
      ' muted<span id="ps-outside"></span>';
    q('badge').textContent = modified.size ? modified.size + ' edited' : '';
    q('toolbar').hidden = tab === 'changes';
    q('review').hidden = tab !== 'changes';
    q('map').hidden = tab !== 'map';
    root.dataset.tab = tab;
    for (const k of Object.keys(psTabs)) button(k).setAttribute('aria-pressed', String(tab === k));
    button('undo').disabled = !past.length || !!merge;
    button('redo').disabled = !future.length || !!merge;
    button('subset').disabled = !selected.size;
    button('review').textContent = merge
      ? 'Worksheet'
      : 'Review' + (modified.size ? ' ' + modified.size : '');
    button('review').disabled = !!merge;
    root
      .querySelectorAll<HTMLButtonElement>('.ps-right button,.ps-left button,.ps-tabs button')
      .forEach((el) => (el.disabled = !!merge));
    root.querySelectorAll<HTMLElement>('.ps-left,.ps-right').forEach((el) => (el.inert = !!merge));
    button('files').disabled = !!merge;
    for (const a of ['place', 'swap', 'write', 'run', 'compare', 'compareMode'])
      button(a).disabled = !selected.size || !!merge;
    map();
    list(keep);
  }
  function changeTab(k: keyof typeof psTabs) {
    tab = k;
    page = 0;
    q('table').scrollLeft = 0;
    refresh();
  }
  function jump(i: number, focus = false) {
    if (i === undefined) return;
    universe = snap.fixtures[i].dmxUniverse;
    if (focus) {
      filter = 'all';
      input('query').value = '';
      page = Math.floor(i / pageSize);
    }
  }
  function choose(rows: number[], locate = false) {
    if (job) status('Selection changed · AI request canceled.');
    cancelAI();
    invalidateRoutes();
    input('retain').checked = false;
    selected = new Set(rows);
    anchor = rows[0] ?? -1;
    if (locate && rows.length) jump(rows[0]);
    refresh(true);
  }
  function inUniverse() {
    return snap.patch.rows
      .flatMap((row, i) => {
        const span = row.spans.find((s) => s.universe === universe);
        return span ? [{ i, channel: span.channel }] : [];
      })
      .sort((a, b) => a.channel - b.channel || a.i - b.i)
      .map((row) => row.i);
  }
  function pick(i: number, toggle: boolean, extend: boolean, locate = true) {
    let rows = [i];
    const point = anchor;
    if (extend && point >= 0) {
      const scope = locate ? visible : inUniverse();
      const a = scope.indexOf(point),
        b = scope.indexOf(i);
      if (a >= 0 && b >= 0) rows = scope.slice(Math.min(a, b), Math.max(a, b) + 1);
    }
    if (toggle && !extend) rows = selected.has(i) ? indices().filter((j) => j !== i) : [...selected, i];
    else if (toggle && extend) rows = [...selected, ...rows];
    if (locate) jump(i);
    choose(rows);
    anchor = extend && point >= 0 ? point : i;
    const row = snap.patch.rows[i];
    status(
      row.errors.length
        ? row.errors.join(' ')
        : '#' + (i + 1) + ' · ' + row.fixture.name + ' · ' + start(row.fixture),
      !!row.errors.length,
    );
  }

  function replace(next: Fixture[], msg: string, keep = false) {
    cancelAI();
    invalidateRoutes();
    snap = makeSnapshot(source.fixtures, next);
    facets = categories(snap);
    q('filters').innerHTML = facets.html;
    if (!keep) {
      page = 0;
      if (selected.size) jump(indices()[0]);
    }
    refresh(keep);
    status(
      msg + (snap.patch.valid ? ' · Review before applying' : ' · ' + snap.patch.errors[0]),
      !snap.patch.valid,
    );
  }
  function stage(next: Fixture[], keep = false) {
    const delta = patchChanges(snap.fixtures, next);
    if (!delta.modified.size) {
      status('No values changed.');
      return;
    }
    past.push(snap.fixtures);
    future.length = 0;
    // Long histories can retain large, distinct GDTF channel arrays. Count each
    // shared object once, keeping at least the previous draft for immediate undo.
    const touched = new Set<Personality>();
    let slots = 0;
    for (let j = past.length - 1; j >= 0; j--) {
      for (const { personality: p } of past[j])
        if (p && !touched.has(p)) {
          slots += p.channels.length;
          touched.add(p);
        }
      if (past.length - j > 30 || (slots > 400000 && j < past.length - 1)) {
        past.splice(0, j + 1);
        break;
      }
    }
    if (!keep && tab === 'changes') tab = 'map';
    replace(
      next,
      delta.modified.size + (delta.modified.size === 1 ? ' fixture' : ' fixtures') + ' updated in draft',
      keep,
    );
  }
  function history(back: boolean) {
    const next = (back ? past : future).pop();
    if (!next) return;
    (back ? future : past).push(snap.fixtures);
    replace(next, back ? 'Edit undone' : 'Edit restored');
  }
  function details() {
    const n: Notes = {};
    for (const k of ['label', 'focus', 'circuit'] as const) if (val(k)) n[k] = val(k);
    for (const k of ['watts', 'cable', 'every'] as const)
      if (val(k) || input(k).validity.badInput) n[k] = num(k);
    if (val('state') !== 'keep') n.enabled = val('state') === 'enable';
    if (!Object.keys(n).length) throw Error('Enter values to apply to the selection.');
    return n;
  }
  function candidate() {
    if (!snap.patch.valid) throw Error(snap.patch.errors[0]);
    if (source.desk) remapDesk(source, snap.fixtures);
    const show = validateShow({ ...source, fixtures: snap.fixtures });
    checkAccentPatch(source, new Map(snap.fixtures.map(f => [f.id, f])));
    serializeTourShow(show);
    return show;
  }
  async function ask() {
    if (job) {
      cancelAI();
      status('AI request canceled.');
      return;
    }
    const brief = val('brief');
    if (!brief) throw Error('Describe what to change in this selection.');
    const context = patchContext(snap.patch, need(), num('universe'), num('channel'));
    const request = (job = new AbortController());
    button('ask').textContent = 'Cancel draft';
    status('AI drafting commands…');
    try {
      const result = await localRequest('direct', { task: 'plan', brief, context }, request.signal);
      if (!active() || request.signal.aborted) return;
      if (
        !Array.isArray(result.commands) ||
        result.commands.some((v: unknown) => typeof v !== 'string' || /[\n\r]/.test(v))
      )
        throw Error('Invalid patch proposal.');
      const text = result.commands.join('\n');
      parsePatchCommands(text);
      input('lines').value = text;
      status('Review and edit the proposed commands, then stage them.');
    } catch (e) {
      if (!request.signal.aborted) error(e);
    } finally {
      if (job === request) cancelAI();
    }
  }
  async function read(file: File, mode: boolean) {
    const original = snap;
    if (mode) {
      const loaded = await new ProfileDesk().parse(file);
      if (!active()) return;
      if (!loaded.length) throw Error('No profiles in this file.');
      invalidateRoutes();
      profiles(loaded);
      panel('mode');
      status('Imported ' + loaded.length + ' modes. Check the channel mapping.');
      return;
    }
    if (file.size > 16 * 1024 * 1024) throw Error('Use a worksheet up to 16 MiB.');
    const data = await file.text();
    if (!active()) return;
    if (snap !== original || merge) throw Error('Draft changed. Import the sheet again.');
    const rows = readWorksheet(snap.fixtures, data);
    if (!rows.length) {
      status('Worksheet matches this draft.');
      return;
    }
    cancelAI();
    merge = { rows, accept: new Set(rows.flatMap((r, i) => (r.conflict ? [] : [i]))) };
    changeTab('changes');
    status('Review each incoming field. Check marks accept incoming values.');
  }
  function close() {
    if ((merge || snap.modified.size || job) && !confirm('Discard the current patch draft and return?'))
      return;
    root.close();
  }

  function action(id: string, ev: MouseEvent) {
    const [key, index] = id.split(':'),
      n = Number(index);
    if (merge && !['merge', 'accept', 'all', 'none', 'safe', 'cancel', 'close', 'prev', 'next'].includes(key))
      return;
    if (Object.hasOwn(psTabs, key)) return changeTab(key as keyof typeof psTabs);
    if (Object.hasOwn(psTools, key)) return panel(key as keyof typeof psTools);
    const fixtures = snap.fixtures;
    const csv = (name: string, data: string) =>
      download(source.name + ' · ' + name + '.csv', data, 'text/csv;charset=utf-8');
    switch (key) {
      case 'filter':
        filter = index;
        input('query').value = '';
        page = 0;
        if (tab === 'changes') tab = 'map';
        refresh();
        status(
          visible.length === 1
            ? 'One matching fixture · Use Select to replace the selection.'
            : 'Showing ' + visible.length + ' fixtures · Use Select all to replace the selection.',
        );
        return;
      case 'files':
        q('files').hidden = !q('files').hidden;
        return;
      case 'upload':
        return input('worksheet').click();
      case 'export':
        return csv('Worksheet', worksheet(fixtures));
      case 'subset':
        return csv('Selection', worksheet(fixtures, need()));
      case 'csv':
        return csv('Patch', exportCsv(fixtures));
      case 'json':
        return download(source.name + '.show.json', serializeTourShow(candidate()));
      case 'undo':
        return history(true);
      case 'redo':
        return history(false);
      case 'sample':
        sampling = !sampling;
        map();
        status(
          sampling
            ? 'Offline sample · Cue, master and group levels with ' + SYNTH_STUDY + '. No live overrides or playback takes.'
            : 'Showing channel assignments.',
        );
        return;
      case 'bytes': {
        if (!bytes) return;
        const cue = source.cues[+val('cue')];
        const data: (number | string)[][] = [
          [
            'Cue',
            'Percent',
            'Blackout',
            'Universe',
            'Channel',
            'Value',
            'Fixture',
            'Parameter',
            'Audio model',
          ],
        ];
        currentGrid.slots.forEach(({ index, name }, j) =>
          data.push([
            cue.name,
            +val('fraction'),
            checked('blackout') ? 'Yes' : 'No',
            universe,
            j + 1,
            bytes![j],
            fixtures[index]?.name ?? '',
            name,
            SYNTH_STUDY,
          ]),
        );
        return csv('Cue ' + (+val('cue') + 1) + ' U' + universe + ' DMX sample', writeCsv(data));
      }
      case 'prevU':
        universe = snap.patch.universes.findLast((u) => u < universe) ?? universe;
        return map();
      case 'nextU':
        universe = snap.patch.universes.find((u) => u > universe) ?? universe;
        return map();
      case 'u':
        universe = n;
        return map();
      case 'findU':
        jump(need()[0], true);
        refresh();
        q('table').querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
        return;
      case 'inU':
        return choose(inUniverse());
      case 'slot': {
        const slot = currentGrid.slots[n];
        if (slot.index >= 0) {
          if (slot.overlap) {
            filter = 'error';
            input('query').value = '';
            page = 0;
          }
          pick(slot.index, ev.ctrlKey || ev.metaKey, ev.shiftKey, false);
          q('slot').textContent = currentGrid.titles[n];
          if (ev.detail === 0) {
            button('slot:0').tabIndex = -1;
            const target = button('slot:' + n);
            target.tabIndex = 0;
            target.focus({ preventScroll: true });
          }
          return;
        }
        cancelAI();
        invalidateRoutes();
        input('universe').value = String(universe);
        input('channel').value = String(n + 1);
        panel('route');
        status('Route start set to ' + address(universe, n + 1) + ' · Click Route selection to stage.');
        return;
      }
      case 'select':
        return choose(visible, true);
      case 'clear':
        return choose([]);
      case 'range': {
        const ids = new Set(resolveMask(val('range'), fixtures));
        filter = 'all';
        input('query').value = '';
        const rows = facets.by.all.filter((i) => ids.has(fixtures[i].id));
        page = Math.floor(rows[0] / pageSize);
        if (tab === 'changes') tab = 'map';
        choose(rows, true);
        q('table').querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
        return;
      }
      case 'toggle':
        return pick(n, true, ev.shiftKey);
      case 'prev':
        page--;
        return list();
      case 'next':
        page++;
        return list();
      case 'compare':
      case 'compareMode':
        return compare(key === 'compareMode');
      case 'policy': {
        input('policy').value = index;
        modes();
        root
          .querySelectorAll<HTMLElement>('[data-ps^="policy:"]')
          .forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.ps === id)));
        status('Placement set. ' + (tool === 'mode' ? 'Replace modes' : 'Route selection') + ' to stage it.');
        return;
      }
      case 'place':
        return stage(placeFixtures(fixtures, need(), placement()));
      case 'swap': {
        const rows = need(),
          next = swapModes(fixtures, rows, profile(), checked('retain'));
        return stage(checked('repatch') ? placeFixtures(next, rows, placement()) : next);
      }
      case 'write':
        return stage(annotate(fixtures, need(), details()));
      case 'importMode':
        return input('modeFile').click();
      case 'ask':
        void ask().catch(error);
        return;
      case 'sampleRoute':
      case 'sampleMode':
      case 'sampleNotes': {
        const route =
          'patch ' + address(num('universe'), num('channel')) + ' pack snake gap 2 limit 0 together';
        cancelAI();
        input('lines').value =
          key === 'sampleRoute'
            ? route
            : key === 'sampleMode'
              ? 'mode rivale-42\n' + route
              : 'label Stage left\ncircuits LX every 8';
        return;
      }
      case 'run':
        return stage(runPatchCommands(fixtures, need(), val('lines')));
      case 'accept':
        if (!merge) return;
        if (merge.accept.has(n)) merge.accept.delete(n);
        else merge.accept.add(n);
        q('review').innerHTML = reviewBar(snap, options?.songs, merge);
        button('merge').disabled = !merge.accept.size;
        return;
      case 'all':
      case 'safe':
      case 'none':
        if (!merge) return;
        merge.accept = new Set(
          merge.rows.flatMap((r, i) => (key === 'all' || (key === 'safe' && !r.conflict) ? [i] : [])),
        );
        list(true);
        return;
      case 'cancel':
        merge = undefined;
        changeTab('map');
        status('Worksheet canceled.');
        return;
      case 'merge': {
        if (!merge?.accept.size) return;
        const accepted = merge.rows.filter((_, i) => merge!.accept.has(i));
        const next = applyWorksheet(fixtures, accepted);
        merge = undefined;
        filter = 'all';
        input('query').value = '';
        selected = new Set(accepted.map((c) => c.index));
        anchor = indices()[0];
        stage(next);
        changeTab('changes');
        return;
      }
      case 'review':
        return changeTab('changes');
      case 'apply':
        if (tab !== 'changes' || !snap.modified.size || merge) return;
        save(candidate());
        root.close();
        return;
      case 'close':
        return close();
    }
  }

  if (options) document.body.append(root);
  document.body.classList.add('ps-open');
  root.className = 'ps-dialog';
  root.setAttribute('aria-label', 'Patch studio');
  root.innerHTML = psView(source, options?.songs, isLauncher());
  root.addEventListener(
    'close',
    () => {
      cancelAI();
      lifecycle.abort();
      document.body.classList.remove('ps-open');
      root.className = '';
      root.removeAttribute('aria-label');
      root.removeAttribute('data-tab');
      root.replaceChildren();
      if (options) root.remove();
    },
    { once: true },
  );
  root.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      close();
    },
    { signal },
  );
  root.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      const el = e.target as HTMLElement;
      const target = el.closest<HTMLElement>('[data-ps]')?.dataset.ps;
      if (target !== 'files') q('files').hidden = true;
      if (target) {
        attempt(() => action(target, e));
        return;
      }
      const row = el.closest<HTMLElement>('[data-fi]');
      if (row && !el.closest('input,select'))
        pick(Number(row.dataset.fi), e.ctrlKey || e.metaKey, e.shiftKey);
    },
    { signal },
  );
  root.addEventListener(
    'input',
    (e) => {
      const el = e.target as HTMLInputElement;
      if (el.closest('#ps-route,#ps-mode')) invalidateRoutes();
      if (el === input('query')) {
        page = 0;
        list();
      }
      if (el === input('fraction')) q('percent').textContent = val('fraction') + '%';
      if (job && ['brief', 'lines', 'universe', 'channel'].some((k) => input(k) === el)) {
        cancelAI();
        status('AI request canceled because the input changed.');
      }
    },
    { signal },
  );
  root.addEventListener(
    'change',
    (e) => {
      const el = e.target as HTMLInputElement;
      if (el === input('cue') || el === input('fraction') || el === input('blackout')) return map();
      if (el === input('u'))
        return attempt(() => {
          universe = num('u');
          map();
        });
      if (el === input('profile')) {
        input('retain').checked = false;
        q('model').innerHTML = psModel(profile());
      }
      if (el === input('modeFile') || el === input('worksheet')) {
        const file = el.files?.[0];
        el.value = '';
        if (file) void read(file, el === input('modeFile')).catch(error);
        return;
      }
      if (el.dataset.psCell) {
        const [number, field] = el.dataset.psCell.split(':'),
          index = +number,
          key = field as SheetKey;
        const f = snap.fixtures[index],
          before = f[key];
        try {
          if (typeof before === 'number' && !el.value.trim())
            throw Error('Enter a number for ' + sheetFields[key] + '.');
          const after = typeof before === 'number' ? Number(el.value) : el.value.trim();
          stage(applyWorksheet(snap.fixtures, [{ index, key, before, after, conflict: false }]), true);
          el.value = String(after);
        } catch (e) {
          el.value = String(before);
          error(e);
        }
        return;
      }
      modes();
    },
    { signal },
  );
  root.addEventListener(
    'keydown',
    (e) => {
      e.stopPropagation();
      const el = e.target as HTMLElement;
      const modified = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape' && !q('files').hidden) {
        e.preventDefault();
        q('files').hidden = true;
        button('files').focus();
        return;
      }
      if (el === input('range') && e.key === 'Enter') {
        e.preventDefault();
        button('range').click();
        return;
      }
      if (el.dataset.psCell && (e.key === 'Enter' || e.key === 'Tab')) {
        const fields = Array.from(root.querySelectorAll<HTMLElement>('[data-ps-cell]'));
        const index =
          fields.indexOf(el) +
          (e.shiftKey ? -1 : 1) * (e.key === 'Tab' ? 1 : Object.keys(sheetFields).length);
        if (index >= 0 && index < fields.length) {
          e.preventDefault();
          el.blur();
          root.querySelectorAll<HTMLElement>('[data-ps-cell]')[index]?.focus();
          return;
        }
      }
      if (el.matches('input,select,textarea')) return;
      if (modified && ['y', 'z'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        if (!merge) history(e.key.toLowerCase() === 'z' && !e.shiftKey);
        return;
      }
      if (el.dataset.ps?.startsWith('slot:')) {
        const step = (
          { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -32, ArrowDown: 32 } as Record<string, number>
        )[e.key];
        if (step) {
          e.preventDefault();
          const j = Number(el.dataset.ps.split(':')[1]) + step;
          if (j >= 0 && j < 512) {
            el.tabIndex = -1;
            const next = button('slot:' + j);
            next.tabIndex = 0;
            next.focus();
            q('slot').textContent = currentGrid.titles[j];
          }
        }
      }
    },
    { signal },
  );
  q('grid').addEventListener(
    'pointerover',
    (e) => {
      const id = (e.target as HTMLElement).dataset.ps;
      if (id) q('slot').textContent = currentGrid.titles[+id.split(':')[1]];
    },
    { signal },
  );
  q('filters').innerHTML = facets.html;
  profiles();
  panel(tool);
  refresh();
  status('Click to select · Shift for a range · Ctrl / ⌘ to toggle');
  root.showModal();
}
