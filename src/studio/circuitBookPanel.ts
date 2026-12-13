import { groups, validateShow, type Show } from './model';
import { buildPatch } from './patch';
import { dialog, download, esc, icon } from './ui';
import {
  budgetLimit,
  changedFixture,
  changeCircuits,
  changeBudget,
  circuitBook,
  circuitCsv,
  circuitRows,
  readBudgets,
  writeBudgets,
  type Budgets,
  type Circuit,
  type CircuitDraft,
  type CircuitEdit,
  type CircuitRow,
} from './circuitBook';
import './circuitBook.css';

let sessionBudgets: Budgets = new Map();
const pageSize = 60;
const n = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 4 });
const button = (key: string, text: string, glyph?: Parameters<typeof icon>[0], title = text) =>
  `<button type="button" id="cc-${key}" title="${esc(title)}" aria-label="${esc(title)}">${glyph ? icon(glyph, 16) : ''}${esc(text)}</button>`;
const label = (name: string) => (name ? esc(name) : '<em>Unassigned</em>');

function circuitView(c: Circuit, index: number, active: boolean) {
  const limit = c.budget;
  const scale = limit === undefined ? 0 : Math.min(100, (c.watts / limit) * 100);
  return `<button class="cc-rail-item" type="button" data-cc="${index}" aria-pressed="${active}">
  <span><b>${label(c.key)}</b><small>${c.rows.length} ${c.rows.length === 1 ? 'fixture' : 'fixtures'}</small></span>
  <span><strong>${n(c.watts)} W</strong><small>${limit === undefined ? 'No budget' : 'of ' + n(limit) + ' W'}</small></span>
  ${limit === undefined ? '' : `<span class="cc-meter"><i class="${c.over ? 'cc-over' : ''}" style="width:${scale}%"></i></span>`}
  <div>${c.over ? `<mark>Over by ${n(c.watts - limit!)} W</mark>` : ''}${c.incomplete ? '<mark>Incomplete</mark>' : ''}${c.conflicts ? '<mark>Patch · ' + c.conflicts + '</mark>' : ''}</div>
  </button>`;
}

