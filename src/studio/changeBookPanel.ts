import { type ChangeReport, type ChangeRow, areas, filterChanges, rehearsalCsv } from './changeBook';
import { dialog, download, esc, icon } from './ui';
import { validateShow, type Show } from './model';
import { serializeTourShow } from './tourShow';
import './changeBook.css';

const perPage = 60;
const size = (n: number) => n.toLocaleString();
const timestamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-') + ' UTC';
function ink(value: string) {
  const colors = value.split(' / ');
  if (colors.length <= 3 && colors.every((x) => /^#[\da-f]{6}$/i.test(x)))
    return colors
      .map((color) => `<span class="cb-color"><i style="background:${color}"></i>${color}</span>`)
      .join(' ');
  return esc(value);
}
function rowView(row: ChangeRow) {
  return `<tr><td><strong>${esc(row.item)}</strong><small>${row.area}</small></td>
  <td><span class="cb-type" data-type="${row.kind}">${row.kind}</span>${esc(row.field)}</td>
  <td>${ink(row.before)}</td><td>${ink(row.after)}</td></tr>`;
}

export function openChangeBook(show: Show): void {
  const current = validateShow(structuredClone(show));
  const root = dialog;
  const controller = new AbortController();
  const { signal } = controller;
  root.className = 'cb-dialog';
  root.setAttribute('aria-label', 'Rehearsal changes');
  root.innerHTML = `<header>
 <h2>${icon('History', 20)}Rehearsal changes</h2>
 <button id="cb-snapshot" title="Download the current Studio show as a timestamped JSON file">${icon('Save', 16)}Save snapshot</button>
 <button id="cb-close" title="Close" aria-label="Close rehearsal changes">${icon('X', 19)}</button></header>
 <div class="cb-sources">
 <div><span>Earlier snapshot</span><strong id="cb-source">Choose a saved show</strong><small id="cb-filename">Studio JSON or production ZIP</small></div>
 <button id="cb-open">${icon('FolderOpen', 17)}Choose file</button>
 <div><span>Current show</span><strong>${esc(current.name)}</strong><small>${size(current.fixtures.length)} fixtures · ${size(current.cues.length)} cues</small></div>
 </div>
 <input hidden id="cb-file" type="file" accept=".json,.zip">
 <div id="cb-alert" hidden role="alert"></div>
 <div id="cb-start">
 <div class="cb-pair" aria-hidden="true">${icon('History', 32)}${icon('ArrowRight', 24)}${icon('ListMusic', 32)}</div>
 <h3 id="cb-title">Compare two rehearsals</h3>
 <p id="cb-copy">Drop an earlier show here or choose a file above. Review the patch, rig, cues, focus, palettes and playback changes without replacing your open show.</p>
 <small id="cb-tip">For your first rehearsal, save a snapshot now and compare it after the next round of edits.</small>
 <button id="cb-cancel" hidden>Cancel comparison</button>
 </div>
 <div id="cb-review" hidden>
 <div id="cb-match"></div>
 <details id="cb-issues" hidden><summary></summary><ul></ul></details>
 <div class="cb-tools">
 <div class="cb-search">${icon('Search', 15)}<input id="cb-search" type="search" placeholder="Search cue, fixture or value" aria-label="Search rehearsal changes"></div>
 <select id="cb-area" aria-label="Department"></select>
 <select id="cb-kind" aria-label="Change type"></select>
 <button id="cb-csv" title="Export all matching changes across all pages">${icon('Download', 16)}Export CSV</button>
 </div>
 <div id="cb-table" tabindex="0" aria-label="Change list">
 <table><thead><tr><th>Item</th><th>Change</th><th>Earlier</th><th>Current</th></tr></thead><tbody></tbody></table>
 <div id="cb-empty" hidden></div>
 </div>
 <footer><span id="cb-total" role="status"></span><button id="cb-clear">Clear filters</button><button id="cb-prev" aria-label="Previous page">${icon('ArrowLeft', 16)}</button><button id="cb-next" aria-label="Next page">${icon('ArrowRight', 16)}</button></footer>
 </div>`;
  const q = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>('#cb-' + key)!;
  const cmd = (key: string) => q<HTMLButtonElement>(key);
  const file = q<HTMLInputElement>('file'),
    search = q<HTMLInputElement>('search'),
    area = q<HTMLSelectElement>('area'),
    kind = q<HTMLSelectElement>('kind');
  let task: Worker | undefined, report: ChangeReport | undefined;
  let matches: ChangeRow[] = [];
  let page = 0,
    debounce = 0;
  const warn = (message = '') => {
    q('alert').hidden = !message;
    q('alert').textContent = message;
  };
  const showPage = () => {
    if (!report) return;
    const start = page * perPage,
      end = Math.min(matches.length, start + perPage);
    const table = q('table');
    table.querySelector('tbody')!.innerHTML = matches.slice(start, end).map(rowView).join('');
    table.scrollTop = 0;
    q('empty').hidden = !!matches.length;
    q('empty').textContent = report.rows.length
      ? 'No changes match. Try a different search or clear the filters.'
      : 'No changes found between these two shows.';
    q('total').textContent =
      (matches.length ? size(start + 1) + '–' + size(end) + ' of ' : '') +
      size(matches.length) +
      ' matching · ' +
      size(report.rows.length) +
      ' total';
    cmd('prev').disabled = !page;
    cmd('next').disabled = end >= matches.length;
    cmd('clear').disabled = !area.value && !kind.value && !search.value;
    cmd('csv').disabled = !matches.length;
  };
  const filter = () => {
    clearTimeout(debounce);
    debounce = 0;
    if (!report) return;
    matches = filterChanges(report.rows, area.value, kind.value, search.value);
    page = 0;
    showPage();
  };
  const clear = () => {
    search.value = area.value = kind.value = '';
    filter();
  };
  function ready(result: ChangeReport, filename: string) {
    report = result;
    q('source').textContent = result.baseline;
    q('filename').textContent = filename;
    const counts = new Map<string, number>();
    for (const row of result.rows)
      for (const key of [row.area, row.kind]) counts.set(key, (counts.get(key) ?? 0) + 1);
    const options = (title: string, values: readonly string[]) =>
      `<option value="">${title}</option>` +
      values
        .filter((key) => counts.has(key))
        .map((key) => `<option value="${key}">${key} (${size(counts.get(key)!)})</option>`)
        .join('');
    area.innerHTML = options('All departments', areas);
    kind.innerHTML = options('All changes', ['Added', 'Removed', 'Changed', 'Moved']);
    q('match').textContent =
      `Matched by ID · ${size(result.matchedFixtures)} of ${size(result.fixtures)} earlier fixtures and ${size(result.matchedCues)} of ${size(result.cues)} cues`;
    const issues = q<HTMLDetailsElement>('issues');
    issues.hidden = !result.issues.length;
    issues.open = false;
    issues.querySelector('summary')!.textContent =
      'Current patch · ' + size(result.issues.length) + ' checks to review';
    issues.querySelector('ul')!.innerHTML = result.issues.map((m) => '<li>' + esc(m) + '</li>').join('');
    clear();
  }
  const resting = { title: q('title').textContent, copy: q('copy').textContent };
  function stop() {
    task?.terminate();
    task = undefined;
    cmd('cancel').hidden = true;
    q('start').hidden = !!report;
    q('title').textContent = resting.title;
    q('copy').textContent = resting.copy;
    q('tip').hidden = false;
    q('review').hidden = !report;
  }
  function read(input: File) {
    stop();
    warn();
    q('start').hidden = false;
    q('review').hidden = true;
    cmd('cancel').hidden = false;
    q('tip').hidden = true;
    q('title').textContent = 'Comparing rehearsals…';
    q('copy').textContent = input.name;
    try {
      const worker = (task = new Worker(new URL('./changeBook.worker.ts', import.meta.url), {
        type: 'module',
      }));
      const fail = () => {
        if (worker !== task) return;
        stop();
        warn('Unable to compare these shows. Reopen Studio and try a smaller snapshot.');
      };
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.onmessage = ({ data }: { data: { report?: ChangeReport; error?: string } }) => {
        if (worker !== task) return;
        if (data.report) ready(data.report, input.name);
        else warn(data.error || 'Cannot read this snapshot.');
        stop();
      };
      worker.postMessage({ file: input, current });
    } catch {
      stop();
      warn('Studio could not start the comparison. Reopen this page in a current browser.');
    }
  }
  cmd('open').onclick = () => file.click();
  file.onchange = () => {
    const selected = file.files?.[0];
    file.value = '';
    if (selected) read(selected);
  };
  cmd('snapshot').onclick = () => {
    try {
      download(current.name + ' · ' + timestamp() + '.show.json', serializeTourShow(current));
      warn();
    } catch {
      warn(
        'This show is too large for a 16 MiB snapshot. Save a production ZIP from Studio and use it as your baseline.',
      );
    }
  };
  cmd('close').onclick = () => root.close();
  cmd('cancel').onclick = stop;
  cmd('clear').onclick = clear;
  cmd('prev').onclick = () => {
    page--;
    showPage();
  };
  cmd('next').onclick = () => {
    page++;
    showPage();
  };
  cmd('csv').onclick = () => {
    if (!report) return;
    if (debounce) filter();
    if (matches.length)
      download(
        current.name + ' · Rehearsal changes.csv',
        rehearsalCsv(report, matches),
        'text/csv;charset=utf-8',
      );
  };
  area.onchange = kind.onchange = filter;
  search.oninput = () => {
    clearTimeout(debounce);
    debounce = window.setTimeout(filter, 120);
  };
  root.addEventListener(
    'dragover',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
    },
    { signal },
  );
  root.addEventListener(
    'drop',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      const files = e.dataTransfer?.files;
      if (files?.length === 1) read(files[0]);
      else warn('Drop one earlier show to compare.');
    },
    { signal },
  );
  root.addEventListener('keydown', (e) => e.stopPropagation(), { signal });
  root.addEventListener(
    'close',
    () => {
      controller.abort();
      clearTimeout(debounce);
      task?.terminate();
      task = undefined;
      if (root.classList.contains('cb-dialog')) {
        root.classList.remove('cb-dialog');
        root.removeAttribute('aria-label');
        root.replaceChildren();
      }
    },
    { once: true },
  );
  if (!root.open) root.showModal();
  cmd('open').focus();
}
