import { cueDuration } from './transition';
import { byId, esc, icon, dialog, pad, clock } from './ui';
import { validateShow, clamp, type Show } from './model';
import { cameraAngles } from './gpu/camera';
import { swatches } from './arcGraph';
import { followsArcColor } from './arcColor';
import {
  allUses,
  applyPalette,
  linkLayer,
  unlinkLayer,
  makeEntry,
  syncLibrary,
  validateLibrary,
  libraryKinds,
  usesOf,
  maxLibrary,
  type LibraryEntry,
  type LibraryKind,
  type Use,
} from './library';
import {
  collect,
  pools,
  matches,
  lead,
  destinations,
  freshName,
  title,
  member,
  removeEntry,
  copyEntry,
  type PaletteScope,
} from './paletteDesk';
import { detail, tap, select, numeric, swatch, symbols, libraryFields, bindFields } from './libraryFields';
import { bindPrompt, promptField } from './palettePrompt';
import { recordEdits } from './programFields';
import './library.css';
const kinds = Object.keys(libraryKinds) as LibraryKind[];
const summary = (s: Show) => JSON.stringify({ cues: s.cues, executors: s.executors, library: s.library });
const count = (n: number, key: string) => n + ' ' + key + (n === 1 ? '' : 's');

export function openLibrary(
  s: Show,
  cueIndex: number,
  layerIndex: number,
  initial: string | undefined,
  save: (draft: Show, idx: number, layer: number, slot: number) => void,
) {
  const draft = structuredClone(s);
  const opening = summary(s);
  let index = cueIndex,
    layer = layerIndex,
    slot = 0,
    step = 0;
  let id =
    initial ??
    draft.library?.find((e) => Object.values(s.cues[index].layers[layer].links ?? {}).includes(e.id))?.id ??
    draft.library?.[0]?.id;
  let tab: LibraryKind | 'all' = 'all';
  let search = '',
    create: LibraryKind = draft.library?.find((e) => e.id === id)?.kind ?? 'color';
  const scope: PaletteScope = { pool: 'one', match: 'lead', first: 1, last: s.cues.length };
  let usagePage = 0;
  const focus = () => member(draft, slot, slot ? step : index, layer);
  const entry = () => draft.library?.find((e) => e.id === id);
  const records = () => draft.library ?? [];
  const snapshot = () => ({ data: summary(draft), id });
  let current = snapshot();
  const undo: ReturnType<typeof snapshot>[] = [],
    redo: typeof undo = [];
  let trial: Show | undefined,
    preview = 'draft',
    camera = 'current',
    play = true,
    age = 0,
    last = 0,
    stamp = 0;
  function invalidate() {
    trial = undefined;
    if (preview === 'original') preview = 'draft';
  }
  const q = <T extends HTMLElement = HTMLElement>(key: string) => byId<T>('lp-' + key);
  const input = (k: string) => q<HTMLInputElement>(k);
  function warn(message: unknown) {
    q('warn').textContent = message instanceof Error ? message.message : String(message);
  }
  function listLabels() {
    const uses = new Map<string, number>();
    for (const { layer } of allUses(draft))
      for (const value of Object.values(layer.links ?? {})) uses.set(value, (uses.get(value) ?? 0) + 1);
    return uses;
  }
  function checkpoint(attributed = false) {
    validateLibrary(draft);
    if (!attributed) recordEdits(JSON.parse(current.data), draft, 'operator');
    const next = snapshot();
    if (next.data !== current.data) {
      undo.push(current);
      let used = 0;
      for (let i = undo.length - 1; i >= 0; i--) {
        used += undo[i].data.length;
        if (i < undo.length - 1 && (used > 16000000 || undo.length - i > 30)) {
          undo.splice(0, i + 1);
          break;
        }
      }
      redo.length = 0;
    }
    current = next;
    buttons();
  }
  function buttons() {
    input('apply').disabled = current.data === opening;
    input('undo').disabled = !undo.length;
    input('redo').disabled = !redo.length;
    q('change').textContent = current.data === opening ? 'Preview only' : 'Unsaved changes';
  }
  function restore(forward: boolean) {
    const to = (forward ? redo : undo).pop();
    if (!to) return;
    (forward ? undo : redo).push(current);
    current = to;
    const values = JSON.parse(to.data);
    draft.cues = values.cues;
    draft.library = values.library;
    draft.executors = values.executors;
    id = to.id ?? records()[0]?.id;
    preview = 'draft';
    search = '';
    tab = 'all';
    usagePage = 0;
    draw();
  }
  const times = () => ({
    start: draft.cues[index].time,
    len: (draft.cues[index + 1]?.time ?? draft.duration) - draft.cues[index].time,
  });
  function resetTime() {
    const { len } = times();
    age = Math.min(len * 0.45, cueDuration(draft.cues[index]) + 0.45);
    last = 0;
  }
  resetTime();
  const t = (value: string, label: string) => tap(value, label, undefined, label);
  dialog.className = 'lp-dialog';
  dialog.setAttribute('aria-label', 'Shared palettes');
  document.body.classList.add('lp-open');
  dialog.dataset.pane = 'bank';
  dialog.innerHTML = `
 <div class="lp-head">
 <h2>${icon('Layers', 19)}<span>Shared </span>Palettes</h2>
 <div class="lp-row lp-history">${tap('undo', 'Undo palette edit', 'Undo2').replace('<button', '<button id="lp-undo"')}${tap('redo', 'Redo palette edit', 'Redo2').replace('<button', '<button id="lp-redo"')}</div>
 <small id="lp-change"></small>
 <div id="lp-warn" role="alert"></div>
 <div class="lp-row lp-end">${tap('close', 'Cancel palette changes', 'X', 'Cancel')}<button class="primary" id="lp-apply" data-lib="apply">${icon('Check')}Apply<span> changes</span></button></div></div>
 <div class="lp-preview">
 <div class="lp-row lp-modes">${t('original', 'Original')}${t('draft', 'Draft')}${t('try', 'Try here')}</div>
 ${select('camera', 'Camera', { current: 'Current view', ...Object.fromEntries(cameraAngles.map((a, i) => [i, a.name])), pixels: 'Pixels', plan: 'Plan' }, camera, true)}
 </div>
 <div class="lp-viewport"><span id="lp-status"></span>
 <div class="lp-scrub">${tap('play', 'Play or pause preview', 'Pause')}<input type="range" id="lp-time" min="0" max="1" step=".001" aria-label="Preview cue time"><output id="lp-clock"></output></div></div>
 <div class="lp-tabs">${t('bank', 'Palettes')}${t('edit', 'Settings')}${t('targets', 'Link layers')}</div>
 <div class="lp-bank">
 <div id="lp-filters"></div>
 <input id="lp-search" aria-label="Find palettes" type="search" placeholder="Search palettes…">
 <div id="lp-list"></div>
 <div class="lp-new">
 <label>Store from the selected layer</label>
 <div class="lp-row">${select('create', 'Palette type', libraryKinds, create, true)}${tap('store', 'Store palette and link selected layer', 'Plus', 'Store', 'box')}</div>
 ${tap('collect', 'Find identical settings across the entire production', 'Sparkles', 'Collect repeats', 'box')}
 </div></div>
 <div class="lp-editor"><div id="lp-master"></div><div id="lp-fields"></div><div id="lp-uses"></div></div>
 <div class="lp-targets"><div id="lp-clips"></div><div id="lp-target"></div><div id="lp-link"></div></div>`;
  function filters() {
    q('filters').innerHTML = ['all', ...kinds]
      .map(
        (k) =>
          `<button type="button" data-lib="filter:${k}" aria-pressed="${tab === k}">${k === 'all' ? 'All' : libraryKinds[k as LibraryKind]}</button>`,
      )
      .join('');
  }
  function list() {
    const counts = listLabels(),
      items = records().filter(
        (e) =>
          (tab === 'all' || e.kind === tab) &&
          (!search || (e.name + ' ' + detail(e, draft)).toLowerCase().includes(search.toLowerCase())),
      );
    q('list').innerHTML =
      items
        .map(
          (
            e,
          ) => `<button type="button" data-lib="pick:${records().indexOf(e)}" aria-pressed="${e.id === id}" title="${esc(e.name + ' · ' + detail(e, draft))}">
     ${swatch(e)}<span><strong>${esc(e.name)}</strong><small>${pad(records().indexOf(e) + 1)} · ${libraryKinds[e.kind]}</small></span><em title="Linked layers">${counts.get(e.id) ?? 0}</em>
   </button>`,
        )
        .join('') ||
      (records().length
        ? '<small>No matching palettes.</small>'
        : `<div class="lp-empty">${icon('Layers', 24)}<b>One change, many cues</b><p>Store an attribute from the layer below or collect repeated settings from the whole show.</p></div>`);
  }
  let cancelPrompt: (() => void) | undefined;
  function inspect() {
    cancelPrompt?.();
    const e = entry();
    if (!e) {
      q('master').innerHTML =
        `<h3>Start a library</h3><p>Choose a cue and a layer, then store one part of its look. Link it to other layers to edit them together.</p>
   <div class="lp-choices">${kinds.map((k) => tap('store:' + k, 'Store ' + libraryKinds[k], symbols[k], libraryKinds[k], 'box')).join('')}</div>`;
      q('fields').innerHTML = q('uses').innerHTML = '';
      return;
    }
    const loc = focus();
    q('master').innerHTML =
      `<div class="lp-row"><h3>${icon(symbols[e.kind])}${libraryKinds[e.kind]} ${pad(records().indexOf(e) + 1)}</h3><div class="lp-end lp-row">
    ${tap('capture', 'Update palette from selected layer', 'Repeat2')}${tap('copy', 'Duplicate palette', 'Copy')}${tap('remove', 'Remove palette, keep current looks', 'Trash2')}</div></div>
    <input id="lp-name" aria-label="Palette name" maxlength="96" value="${esc(e.name)}" required>
     ${promptField(e)}`;
    cancelPrompt = bindPrompt(q('master'), draft, e, index, slot ? 0 : layer, (next) => {
      draft.library = next.library;
      draft.cues = next.cues;
      draft.executors = next.executors;
      checkpoint(true);
      preview = loc.layer.links?.[e.kind] === e.id ? 'draft' : 'try';
      draw();
      warn(e.name + ' updated in draft · ' + count(usesOf(draft, e.id).length, 'linked layer'));
    });
    const fields = q('fields');
    fields.innerHTML = libraryFields(draft, e, loc.layer);
    bindFields(
      fields,
      draft,
      e,
      loc.layer,
      (final) => {
        warn('');
        invalidate();
        syncLibrary(draft);
        if (e.kind === 'color' && loc.layer.links?.color !== e.id) preview = 'try';
        if (final) {
          checkpoint();
          list();
          targetBar();
        }
        modes();
      },
      warn,
    );
    uses();
  }
  function uses() {
    const e = entry();
    if (!e) return;
    const uses = usesOf(draft, e.id),
      page = 8;
    usagePage = clamp(usagePage, 0, Math.max(0, Math.ceil(uses.length / page) - 1));
    q('uses').innerHTML = `<div class="lp-row"><h3>${icon('Layers')}Linked layers · ${uses.length}</h3>
     <div class="lp-row lp-end">${usagePage ? tap('earlier', 'Earlier references', 'SkipBack') : ''}${uses.length > (usagePage + 1) * page ? tap('later', 'Later references', 'SkipForward') : ''}</div></div>
     ${
       uses
         .slice(usagePage * page, usagePage * page + page)
         .map(
           (u, i) =>
             `<button data-lib="jump:${usagePage * page + i}" aria-pressed="${focus().layer === u.layer}"><b>${u.executor ? 'P' + pad(u.executor.slot) + ' · ' + pad(u.step! + 1) : 'Q' + pad(draft.cues.indexOf(u.cue) + 1)}</b><span>${esc(u.cue.name)}<small>${esc(u.layer.name)}</small></span>${icon('ChevronRight', 13)}</button>`,
         )
         .join('') || '<p>No links yet. Try the palette on the selected layer, then choose Link.</p>'
     }`;
  }
  function modes() {
    const e = entry(),
      used = e && focus().layer.links?.[e.kind] === id;
    for (const b of dialog.querySelectorAll<HTMLButtonElement>('.lp-modes button')) {
      b.setAttribute('aria-pressed', String(b.dataset.lib === preview));
      b.disabled = b.dataset.lib === 'try' && (!e || !!used);
    }
    const p = focus();
    q('status').textContent =
      (preview === 'try' && e
        ? 'Trying ' + e.name + '  ·  '
        : preview === 'original'
          ? 'Original  ·  '
          : 'Draft  ·  ') +
      (slot ? 'Playback ' + slot + ' / ' + (step + 1) : 'Cue ' + pad(index + 1)) +
      '  ·  ' +
      p.cue.name;
  }
  function targetBar() {
    const loc = focus(),
      e = entry();
    const choices = slot ? loc.executor!.steps : draft.cues;
    const first = slot ? step : index;
    const y = q('clips'),
      offset = y.scrollLeft;
    y.innerHTML = choices
      .map((cue, i) => {
        const linked = e && cue.layers.some((l) => l.links?.[e.kind] === e.id);
        return `<button type="button" data-lib="cue:${i}" style="--ink:${swatches(cue)[1]}" class="${linked ? 'lp-latch' : ''}" aria-pressed="${first === i}" title="${esc(cue.name)}">${pad(i + 1)} · ${esc(cue.name)}</button>`;
      })
      .join('');
    y.scrollLeft = offset;
    const selected = y.querySelector<HTMLElement>('[aria-pressed=true]');
    if (
      selected &&
      (selected.offsetLeft < offset || selected.offsetLeft + selected.offsetWidth > offset + y.clientWidth)
    )
      y.scrollLeft = selected.offsetLeft - y.clientWidth / 2;
    const linked = Object.values(loc.layer.links ?? {}).length;
    q('target').innerHTML = `
   ${select('source', 'Source', { '0': 'Timeline', ...Object.fromEntries((draft.executors ?? []).filter((x) => !x.sequenceSource).map((x) => [x.slot, pad(x.slot) + ' · ' + x.name])) }, slot)}
   ${select('layer', 'Layer' + (linked ? ' · ' + linked + ' linked' : ''), Object.fromEntries(loc.cue.layers.map((l, i) => [i, pad(i + 1) + ' · ' + l.name])), layer)}
   ${select('scope', 'Apply to', pools, scope.pool)}
   ${scope.pool === 'one' ? '' : select('match', 'Match', matches, scope.match)}
   ${scope.pool === 'range' ? `<div class="lp-row">${numeric('first', 'First', scope.first, 1, draft.cues.length, '1')}${numeric('last', 'Last', scope.last, 1, draft.cues.length, '1')}</div>` : ''}`;
    links();
  }
  function links() {
    const e = entry(),
      loc = focus(),
      box = q('link');
    if (!e) {
      box.innerHTML = '<small>Choose an attribute to store from this layer.</small>';
      return;
    }
    const targets = destinations(draft, loc, e, scope);
    const old = loc.layer.links?.[e.kind],
      prev = records().find((v) => v.id === old);
    const linked = targets.filter((x) => x.layer.links?.[e.kind] === id).length;
    const overwrites = targets.filter((x) => x.layer.links?.[e.kind] && x.layer.links[e.kind] !== id).length;
    const n = targets.length - linked;
    const info =
      scope.pool === 'one'
        ? prev
          ? 'Linked to ' + prev.name
          : 'Local ' + libraryKinds[e.kind].toLowerCase()
        : targets.length + (targets.length === 1 ? ' match' : ' matches') + ' · ' + linked + ' linked';
    const caution =
      loc.executor && !loc.executor.motion && ['point', 'beam', 'move'].includes(e.kind)
        ? ' · Movement off on playback'
        : e.kind === 'color' && scope.pool === 'one' && linked && followsArcColor(loc.cue, loc.layer)
          ? ' · Follows arc'
          : '';
    box.innerHTML = `<small title="${esc(info + caution)}">${esc(info)}${overwrites ? ' · Replace ' + overwrites : ''}${caution}</small>
     <div class="lp-row lp-end">${linked ? tap('unlink', 'Unlink and keep current values', undefined, 'Unlink ' + linked, 'box') : ''}
     ${n ? tap('link', 'Link ' + n + ' layers', 'Layers', 'Link ' + n, 'primary') : ''}</div>`;
  }
  function draw() {
    warn('');
    trial = undefined;
    input('search').value = search;
    input('create').value = create;
    if (preview === 'try' && (!entry() || focus().layer.links?.[entry()!.kind] === id)) preview = 'draft';
    filters();
    list();
    inspect();
    targetBar();
    buttons();
    modes();
  }
  function activate(e: LibraryEntry, open = false) {
    id = e.id;
    create = e.kind;
    if (tab !== 'all') tab = e.kind;
    if (focus().layer.links?.[e.kind] !== id) preview = 'try';
    else preview = 'draft';
    search = '';
    usagePage = 0;
    draw();
    q('list').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    q('master').parentElement!.scrollTop = 0;
    if (open) pane('edit');
  }
  function pane(key: string) {
    dialog.dataset.pane = key;
    for (const b of dialog.querySelectorAll<HTMLButtonElement>('.lp-tabs button'))
      b.setAttribute('aria-pressed', String(b.dataset.lib === key));
  }
  function changed() {
    checkpoint();
    preview = 'draft';
    draw();
  }
  function pointTo(u: Use) {
    scope.pool = 'one';
    if (u.executor) {
      slot = u.executor.slot;
      step = u.step!;
    } else {
      slot = 0;
      index = draft.cues.indexOf(u.cue);
    }
    layer = u.index;
    resetTime();
    preview = 'draft';
    draw();
  }
  function store(k: LibraryKind) {
    if (records().length >= maxLibrary) throw Error('The library is full.');
    const l = focus().layer;
    const e = makeEntry(draft, k, freshName(draft, k, title(l, k)), l);
    (draft.library ??= []).push(e);
    linkLayer(l, e);
    id = e.id;
    checkpoint();
    activate(e, true);
  }
  function command(a: string) {
    const [key, v] = a.split(':'),
      e = entry();
    warn('');
    if (key === 'undo' || key === 'redo') return restore(key === 'redo');
    if (key === 'close') return dialog.close();
    if (key === 'apply') {
      if (dialog.querySelector(':invalid')) {
        (dialog.querySelector(':invalid') as HTMLInputElement).reportValidity();
        return;
      }
      save(validateShow(draft), index, layer, slot);
      dialog.close();
      return;
    }
    if (key === 'bank' || key === 'edit' || key === 'targets') return pane(key);
    if (key === 'play') {
      play = !play;
      last = 0;
      dialog.querySelector('[data-lib=play]')!.innerHTML = icon(play ? 'Pause' : 'Play', 15);
      return;
    }
    if (['original', 'draft', 'try'].includes(key)) {
      preview = key;
      trial = undefined;
      return modes();
    }
    if (key === 'filter') {
      tab = v as typeof tab;
      search = '';
      input('search').value = '';
      if (tab !== 'all') input('create').value = create = tab;
      filters();
      list();
      return;
    }
    if (key === 'pick') return activate(records()[+v], true);
    if (key === 'cue') {
      scope.pool = 'one';
      if (slot) step = +v;
      else index = +v;
      layer = 0;
      layer = lead(focus().cue);
      resetTime();
      preview = 'draft';
      return draw();
    }
    if (key === 'store') return store(v ? (v as LibraryKind) : create);
    if (key === 'collect') {
      const result = collect(draft, tab);
      if (!result.entries.length) throw Error('No more repeated settings in this category.');
      const next = result.entries.find((e) => e.kind === 'color') ?? result.entries[0];
      id = next.id;
      checkpoint();
      activate(next);
      warn('Linked ' + result.count + ' settings to ' + count(result.entries.length, 'palette') + '.');
      return;
    }
    if (!e) return;
    const loc = focus();
    if (key === 'earlier' || key === 'later') {
      usagePage += key === 'earlier' ? -1 : 1;
      return uses();
    }
    if (key === 'jump') return pointTo(usesOf(draft, e.id)[+v]);
    if (key === 'capture') {
      e.values = makeEntry(draft, e.kind, e.name, loc.layer).values;
      syncLibrary(draft);
      return changed();
    }
    if (key === 'copy') {
      if (records().length >= maxLibrary) throw Error('The library is full.');
      const next = copyEntry(draft, e);
      id = next.id;
      checkpoint();
      return activate(next);
    }
    if (key === 'remove') {
      removeEntry(draft, e);
      id = records().find((p) => p.kind === e.kind)?.id ?? records()[0]?.id;
      tab = 'all';
      search = '';
      return changed();
    }
    if (key === 'link' || key === 'unlink') {
      const dest = destinations(draft, loc, e, scope);
      for (const { cue, layer: l } of dest) {
        if (key === 'link') applyPalette(cue, l, e);
        else if (l.links?.[e.kind] === e.id) unlinkLayer(l, e.kind);
      }
      return changed();
    }
  }
  function click(ev: MouseEvent) {
    const a = (ev.target as Element).closest<HTMLElement>('[data-lib]')?.dataset.lib;
    if (!a) return;
    try {
      command(a);
    } catch (e) {
      warn(e);
    }
  }
  function edit(ev: Event) {
    const el = ev.target as HTMLInputElement;
    const k = el.id.slice(3),
      value = el.value;
    if (k === 'time') {
      age = +value * times().len;
      if (play) command('play');
      return;
    }
    if (k === 'search') {
      search = value;
      return list();
    }
    if (k === 'first' || k === 'last') {
      scope[k] = Number(value);
      links();
      return;
    }
    if (k === 'name' && ev.type === 'input') input('apply').disabled = false;
    if (ev.type !== 'change') return;
    const e = entry();
    try {
      if (k === 'name' && e) {
        warn('');
        buttons();
        const name = value.trim();
        if (
          !name ||
          records().some((p) => p.kind === e.kind && p !== e && p.name.toLowerCase() === name.toLowerCase())
        ) {
          el.value = e.name;
          throw Error('Enter a unique palette name.');
        }
        e.name = name;
        checkpoint();
        list();
        links();
        modes();
        return;
      }
      if (k === 'create') create = value as LibraryKind;
      if (k === 'camera') camera = value;
      if (k === 'scope') {
        scope.pool = value as PaletteScope['pool'];
        return targetBar();
      }
      if (k === 'match') {
        scope.match = value as PaletteScope['match'];
        return links();
      }
      if (k === 'source') {
        slot = +value;
        step = layer = 0;
        layer = lead(focus().cue);
        scope.pool = 'one';
        resetTime();
        preview = 'draft';
        draw();
      }
      if (k === 'layer') {
        scope.pool = 'one';
        layer = +value;
        preview = 'draft';
        draw();
      }
    } catch (e) {
      warn(e);
    }
  }
  function keys(ev: KeyboardEvent) {
    if (
      (ev.ctrlKey || ev.metaKey) &&
      ev.key.toLowerCase() === 'z' &&
      !(ev.target instanceof HTMLInputElement)
    ) {
      ev.preventDefault();
      restore(ev.shiftKey);
    }
  }
  dialog.addEventListener('click', click);
  dialog.addEventListener('input', edit);
  dialog.addEventListener('change', edit);
  dialog.addEventListener('keydown', keys);
  dialog.addEventListener(
    'close',
    () => {
      cancelPrompt?.();
      dialog.removeEventListener('click', click);
      dialog.removeEventListener('input', edit);
      dialog.removeEventListener('change', edit);
      dialog.removeEventListener('keydown', keys);
      document.body.classList.remove('lp-open');
      delete dialog.dataset.pane;
      dialog.classList.remove('lp-dialog');
    },
    { once: true },
  );
  pane('bank');
  draw();
  dialog.showModal();
  dialog
    .querySelector<HTMLElement>('#lp-list button[aria-pressed=true]')
    ?.scrollIntoView({ block: 'nearest' });
  function audition() {
    const e = entry();
    if (preview === 'original') return s;
    if (preview !== 'try' || !e) return draft;
    if (trial) return trial;
    const loc = focus(),
      copy = structuredClone(loc.cue);
    applyPalette(copy, copy.layers[layer], e);
    trial = { ...draft };
    if (slot)
      trial.executors = draft.executors?.map((x) =>
        x === loc.executor ? { ...x, steps: x.steps.map((c) => (c === loc.cue ? copy : c)) } : x,
      );
    else trial.cues = draft.cues.map((c) => (c === loc.cue ? copy : c));
    return trial;
  }
  return (now: number) => {
    const { start, len } = times();
    if (play && last) age = (age + Math.max(0, (now - last) / 1000)) % len;
    last = now;
    const at = clamp(start + age, start, start + len);
    if (now - stamp > 45) {
      stamp = now;
      input('time').value = String(age / len);
      input('time').style.setProperty('--pct', (age * 100) / len + '%');
      q('clock').textContent = clock(at, true);
    }
    return {
      show: audition(),
      at,
      index,
      camera,
      fixture: -1,
      running: play,
      executor: slot || undefined,
      executorStep: slot ? step + 1 : undefined,
    };
  };
}
