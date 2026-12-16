import type { Show } from './model';
import { dialog, download, esc, icon, open } from './ui';
import { mvrComparisonCsv, type ComparisonRow, type MvrComparison } from './mvrCompare';
import './mvrCompare.css';

const labels = {
  uuid: 'UUID match',
  number: 'ID candidate',
  name: 'Name candidate',
  missing: 'Missing',
  unexpected: 'Unexpected',
  ambiguous: 'Ambiguous',
};
const fmt = (v: number) => String(Number(v.toFixed(3)));
const hasIssue = (row: ComparisonRow) => !!(row.studio?.issues.length || row.returned?.issues.length);
// Renaming the embedded file is common on return from CAD. Only discount
// profile link changes after the linked GDTF itself has been verified.
function metadataOnly(row: ComparisonRow) {
  return (
    row.match === 'uuid' &&
    row.changes.length > 0 &&
    !hasIssue(row) &&
    row.changes.every(
      (field) =>
        ['Fixture ID', 'Numeric ID', 'Unit'].includes(field) ||
        (field === 'Profile link' && ['identical', 'repacked'].includes(row.returned?.profileBytes ?? '')),
    )
  );
}
const rigChange = (r: ComparisonRow) => r.match === 'uuid' && !!r.changes.length && !metadataOnly(r);
function side(m?: ComparisonRow['studio']) {
  if (!m) return '<div>—</div>';
  return `<div><strong>#${m.row} · ${esc(m.name || 'Unnamed')}</strong>
 <small>ID ${esc(m.fixtureID || '—')} · Numeric ${esc(m.numericID || '—')} · Unit ${esc(m.unit || '—')}</small>
 DMX ${esc(m.address || '—')} · Break ${m.break} · ${m.slots ?? '?'} slots
 <small>${esc(m.mode || 'No mode')}</small>
 ${m.support ? '<small>Support · ' + esc(m.support.label) + (m.support.verified ? '' : ' · unverified') + '</small>' : ''}
 ${m.world ? m.world.slice(9).map(fmt).join(', ') + ' mm' : 'Unknown pose'}
 <details><summary>Identity & profile</summary>
 <small>${esc(m.uuid || 'No UUID')}</small>
 ${m.support?.uuid ? '<small>Support UUID · ' + esc(m.support.uuid) + '</small>' : ''}
 <small>${esc(m.model || '')}</small>
 <small>${esc(m.spec || 'No profile link')}</small>
 ${m.profileBytes === 'repacked' ? 'GDTF repacked · all files identical' :
    m.profileBytes ? 'Planning profile bytes ' + (m.profileBytes === 'changed' ? 'differ from Studio' : 'identical') : ''}</details></div>`;
}
function line(r: ComparisonRow) {
  const movement =
    r.distanceMm !== undefined && r.distanceMm > 0.001
      ? fmt(r.distanceMm) + ' mm · Δ ' + r.deltaMm!.map(fmt).join(', ')
      : '';
  const direction =
    r.axisDegrees !== undefined && r.axisDegrees > 0.001 ? fmt(r.axisDegrees) + '° axis change' : '';
  return `<article><div><strong class="mc-${r.match}">${labels[r.match]}</strong>
 <small>${r.changes.join(' · ') || (r.match === 'uuid' ? hasIssue(r) ? 'Review issues' : 'No measured change' : '')}</small>
 ${movement}<br>${direction}</div>${side(r.studio)}${side(r.returned)}
 ${[r.studio, r.returned].map((m, i) => (m?.issues.length ? `<div class="mc-warn">${i ? 'Returned' : 'Studio'} · ${esc(m.issues.join(' '))}</div>` : '')).join('')}</article>`;
}

