import './conform.css';
import { conformCues, conformSteps, laneNames, type Lane, type Move, type Start } from './cueConform';
import { guardProtectedTracking } from './trackingCommands';
import type { Changes } from './fileExchange';
import type { Show } from './model';
import { esc } from './ui';

const seconds = (n: number) => n.toFixed(3);
const signed = (n: number) =>
  n === 0 ? '—' : (n > 0 ? '+' : '−') + (Math.abs(n) < 0.05 ? '<0.05' : String(+Math.abs(n).toFixed(1)));
function detail(moves: Move[]) {
  if (!moves.length) return '';
  const range = (a: number, b?: number) => seconds(a) + (b === undefined ? '' : ' – ' + seconds(b));
  return `<details class="cf-links"><summary>Review ${moves.length} linked edits</summary>
 <div class="fe-grid"><table><thead><tr><th>Lane</th><th>Event</th><th>Studio · s</th><th>Proposed · s</th></tr></thead><tbody>${moves.map((m) => `<tr><td>${laneNames[m.lane]}</td><td>${esc(m.name)}</td><td>${range(m.from, m.end)}</td><td>${range(m.to, m.newEnd)}</td></tr>`).join('')}</tbody></table></div></details>`;
}

// A label never becomes an Assistant command. Review named revisions locally,
// and offer a timing-only plan after deselecting every changed file name.
export function timingProposal(
  source: Show,
  edits: Start[],
  lanes: Lane[],
  names: Map<number, string>,
  uniqueNames = true,
) {
  let base = source;
  if (names.size) {
    const labels = new Set<string>();
    const matched = new Set(edits.map((e) => e.number));
    const cues = source.cues.map((cue, i) => {
      const name = names.get(i + 1);
      return name === undefined ? cue : { ...cue, name };
    });
    for (let i = 0; i < cues.length; i++) {
      if (!uniqueNames || !matched.has(i + 1)) continue;
      const key = cues[i].name.trim().normalize().toLowerCase();
      if (labels.has(key))
        throw Error('Two selected cues would share a name. Review the file names together.');
      labels.add(key);
    }
    base = { ...source, cues };
  }
  const { show, count, moves, fades } = conformCues(base, edits, lanes);
  if (count) guardProtectedTracking(source, show);
  const steps = count && !names.size ? conformSteps(source, show, lanes) : undefined;
  return { show: count || names.size ? show : undefined, steps, moves, fades };
}