export function openCircuitBook(show: Show, apply: (next: Show) => void): void {
  const patch = buildPatch(show.fixtures);
  let draft: CircuitDraft = { fixtures: show.fixtures, budgets: sessionBudgets };
  const previous: CircuitDraft[] = [],
    future: CircuitDraft[] = [];
  const selected = new Set<string>();
  let key: string | undefined,
    page = 0,
    loading = false;
  let book = circuitBook(draft.fixtures, draft.budgets, patch),
    rows = book.rows;
  const root = dialog;
  const lifetime = new AbortController(),
    { signal } = lifetime;
  root.className = 'cc-dialog';
  root.setAttribute('aria-label', 'Circuit schedule');
  root.innerHTML = `<header><h2>${icon('Cable', 21)} Circuit schedule</h2><small title="${esc(show.name)}">${esc(show.name)}</small>
 <div class="cc-tools">${button('undo', '', 'Undo2', 'Undo schedule edit') + button('redo', '', 'Redo2', 'Redo schedule edit')}</div>
 <div class="cc-tools cc-files">${button('open', 'Load budgets', 'Upload') + button('export', 'Save budgets', 'Download') + button('csv', 'CSV', 'FileText', 'Download all circuits and fixtures as CSV')}</div>
 ${button('close', '', 'X', 'Close circuit schedule')}
 <input type="file" id="cc-file" accept=".json" hidden></header>
 <div id="cc-summary"></div>
 <div class="cc-work">
  <div class="cc-list"><div class="cc-label">Circuit totals</div><div id="cc-circuits"></div></div>
  <div class="cc-body">
   <div id="cc-budget-row"></div>
   <div class="cc-tools cc-filters">
    <input id="cc-search" type="search" aria-label="Search fixtures" placeholder="Name, group, address or #number">
    <select id="cc-filter" aria-label="Filter schedule"><option value="all">All fixtures</option><option value="incomplete">Missing W or circuit</option><option value="over">Over budget</option><option value="patch">Patch issues</option><option value="edited">Edited fixtures</option></select>
    <div class="cc-tools">${button('prev', '', 'ChevronRight', 'Previous fixtures')}<small id="cc-count"></small>${button('next', '', 'ChevronRight', 'Next fixtures')}</div>
   </div>
   <div id="cc-scroll">
    <table><thead><tr><th><input id="cc-all" type="checkbox" title="Select all matching fixtures across pages" aria-label="Select all matching fixtures"></th>
    <th>#</th><th>Fixture</th><th>Circuit</th><th>W</th><th>Cable m</th><th>DMX</th></tr></thead>
    <tbody id="cc-rows"></tbody></table>
   </div>
   <div class="cc-edit">
   <div class="cc-tools"><b id="cc-chosen">0 selected</b>${button('clear', 'Clear')}<small>Blank fields keep current values.</small></div>
   <form id="cc-form">
    <label>Circuit<input id="cc-assignment" list="cc-names" maxlength="256" placeholder="Choose or type"></label>
    <datalist id="cc-names"></datalist>
    <label class="cc-remove"><input type="checkbox" id="cc-unassign">Unassign</label>
    <label>W each<input id="cc-watts" type="number" step="any" min="0" max="100000" placeholder="0 if unknown"></label>
    <label>Cable m each<input id="cc-cable" type="number" step="any" min="0" max="100000" placeholder="Metres"></label>
    <button id="cc-stage" type="submit">Stage edits</button>
   </form>
   </div>
  </div>
 </div>
 <footer>
 <div><span id="cc-note" role="status"></span><small>Planning only. Totals include muted fixtures. Budgets apply by circuit name in this tab and stay outside show files.</small></div>
 <strong id="cc-dirty"></strong>${button('apply', 'Apply', 'Check', 'Apply circuit schedule')}
 </footer>`;
  const q = <T extends HTMLElement = HTMLInputElement>(id: string) => root.querySelector<T>('#cc-' + id)!;
  const note = (value: string, warning = false) => {
    q('note').textContent = value;
    q('note').classList.toggle('cc-warning', warning);
  };
  const edits = () => draft.fixtures.filter((f, i) => changedFixture(show.fixtures[i], f)).length;
  const changedBudgets = () =>
    draft.budgets.size !== sessionBudgets.size ||
    [...sessionBudgets].some(([k, v]) => draft.budgets.get(k) !== v);
  const pending = () =>
    q('assignment').value || q('unassign').checked || q('watts').value || q('cable').value;
  const status = () => {
    const count = edits(),
      budget = changedBudgets();
    q('dirty').textContent = [count ? count + ' edited' : '', budget ? 'Budgets changed' : '']
      .filter(Boolean)
      .join(' · ');
    q('undo').disabled = loading || !previous.length;
    q('redo').disabled = loading || !future.length;
    q('open').disabled = loading;
    q('export').disabled = !draft.budgets.size;
    q('apply').disabled = loading || (!count && !budget);
  };
  function rail() {
    q('summary').innerHTML = [
      ['Known W', n(book.watts)],
      ['Cable recorded', n(book.cable) + ' m'],
      ['Missing W', book.missing],
      ['Unassigned', book.unassigned],
      ['Over budget', book.over],
      ['Patch issues', book.conflicts],
    ]
      .map(
        ([text, v], i) =>
          `<div><small>${text}</small><b class="${i > 1 && v ? 'cc-warning' : ''}">${v}</b></div>`,
      )
      .join('');
    const rail = q('circuits');
    rail.innerHTML =
      `<button type="button" data-cc="all" aria-pressed="${key === undefined}"><b>All circuits</b><small>${book.rows.length} ${book.rows.length === 1 ? 'fixture' : 'fixtures'}</small></button>` +
      book.circuits.map((c, i) => circuitView(c, i, key === c.key)).join('');
    const group = key === undefined ? undefined : book.map.get(key);
    q('names').innerHTML = [...new Set([...draft.budgets.keys(), ...book.map.keys()])]
      .filter(Boolean)
      .map((k) => `<option value="${esc(k)}"></option>`)
      .join('');
    q('budget-row').innerHTML = group?.key
      ? `<div>
     <b>${label(group.key)} · ${n(group.watts)} W known</b>
     <small>${n(group.cable)} m · ${group.universes.length <= 4 ? 'U' + group.universes.join(', U') : group.universes.length + ' universes'}${group.missing ? ' · ' + group.missing + ' missing W' : ''}</small></div>
     <form id="cc-budget-form"><label>Planning budget W<input type="number" aria-label="Planning budget W" id="cc-limit" value="${group.budget ?? ''}" min="0" step="any" required></label>
     <button type="submit">Set</button>${group.budget !== undefined ? button('remove', 'Remove') : ''}</form>`
      : `<div><b>${group ? 'Assign these fixtures to a circuit' : book.circuits.length + (book.circuits.length === 1 ? ' circuit group · ' : ' circuit groups · ') + draft.budgets.size + (draft.budgets.size === 1 ? ' budget' : ' budgets')}</b>
     <small>${group ? 'Choose fixtures, enter a circuit and stage your edits.' : 'Choose a circuit to set its budget. Zero watts means unknown.'}</small></div>`;
  }
  function rowView(row: CircuitRow) {
    const f = row.fixture,
      source = show.fixtures[row.index];
    const cell = (field: keyof CircuitEdit, value: string) => {
      const changed = f[field] !== source[field];
      return `<td class="${changed ? 'cc-edited' : ''}">${value}${changed ? '<small>Was ' + esc(source[field] || '—') + '</small>' : ''}</td>`;
    };
    return `<tr data-cc-row="${row.index}" class="${selected.has(f.id) ? 'cc-selected' : ''}">
    <td><input type="checkbox" aria-label="Select fixture ${row.index + 1} ${esc(f.name)}" ${selected.has(f.id) ? 'checked' : ''}></td>
    <td>${row.index + 1}</td>
    <td><b>${esc(f.name)}</b><small>${groups[f.group]}${f.enabled ? '' : ' · Muted'}</small>${row.errors.map((e) => '<small class="cc-warning">' + esc(e) + '</small>').join('')}</td>
    ${cell('circuit', label(row.key)) + cell('watts', f.watts ? n(f.watts) : '<em>Missing</em>') + cell('cable', n(f.cable))}
    <td>${row.start}${row.start === row.end ? '' : '<small>to ' + row.end + '</small>'}</td>
   </tr>`;
  }
  function selection() {
    q('chosen').textContent = selected.size + ' selected';
    q('stage').disabled = !selected.size || loading;
    q('clear').disabled = !selected.size && !pending();
    const all = q('all');
    all.disabled = !rows.length;
    all.checked = !!rows.length && selected.size === rows.length;
    all.indeterminate = selected.size > 0 && !all.checked;
  }
  function table() {
    rows = circuitRows(book, key, q('search').value, q('filter').value, show.fixtures);
    page = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
    const first = page * pageSize,
      visible = rows.slice(first, first + pageSize);
    q('count').textContent = rows.length
      ? `${first + 1}–${first + visible.length} of ${rows.length}`
      : '0 matches';
    q('prev').disabled = !page;
    q('next').disabled = first + visible.length >= rows.length;
    q('rows').innerHTML =
      visible.map(rowView).join('') || '<tr><td colspan="7">No matching fixtures.</td></tr>';
    q('scroll').scrollTop = 0;
    selection();
  }
  function clear() {
    selected.clear();
    q<HTMLFormElement>('form').reset();
    q('assignment').disabled = false;
  }
  function render() {
    book = circuitBook(draft.fixtures, draft.budgets, patch);
    if (key !== undefined && !book.map.has(key)) key = undefined;
    clear();
    rail();
    table();
    status();
  }
  function stage(next: CircuitDraft, message: string) {
    if (next.budgets === draft.budgets && next.fixtures === draft.fixtures) {
      clear();
      table();
      note('These values already match the schedule.');
      return;
    }
    previous.push(draft);
    if (previous.length > 24) previous.shift();
    future.length = 0;
    draft = next;
    render();
    note(message);
  }
  const limitPending = () => {
    const field = q('limit');
    return (
      !!field &&
      (field.validity.badInput ||
        (field.value !== field.defaultValue &&
          (!field.value || !field.defaultValue || field.valueAsNumber !== Number(field.defaultValue))))
    );
  };
  function guard(allowBudget = false) {
    if (pending()) throw Error('Stage or clear the pending fixture values first.');
    if (!allowBudget && limitPending()) throw Error('Set the pending budget or restore its previous value.');
  }
  const fail = (error: unknown) =>
    note(error instanceof Error ? error.message : 'Could not update the schedule.', true);
  function close() {
    if (
      (edits() || changedBudgets() || pending() || limitPending()) &&
      !confirm('Discard the pending schedule edits?')
    )
      return;
    root.close();
  }
  function move(back: boolean) {
    guard();
    const from = back ? previous : future,
      to = back ? future : previous;
    const next = from.pop();
    if (!next) return;
    to.push(draft);
    draft = next;
    render();
    note(back ? 'Edit undone.' : 'Edit restored.');
  }
  function filter() {
    selected.clear();
    page = 0;
    table();
  }
  function submit(form: string) {
    if (loading) return;
    if (form === 'cc-form') {
      if (limitPending()) throw Error('Set the pending budget first.');
      const edit: CircuitEdit = {};
      if (q('unassign').checked) edit.circuit = '';
      else if (q('assignment').value.trim()) edit.circuit = q('assignment').value.trim();
      for (const field of ['watts', 'cable'] as const) {
        if (q(field).value !== '') edit[field] = q(field).valueAsNumber;
      }
      const fixtures = changeCircuits(draft.fixtures, selected, edit);
      const changed = fixtures.filter((f, i) => f !== draft.fixtures[i]).length;
      stage(
        { ...draft, fixtures },
        'Staged ' + changed + (changed === 1 ? ' fixture.' : ' fixtures.') + ' Totals updated.',
      );
    } else if (form === 'cc-budget-form' && key) {
      guard(true);
      stage(
        { ...draft, budgets: changeBudget(draft.budgets, key, q('limit').valueAsNumber) },
        'Planning budget staged for ' + key + '.',
      );
    }
  }
  root.addEventListener(
    'submit',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        submit((e.target as HTMLElement).id);
      } catch (error) {
        fail(error);
      }
    },
    { signal },
  );
  function action(button: HTMLButtonElement) {
    const name = button.id.slice(3);
    if (name === 'close') return close();
    if (loading) return;
    if (button.dataset.cc !== undefined) {
      guard();
      const id = button.dataset.cc;
      key = id === 'all' ? undefined : book.circuits[+id].key;
      rail();
      filter();
      note('');
      return;
    }
    switch (name) {
      case 'undo':
        return move(true);
      case 'redo':
        return move(false);
      case 'prev':
        page--;
        return table();
      case 'next':
        page++;
        return table();
      case 'clear':
        clear();
        table();
        note('');
        return;
      case 'remove':
        guard(true);
        if (key) stage({ ...draft, budgets: changeBudget(draft.budgets, key) }, 'Budget removal staged.');
        return;
      case 'open':
        guard();
        q('file').value = '';
        q('file').click();
        return;
      case 'export':
        guard();
        return download(show.name + ' circuit budgets.json', writeBudgets(draft.budgets));
      case 'csv':
        guard();
        return download(show.name + ' circuit schedule.csv', circuitCsv(book), 'text/csv;charset=utf-8');
      case 'apply':
        guard();
        if (edits()) apply(validateShow({ ...show, fixtures: draft.fixtures }));
        sessionBudgets = draft.budgets;
        root.close();
    }
  }
  root.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      const target = e.target as Element;
      const button = target.closest('button');
      if (button && button.type !== 'submit') {
        try {
          action(button);
        } catch (error) {
          fail(error);
        }
      }
      const row = target.closest<HTMLElement>('[data-cc-row]');
      if (row && !target.closest('input')) row.querySelector('input')!.click();
    },
    { signal },
  );
  q('search').oninput = filter;
  q('filter').onchange = filter;
  q('form').oninput = selection;
  q('unassign').onchange = () => {
    q('assignment').disabled = q('unassign').checked;
  };
  q('all').onchange = () => {
    selected.clear();
    if (q('all').checked) for (const row of rows) selected.add(row.fixture.id);
    table();
  };
  q('rows').onchange = (e) => {
    const input = e.target as HTMLInputElement;
    const row = input.closest<HTMLElement>('[data-cc-row]')!;
    const id = draft.fixtures[+row.dataset.ccRow!].id;
    if (input.checked) selected.add(id);
    else selected.delete(id);
    row.classList.toggle('cc-selected', input.checked);
    selection();
  };
  q('file').onchange = async () => {
    const file = q('file').files?.[0];
    if (!file || loading) return;
    loading = true;
    status();
    selection();
    const body = root.querySelector<HTMLElement>('.cc-work')!;
    body.inert = true;
    try {
      if (file.size > budgetLimit) throw Error('Choose a circuit budget file up to 16 MiB.');
      const text = await file.text();
      if (signal.aborted || !root.open) return;
      const budgets = readBudgets(text);
      const matching = [...budgets.keys()].filter((k) => book.map.has(k)).length;
      if (
        draft.budgets.size &&
        !confirm(
          'Replace the draft budgets with ' +
            budgets.size +
            ' from this file? ' +
            matching +
            ' match this plot.',
        )
      )
        return;
      stage({ ...draft, budgets }, 'Loaded ' + budgets.size + ' budgets · ' + matching + ' match this plot.');
    } catch (error) {
      if (!signal.aborted) fail(error);
    } finally {
      if (!signal.aborted) {
        loading = false;
        body.inert = false;
        status();
        selection();
      }
    }
  };
  root.addEventListener(
    'keydown',
    (e) => {
      e.stopPropagation();
      if (loading || !(e.ctrlKey || e.metaKey) || (e.target as Element).matches('input,select')) return;
      if (!['z', 'y'].includes(e.key.toLowerCase())) return;
      e.preventDefault();
      try {
        move(e.key.toLowerCase() === 'z' && !e.shiftKey);
      } catch (error) {
        fail(error);
      }
    },
    { signal },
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
    'close',
    () => {
      lifetime.abort();
      if (root.classList.contains('cc-dialog')) {
        root.className = '';
        root.removeAttribute('aria-label');
        root.replaceChildren();
      }
    },
    { once: true },
  );
  rail();
  table();
  status();
  note('Select fixtures to assign a circuit or change recorded values.');
  if (!root.open) root.showModal();
  q('search').focus();
}