export function openMvrCompare(show: Show, source?: File, revise?: (file: File) => void) {
  const content = `
 <div class="mc-line"><span id="mc-title">Studio · ${show.fixtures.length} patch rows</span>
 <input type="file" accept=".mvr" hidden id="mc-file"><button id="mc-pick" class="box" type="button" ${source ? 'hidden' : ''}>${icon('Box')} Choose MVR</button></div>
 <p>Read-only review. Only unique UUIDs establish identity. Confirm number and name candidates manually. World coordinates use X, Y, Z in millimetres.</p>
 <p id="mc-state" role="status">Choose a returned MVR to inspect changes, even with missing GDTFs.</p>
 <div id="mc-review" hidden>
 <div class="mc-line"><select id="mc-filter" aria-label="Filter differences"></select>
 <input id="mc-search" type="search" aria-label="Search fixtures" placeholder="Name, ID, mode, DMX…">
 <button id="mc-csv" class="box" type="button">${icon('Download')} CSV</button>
 <button id="mc-json" class="box" type="button">${icon('Download')} JSON</button></div>
 <div class="mc-scroll" tabindex="0"><header><b>Comparison</b><b>Studio</b><b>Returned MVR</b></header><div id="mc-list"></div></div>
 <div class="mc-line"><span id="mc-count" aria-live="polite"></span><button type="button" id="mc-prev" class="box">Previous</button><button type="button" id="mc-next" class="box">Next</button></div>
 <div class="mc-line"><span>Downloads include the full inventory. ${source ? 'Your pending choices are preserved.' : 'The revision editor checks compatibility before any changes.'}</span>
 ${revise ? '<button id="mc-revise" type="button" class="primary">Review CAD revision</button>' : ''}</div></div>`;
  // When inspecting a pending revision, leave the entire editor mounted.
  // Its original, conflicts, score and transport all belong to the parent.
  const panel = source ? document.createElement('dialog') : dialog;
  if (source) {
    panel.className = 'wide mc-panel';
    panel.setAttribute('aria-label', 'Compare an MVR return');
    panel.innerHTML = `<div class="bar"><h2>Compare MVR</h2>
      <button id="mc-back" class="box" type="button">Back to review</button></div><section>${content}</section>`;
    document.body.append(panel);
    const close = () => panel.close();
    panel.querySelector<HTMLButtonElement>('#mc-back')!.onclick = close;
    dialog.addEventListener('close', close, { once: true });
    panel.addEventListener('close', () => {
      dialog.removeEventListener('close', close);
      panel.remove();
    }, { once: true });
    panel.showModal();
  } else {
    open('Compare an MVR return', content, true);
    panel.classList.add('mc-panel');
  }
  const get = <T extends HTMLElement = HTMLElement>(id: string) => panel.querySelector<T>('#mc-' + id)!;
  const edit = panel.querySelector<HTMLButtonElement>('#mc-revise');
  const picker = get<HTMLInputElement>('file'),
    state = get('state'),
    title = get('title'),
    review = get('review'),
    filter = get<HTMLSelectElement>('filter'),
    search = get<HTMLInputElement>('search'),
    list = get('list'),
    prev = get<HTMLButtonElement>('prev'),
    next = get<HTMLButtonElement>('next'),
    json = get('json'),
    csv = get('csv');
  let worker: Worker | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  function release() {
    worker?.terminate();
    worker = undefined;
    clearTimeout(timer);
    search.oninput = filter.onchange = prev.onclick = next.onclick = json.onclick = csv.onclick = null;
    if (edit && revise) edit.onclick = null;
  }
  function display(report: MvrComparison, file: File) {
    const { rows, totals: t } = report;
    const labelsOnly = rows.filter(metadataOnly).length;
    const filters: [string, (r: ComparisonRow) => boolean][] = [
      ['All rows', () => true],
      ['Review issues', hasIssue],
      ['Rig changes', rigChange],
      ['IDs or filenames only', metadataOnly],
      ['DMX or footprint', (r) => r.changes.some((s) => ['DMX', 'Footprint'].includes(s))],
      ['Position or axes', (r) => r.changes.some((s) => ['Position', 'Orientation', 'Scale'].includes(s))],
      [
        'Mode or profile',
        (r) => r.changes.some((s) => ['Mode', 'Model', 'Profile link', 'Profile bytes'].includes(s)),
      ],
      ['UUID with changes', (r) => r.match === 'uuid' && !!r.changes.length],
      ['Manual candidates', (r) => r.match === 'name' || r.match === 'number'],
      ['Ambiguous', (r) => r.match === 'ambiguous'],
      ['Missing', (r) => r.match === 'missing'],
      ['Unexpected', (r) => r.match === 'unexpected'],
      ['Support changes', (r) => r.changes.includes('Support')],
    ];
    const count = (n: number, label: string, plural = label + 's') => n + ' ' + (n === 1 ? label : plural);
    const unresolved = rows.length - t.uuid;
    const needsReview = (row: ComparisonRow) => row.match !== 'uuid' || hasIssue(row);
    const attention = rows.filter(needsReview).length;
    const changed = t.changed - labelsOnly;
    const changes = (field: string) => rows.filter(r => r.match === 'uuid' && r.changes.includes(field)).length;
    const moved = changes('Position'), repatched = changes('DMX'), turned = changes('Orientation');
    const modes = changes('Mode');
    const supports = changes('Support');
    filters.push(['Needs review', needsReview]);
    state.classList.toggle('mc-warn', !!attention || !!report.warnings.length);
    state.textContent = [
      attention && count(attention, 'row needs review', 'rows need review'),
      t.number && count(t.number, 'ID candidate'),
      t.name && count(t.name, 'name candidate'),
      t.ambiguous && t.ambiguous + ' ambiguous',
      t.missing && t.missing + ' missing',
      t.unexpected && t.unexpected + ' unexpected',
      t.issues && t.issues + ' with issues',
      count(report.returnedMounts, 'mount returned', 'mounts returned'),
      count(t.uuid, 'UUID match', 'UUID matches'),
      changed ? count(changed, 'rig change') + ' among matches' : !attention && 'No rig changes among matches',
      labelsOnly && labelsOnly + ' with only ID or filename changes',
      repatched && repatched + ' repatched',
      moved && moved + ' moved',
      turned && turned + ' reoriented',
      modes && count(modes, 'mode change'),
      supports && count(supports, 'support change'),
      ...report.warnings,
    ]
      .filter(Boolean)
      .join(' · ');
    filter.innerHTML = filters
      .map(([name, test], i) => `<option value="${i}">${name} · ${rows.filter(test).length}</option>`)
      .join('');
    // A manual candidate can also have a patch issue. Show it once with
    // the missing and unexpected rows before the operator starts pairing.
    const initial = unresolved ? needsReview : t.issues ? hasIssue : changed ? rigChange : undefined;
    filter.selectedIndex = initial ? filters.findIndex(([, test]) => test === initial) : 0;
    search.value = '';
    const indexed = rows.map((r) =>
      [r.studio, r.returned]
        .map((m) =>
          m
            ? [
                m.name,
                m.uuid,
                m.fixtureID,
                m.numericID,
                m.unit,
                m.address,
                m.mode,
                m.model,
                m.spec,
                m.support?.label,
                m.support?.uuid,
                ...m.issues,
              ].join(' ')
            : '',
        )
        .join(' ')
        .toLowerCase(),
    );
    let page = 0;
    const size = 30;
    function render() {
      const q = search.value.trim().toLowerCase(),
        test = filters[+filter.value][1];
      const visible = rows.filter((r, i) => test(r) && (!q || indexed[i].includes(q)));
      const start = page * size,
        end = Math.min(start + size, visible.length);
      list.innerHTML = visible.slice(start, end).map(line).join('') || '<p>No matching rows.</p>';
      list.parentElement!.scrollTop = 0;
      get('count').textContent = visible.length
        ? start + 1 + '–' + end + ' of ' + visible.length
        : '0 results';
      prev.disabled = page === 0;
      next.disabled = end >= visible.length;
    }
    prev.onclick = () => {
      page--;
      render();
    };
    next.onclick = () => {
      page++;
      render();
    };
    search.oninput = filter.onchange = () => {
      page = 0;
      render();
    };
    const name = file.name.replace(/\.mvr$/i, '') + ' · comparison';
    csv.onclick = () => download(name + '.csv', mvrComparisonCsv(report), 'text/csv;charset=utf-8');
    json.onclick = () => download(name + '.json', JSON.stringify(report, null, 2));
    if (edit && revise) edit.onclick = () => {
      panel.addEventListener('close', () => {
        if (!dialog.open) revise(file);
      }, { once: true });
      panel.close();
    };
    review.hidden = false;
    render();
  }
  function load(file: File) {
    release();
    review.hidden = true;
    list.replaceChildren();
    title.textContent = file.name + ' · ' + show.fixtures.length + ' Studio rows';
    const fail = (message: string) => {
      release();
      state.textContent = message;
      state.classList.add('mc-warn');
    };
    if (file.size > 128 * 1024 * 1024) return fail('Choose an MVR up to 128 MiB.');
    state.classList.remove('mc-warn');
    state.textContent = 'Checking placement, addresses and profiles…';
    try {
      const job = (worker = new Worker(new URL('./mvrCompare.worker.ts', import.meta.url), {
        type: 'module',
      }));
      job.onerror = job.onmessageerror = () => {
        if (job === worker) fail('Comparison stopped. Try a smaller plot.');
      };
      job.onmessage = ({ data }) => {
        if (job !== worker) return;
        release();
        if (!review.isConnected) return;
        if (!data.report) return fail(data.error || 'Unable to read the MVR.');
        display(data.report, file);
      };
      timer = setTimeout(() => fail('Comparison timed out. Try a smaller plot.'), 60000);
      // Do not transfer large scenic meshes to a comparison worker.
      const set = show.set?.map(({ id, name, hung, fixtureId }) => ({ id, name, hung, fixtureId }));
      job.postMessage({ fixtures: show.fixtures, venue: show.venue, set, file });
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Cannot start comparison.');
    }
  }
  get('pick').onclick = () => {
    picker.value = '';
    picker.click();
  };
  picker.onchange = () => {
    if (picker.files?.[0]) load(picker.files[0]);
  };
  panel.addEventListener('close', release, { once: true });
  if (source) load(source);
}