export function timingReview(
  el: HTMLElement,
  s: Show,
  incoming: Changes,
  update: (next?: Show, steps?: string) => void,
  paired: boolean | 'table' = false,
) {
  const rows = incoming.preview
    .map(({ number: n, after, fileTime, fileName }) => ({
      fileTime,
      fileName,
      n,
      old: s.cues[n - 1].time,
      name: s.cues[n - 1].name,
      raw: incoming.show.cues[n - 1].time,
      after,
    }))
    .sort((a, b) => a.n - b.n);
  const lanes: Record<Lane, number> = {
    fx: s.effects?.length ?? 0,
    lyrics: s.lyrics?.filter((l) => l.time !== undefined).length ?? 0,
    markers: s.timecode?.markers.length ?? 0,
    take: s.take?.length ?? 0,
  };
  const available = (Object.keys(lanes) as Lane[]).filter((k) => lanes[k]);
  const changedNames = paired ? rows.filter((r) => r.fileName !== undefined && r.fileName !== r.name) : [];
  const nameOffer = (r: (typeof rows)[number]) => {
    if (r.fileName === undefined || r.fileName === r.name) return '';
    const value = esc(r.fileName || 'Unnamed');
    return paired
      ? `<label class="cf-name"><input type="checkbox" data-use-name="${r.n}" aria-label="Use file name for cue ${r.n}" checked><span>${value}</span></label>`
      : `<small class="fe-error">File · ${value}</small>`;
  };
  const box = document.createElement('div');
  box.className = 'cf';
  el.append(box);
  box.innerHTML = `<div class="cf-head">
 <strong class="fe-status" id="cf-count"></strong>
 ${changedNames.length ? `<label><input type="checkbox" id="cf-names" aria-label="Use all changed file names" checked>File names <span id="cf-name-count"></span></label>` : ''}
 <label>Offset selected <input type="number" step="1" id="cf-shift" value="0" aria-label="Offset selected cues in milliseconds"> ms</label>
 <button type="button" id="cf-reset">Reset</button></div>
 <div id="cf-chart"></div>
 <div class="fe-grid cf-grid"><table><thead><tr><th><input type="checkbox" id="cf-all" aria-label="${paired ? 'Use all matched times' : 'Use all matched cues'}" checked></th><th>${changedNames.length ? 'Studio cue / File name' : 'Cue'}</th><th>Studio · s</th><th>File · s</th><th>Proposed · s</th><th>Shift · ms</th></tr></thead>
 <tbody id="fe-page">${rows
   .map(
     (
       r,
     ) => `<tr data-cue="${r.n}"><td>${r.n > 1 ? `<input type="checkbox" data-use="${r.n}" aria-label="Use cue ${r.n}" checked>` : '—'}</td>
 <td><span>${r.n}</span> ${esc(r.name)}${nameOffer(r)}</td><td title="${r.old}">${seconds(r.old)}</td>
 <td title="${esc(r.after)}">${seconds(r.fileTime ?? r.raw)}</td>
 <td>${r.n > 1 ? `<input type="number" step="0.001" data-start="${r.n}" aria-label="Cue ${r.n} proposed seconds">` : 'Fixed'}</td><td></td></tr>`,
   )
   .join('')}</tbody></table></div>
 <div class="cf-opts">${available.length ? `<b>Follow cues</b>${available.map((k) => `<label><input type="checkbox" data-lane="${k}"> ${laneNames[k]} (${lanes[k]})</label>`).join('')}` : ''}
 <small>Audio, tempo, triggers and cue fade lengths stay fixed. <span id="cf-name-note"></span></small></div>
 <div role="status" class="fe-error" id="cf-error"></div><div id="cf-extra"></div>`;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => box.querySelector<T>(selector)!;
  const all = find<HTMLInputElement>('#cf-all'),
    allNames = find<HTMLInputElement>('#cf-names'),
    shift = find<HTMLInputElement>('#cf-shift'),
    chart = find('#cf-chart');
  const controls = Array.from(box.querySelectorAll<HTMLTableRowElement>('[data-cue]'), (tr, i) => ({
    ...rows[i],
    tr,
    check: tr.querySelector<HTMLInputElement>('[data-use]'),
    rename: tr.querySelector<HTMLInputElement>('[data-use-name]'),
    field: tr.querySelector<HTMLInputElement>('[data-start]'),
  }));
  const candidates = controls.filter((c) => c.check);
  const offers = controls.filter((c) => c.rename);
  const links = Array.from(box.querySelectorAll<HTMLInputElement>('[data-lane]'));
  const custom = new Map<number, number>();
  let prevShift = 0;
  function refresh() {
    const opts = links.filter((l) => l.checked).map((l) => l.dataset.lane as Lane);
    const total = candidates.filter((c) => c.check!.checked).length;
    all.checked = total === candidates.length;
    all.indeterminate = !!total && !all.checked;
    all.disabled = shift.disabled = !candidates.length;
    const offset = shift.valueAsNumber / 1000;
    const names = new Map<number, string>();
    for (const c of offers) if (c.rename!.checked) names.set(c.n, c.fileName!);
    if (allNames) {
      allNames.checked = names.size === offers.length;
      allNames.indeterminate = !!names.size && !allNames.checked;
      find('#cf-name-count').textContent = `${names.size}/${offers.length}`;
      find('#cf-name-note').textContent = names.size
        ? 'Deselect file names to edit timing in Assistant.'
        : '';
    }
    const edits = controls.map(({ n, old, raw, field, tr, check }) => {
      const active = !!check?.checked;
      const time = active ? (custom.get(n) ?? raw) + offset : old;
      if (field) {
        field.disabled = !active;
        if (document.activeElement !== field)
          field.value = Number.isFinite(time) ? String(+time.toFixed(6)) : '';
        field.title = `Exact start · ${time} s`;
      }
      const ms = (time - old) * 1000;
      tr.classList.toggle('fe-change', names.has(n) || (active && time !== old));
      tr.classList.toggle('cf-skip', !active && !names.has(n));
      tr.classList.toggle('cf-early', ms < 0);
      tr.cells[5].textContent = Number.isFinite(ms) ? signed(ms) : 'Invalid';
      return { number: n, time, old, ms };
    });
    const changes = edits.filter((e) => names.has(e.number) || (e.ms && Number.isFinite(e.ms)));
    const peak = Math.max(0, ...changes.map((e) => (Number.isFinite(e.ms) ? Math.abs(e.ms) : 0)));
    find('#cf-count').textContent = `${rows.length} matched · ${changes.length} changed`;
    const w = 760,
      h = 58,
      x = (t: number) => 10 + (w - 20) * (t / s.duration);
    chart.innerHTML = `<div class="cf-key"><span>Earlier</span><span>Later</span><small>Peak ${+peak.toFixed(2)} ms</small></div>
   <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Timing shifts over the song, later above the line and earlier below">
   ${Array.from({ length: 9 }, (_, i) => `<path d="M${x((s.duration * i) / 8)} 0v${h}" stroke="#303442" stroke-dasharray="3 3"/>`).join('')}
   <path d="M0 29h760" stroke="#494e62"/>
   ${edits
     .map((e) => {
       const y = Number.isFinite(e.ms) && peak ? 29 - (e.ms / peak) * 24 : 29;
       return `<g data-jump="${e.number}" stroke="${y === 29 ? '#777f94' : y < 29 ? '#55dace' : '#b699ff'}"><title>${e.number} · ${esc(s.cues[e.number - 1].name)} · ${signed(e.ms)} ms</title><path d="M${x(e.old)} 29V${y}" stroke-width="${Math.min(7, 550 / rows.length)}" stroke-linecap="round"/><path d="M${x(e.old)} 0v58" stroke-width="${Math.min(18, 700 / rows.length)}" stroke="transparent"/></g>`;
     })
     .join(
       '',
     )}</svg><div class="cf-axis">${Array.from({ length: 5 }, (_, i) => `<span>${+((s.duration * i) / 4).toFixed(2)} s</span>`).join('')}</div>`;
    const alert = find('#cf-error'),
      extra = find('#cf-extra');
    try {
      if (!Number.isFinite(offset)) throw Error('Enter an offset in milliseconds.');
      const { show, steps, moves, fades } = timingProposal(s, edits, opts, names, paired !== 'table');
      const open = extra.querySelector('details')?.open;
      extra.innerHTML = detail(moves);
      if (open && moves.length) extra.querySelector('details')!.open = true;
      alert.textContent = fades ? `Review ${fades} fades that extend beyond their cue.` : '';
      update(show, steps);
    } catch (e) {
      alert.textContent = e instanceof Error ? e.message : 'Check cue starts.';
      extra.innerHTML = '';
      update();
    }
  }
  chart.onclick = (e) => {
    const key = (e.target as Element).closest('[data-jump]')?.getAttribute('data-jump');
    if (!key) return;
    const row = controls.find((c) => c.n === +key)!;
    row.tr.scrollIntoView({ block: 'nearest' });
    (row.check?.checked ? row.field : (row.check ?? row.rename))?.focus({ preventScroll: true });
  };
  for (const c of candidates) {
    c.check!.onchange = refresh;
    c.field!.oninput = () => {
      custom.set(c.n, c.field!.valueAsNumber - prevShift);
      refresh();
    };
  }
  shift.oninput = () => {
    if (Number.isFinite(shift.valueAsNumber)) prevShift = shift.valueAsNumber / 1000;
    refresh();
  };
  all.onchange = () => {
    for (const c of candidates) c.check!.checked = all.checked;
    refresh();
  };
  for (const c of offers) c.rename!.onchange = refresh;
  if (allNames)
    allNames.onchange = () => {
      for (const c of offers) c.rename!.checked = allNames.checked;
      refresh();
    };
  for (const l of links) l.onchange = refresh;
  find('#cf-reset').onclick = () => {
    custom.clear();
    prevShift = 0;
    shift.value = '0';
    for (const c of candidates) c.check!.checked = true;
    for (const c of offers) c.rename!.checked = true;
    for (const l of links) l.checked = false;
    refresh();
  };
  refresh();
}
