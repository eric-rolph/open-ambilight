import { dialog, icon, open, opts } from './ui';
import { maxTake, type TakeEvent } from './executors';
import { attributeLabel, rowAttributes, type Attribute } from './tracking';
import { inactiveReclaim } from './executorRuntime';
import { validateShow, type Show } from './model';
import './takeEditor.css';

const actions: Record<TakeEvent['action'], string> = {
  go: 'GO',
  assert: 'Assert tracking',
  reclaim: 'Assert selection',
  off: 'Off',
  level: 'Level',
  bump: 'Bump',
  temp: 'Temp',
  swop: 'Swop',
  release: 'Release',
};
const pageLength = 24;

/** Edit an isolated event list. Only Jump interacts with the transport. */
export function openTakeEditor(s: Show, save: (next: Show) => void, seek: (t: number) => void): void {
  const bank = [...(s.executors ?? [])].sort((a, b) => a.slot - b.slot);
  if (!bank.length) {
    open('Edit recorded take', '<p>Create a playback first, then add events to its recording.</p>', true);
    return;
  }
  const draft = (s.take ?? []).map((event) => ({ ...event }));
  const selected = new Set<TakeEvent>();
  const byId = new Map(bank.map((x) => [x.id, x]));
  const bySlot = new Map(bank.map((x) => [x.slot, x]));
  const names = Object.fromEntries(bank.map((x) => [x.slot, x.slot + ' · ' + x.name]));
  const fixtureNames = new Map(s.fixtures.map((f, i) => [f.id, i + 1 + ' · ' + f.name]));
  const targets = new Map<string, Map<string, Set<Attribute>>>();
  function choices(executor: string) {
    let available = targets.get(executor);
    if (available) return available;
    available = new Map();
    for (const q of byId.get(executor)!.steps) {
      for (const [id, row] of Object.entries(q.tracking ?? {})) {
        for (const k of rowAttributes(row)) if (row[k]!.value !== null) {
          if (!available.has(id)) available.set(id, new Set());
          available.get(id)!.add(k);
        }
      }
    }
    targets.set(executor, available);
    return available;
  }
  function selection(e: TakeEvent, n: number) {
    if (e.action !== 'reclaim') return '';
    const map = choices(e.executor);
    const fixture = e.target?.fixture;
    const attrs = fixture && map.get(fixture);
    const names = [...map.keys()].map((id) => [id, fixtureNames.get(id)!]);
    const missing = fixture && !attrs;
    if (missing) names.unshift([fixture, fixtureNames.get(fixture)! + ' · no moves']);
    const keys = [...(attrs || [])];
    if (e.target && e.target.attr !== 'all' && !keys.includes(e.target.attr)) keys.unshift(e.target.attr);
    const parameters = Object.fromEntries(keys.map((k) => [k, attributeLabel(k) + (attrs && attrs.has(k) ? '' : ' · no move')]));
    return `<select data-edit="fixture" aria-label="Assert fixture for event ${n}">
      ${opts({'': 'Fixture…', ...Object.fromEntries(names)}, fixture ?? '')}</select>
      <select data-edit="attribute" aria-label="Assert parameter for event ${n}" ${fixture ? '' : 'disabled'}>
      ${opts({all: 'All tracked', ...parameters}, e.target?.attr ?? 'all')}</select>`;
  }
  const capacity = maxTake.toLocaleString('en-US');
  let page = 0;
  open(
    'Edit recorded take',
    `<div class="take-editor">
    <div class="take-tools">
      <button type="button" class="box" id="take-add">${icon('Plus')}Add event</button>
      <button type="button" class="box" id="take-sort">${icon('ListMusic')}Sort by time</button>
      <span class="take-spacer"></span>
      <label>Offset (s) <input id="take-shift" type="number" step="any" value="0" required></label>
      <button type="button" class="box" id="take-offset">Shift all</button>
    </div>
    <div class="take-help">Times run from 0 to ${s.duration} seconds. Select rows to shift only those events. Tied events keep their order.
      Assert selection reclaims only values active on that playback at the event time.</div>
    <div class="take-grid" role="region" aria-label="Recorded playback events" tabindex="0">
      <table><thead><tr>
        <th scope="col"><input id="take-page-check" type="checkbox" aria-label="Select this page"></th>
        <th scope="col">#</th><th scope="col">Time (s)</th><th scope="col">Slot · Playback</th>
        <th scope="col">Action</th><th scope="col">Level (%)</th><th scope="col">Tools</th>
      </tr></thead><tbody id="take-rows"></tbody></table>
    </div>
    <div class="take-tools">
      <span id="take-count" role="status"></span>
      <button type="button" id="take-clear">Clear selection</button>
      <span class="take-spacer"></span>
      <button type="button" id="take-prev" aria-label="Previous page">${icon('ChevronRight')}</button>
      <label>Page <select id="take-page"></select></label>
      <button type="button" id="take-next" aria-label="Next page">${icon('ChevronRight')}</button>
    </div>
    <div class="take-tools take-end">
      <span id="take-notice" role="alert"></span>
      <button type="button" id="take-cancel">Cancel</button>
      <button type="button" class="primary" id="take-save">${icon('Check')}Apply take</button>
    </div>
 </div>`,
    true,
  );
  const el = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#take-' + id)!;
  const btn = (id: string) => el<HTMLButtonElement>(id);
  const rows = el('rows'),
    pager = el<HTMLSelectElement>('page'),
    offset = el<HTMLInputElement>('shift'),
    pageCheck = el<HTMLInputElement>('page-check'),
    notice = el('notice');
  const first = () => page * pageLength;
  const visible = () => draft.slice(first(), first() + pageLength);
  function tell(text = '', error = false) {
    notice.classList.toggle('take-error', error);
    notice.textContent = text;
  }
  function update() {
    const items = visible(),
      count = items.filter((e) => selected.has(e)).length;
    const span = draft.length ? `${first() + 1}–${first() + items.length} of ` : '';
    el('count').textContent =
      span + draft.length + ' events' + (selected.size ? ' · ' + selected.size + ' selected' : '');
    pageCheck.indeterminate = !!count && count !== items.length;
    pageCheck.checked = !!count && count === items.length;
    pageCheck.disabled = !draft.length;
    btn('offset').disabled = !draft.length;
    btn('offset').textContent = selected.size ? 'Shift ' + selected.size + ' selected' : 'Shift all';
    btn('clear').hidden = !selected.size;
    btn('add').disabled = draft.length >= maxTake;
    btn('sort').disabled = draft.length < 2;
    btn('prev').disabled = page === 0;
    btn('next').disabled = first() + pageLength >= draft.length;
  }
  function row(e: TakeEvent, index: number) {
    const n = index + 1,
      slot = byId.get(e.executor)!.slot,
      level = e.action === 'level';
    const tool = (action: string, title: string, glyph: Parameters<typeof icon>[0]) =>
      `<button type="button" data-tool="${action}" title="${title}" aria-label="${title} event ${n}" ${action === 'duplicate' && draft.length >= maxTake ? 'disabled' : ''}>${icon(glyph, 15)}</button>`;
    return `<tr data-index="${index}">
   <td><input data-edit="select" type="checkbox" aria-label="Select event ${n}" ${selected.has(e) ? 'checked' : ''}></td>
   <th scope="row">${n}</th>
   <td><input data-edit="time" aria-label="Time in seconds for event ${n}" type="number" step="any" min="0" max="${s.duration}" required value="${e.at}"></td>
   <td><select data-edit="slot" aria-label="Playback slot for event ${n}">${opts(names, slot)}</select><section class="take-target">${selection(e, n)}</section></td>
   <td><select data-edit="action" aria-label="Action for event ${n}">${opts(actions, e.action)}</select></td>
   <td><input data-edit="level" aria-label="Level percent for event ${n}" type="number" step="any" min="0" max="100" required value="${level ? Number((e.value! * 100).toFixed(6)) : ''}" ${level ? '' : 'disabled'}></td>
   <td><div>${tool('jump', 'Jump to', 'SkipForward')}${tool('duplicate', 'Duplicate', 'Copy')}${tool('remove', 'Remove', 'Trash2')}</div></td>
  </tr>`;
  }
  function render(focusIndex?: number) {
    const pages = Math.max(1, Math.ceil(draft.length / pageLength));
    page = focusIndex === undefined ? Math.min(page, pages - 1) : Math.floor(focusIndex / pageLength);
    if (pager.options.length !== pages) {
      pager.innerHTML = Array.from(
        { length: pages },
        (_, i) => `<option value="${i}">${i + 1} / ${pages}</option>`,
      ).join('');
    }
    pager.value = String(page);
    rows.innerHTML =
      visible()
        .map((e, i) => row(e, first() + i))
        .join('') || '<tr><td colspan="7">No events yet. Add an event to begin.</td></tr>';
    update();
    if (focusIndex !== undefined && draft.length) {
      rows.querySelector<HTMLInputElement>(`tr[data-index="${focusIndex}"] [data-edit="time"]`)?.focus();
    } else {
      rows.closest('.take-grid')!.scrollTop = 0;
    }
  }
  // Validate visible inputs before changing page. Invalid transient entries
  // remain editable and never get silently coerced to zero.
  function valid(ignore?: HTMLElement) {
    tell();
    const issue = Array.from(rows.querySelectorAll<HTMLInputElement>('input:invalid')).find(
      (input) => !ignore?.contains(input),
    );
    if (!issue) return true;
    issue.focus();
    issue.reportValidity();
    tell('Check the highlighted value.', true);
    return false;
  }
  function navigate(destination: number) {
    if (!valid()) {
      pager.value = String(page);
      return;
    }
    page = destination;
    render();
  }
  pager.onchange = () => navigate(Number(pager.value));
  btn('prev').onclick = () => navigate(page - 1);
  btn('next').onclick = () => navigate(page + 1);
  function syncSelection() {
    for (const box of Array.from(rows.querySelectorAll<HTMLInputElement>('[data-edit="select"]')))
      box.checked = selected.has(draft[Number(box.closest('tr')!.dataset.index)]);
    update();
  }
  pageCheck.onchange = () => {
    for (const e of visible())
      if (pageCheck.checked) selected.add(e);
      else selected.delete(e);
    syncSelection();
  };
  btn('clear').onclick = () => {
    selected.clear();
    syncSelection();
  };
  rows.oninput = (event) => {
    const input = event.target as HTMLInputElement;
    const tr = input.closest('tr')!;
    const e = draft[Number(tr.dataset.index)];
    const drawTarget = () => {
      tr.querySelector('.take-target')!.innerHTML = selection(e, Number(tr.dataset.index) + 1);
    };
    tell();
    switch (input.dataset.edit) {
      case 'select':
        if (input.checked) selected.add(e);
        else selected.delete(e);
        update();
        break;
      case 'slot':
        e.executor = bySlot.get(Number(input.value))!.id;
        drawTarget();
        break;
      case 'fixture':
        if (input.value) {
          const attrs = choices(e.executor).get(input.value);
          if (attrs) e.target = { fixture: input.value, attr: attrs.values().next().value! };
        } else delete e.target;
        drawTarget();
        break;
      case 'attribute':
        if (e.target) e.target = { ...e.target, attr: input.value as Attribute | 'all' };
        break;
      case 'time':
        e.at = input.valueAsNumber;
        break;
      case 'action': {
        e.action = input.value as TakeEvent['action'];
        if (e.action !== 'reclaim') delete e.target;
        drawTarget();
        const field = tr.querySelector<HTMLInputElement>('[data-edit="level"]')!;
        field.disabled = e.action !== 'level';
        if (field.disabled) {
          delete e.value;
          field.value = '';
        } else {
          e.value = byId.get(e.executor)!.level;
          field.value = String(Number((e.value * 100).toFixed(6)));
        }
        break;
      }
      case 'level':
        e.value = input.valueAsNumber / 100;
        break;
    }
  };
  rows.onclick = (event) => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    const tr = button.closest('tr')!,
      i = Number(tr.dataset.index),
      e = draft[i];
    const tool = button.dataset.tool;
    if (!valid(tool === 'remove' ? tr : undefined)) return;
    if (tool === 'jump') {
      seek(e.at);
      tell('Playhead moved to ' + e.at + ' s.');
    } else if (tool === 'duplicate' && draft.length < maxTake) {
      draft.splice(i + 1, 0, { ...e });
      render(i + 1);
    } else if (tool === 'remove') {
      selected.delete(e);
      draft.splice(i, 1);
      if (draft.length) render(Math.min(i, draft.length - 1));
      else {
        render();
        btn('add').focus();
      }
    }
  };
  btn('add').onclick = () => {
    if (!valid() || draft.length >= maxTake) return;
    const last = draft.at(-1);
    draft.push({
      at: last ? Math.min(s.duration, last.at + 1) : 0,
      executor: last?.executor ?? bank[0].id,
      action: 'go',
    });
    render(draft.length - 1);
  };
  btn('offset').onclick = () => {
    if (!valid() || !offset.reportValidity()) return;
    const events = selected.size ? [...selected] : draft;
    const delta = offset.valueAsNumber;
    if (!delta) return;
    // Avoid sorting 0.1 + 0.2 after an event recorded at exactly 0.3 s.
    const positions = events.map((e) => Number((e.at + delta).toFixed(9)));
    if (positions.some((t) => t < -1e-9 || t > s.duration + 1e-9)) {
      tell('This shift would move an event outside the show.', true);
      offset.focus();
      return;
    }
    events.forEach((e, i) => {
      e.at = Math.min(s.duration, Math.max(0, positions[i]));
    });
    render();
    tell('Shifted ' + events.length + (events.length === 1 ? ' event.' : ' events.') + ' Sort to review.');
  };
  btn('sort').onclick = () => {
    if (!valid()) return;
    draft.sort((a, b) => a.at - b.at);
    render();
    tell('Sorted by time.');
  };
  btn('cancel').onclick = () => dialog.close();
  btn('save').onclick = () => {
    if (!valid()) return;
    try {
      for (const [i, e] of draft.entries()) if (e.action === 'reclaim') {
        const attrs = e.target && choices(e.executor).get(e.target.fixture);
        if (!attrs || !e.target || (e.target.attr !== 'all' && !attrs.has(e.target.attr))) {
          render(i);
          return tell('Event ' + (i + 1) + ' needs a fixture and a parameter programmed on this playback.', true);
        }
      }
      const next = { ...s, take: [...draft].sort((a, b) => a.at - b.at) };
      validateShow(next);
      const inactive = inactiveReclaim(next);
      if (inactive) {
        const i = draft.indexOf(inactive);
        render(i);
        return tell('Event ' + (i + 1) + ' has no active claim at this time. Check GO, release and step timing.', true);
      }
      save(next);
      dialog.close();
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Check the recording.', true);
    }
  };
  render();
  if (draft.length >= maxTake) tell('The take is at its limit of ' + capacity + ' events.');
}
