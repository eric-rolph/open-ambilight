import { groups, roles, validateShow, type Show } from './model';
import { esc, icon } from './ui';
import type { Changes } from './fileExchange';
import { maxSteps } from './planSteps';
import './positionReview.css';

type Host = {
  send?: (text: string) => void;
  save: (s: Show) => void;
  apply: (s: Show) => void;
  notify: (text?: string, error?: boolean) => void;
};
const mm = (v: number) => (Math.abs(v) < 0.00005 ? '0' : (v > 0 ? '+' : '') + Number((v * 1000).toFixed(1)));
const decimal = (v: number) => v.toFixed(3);
const percent = (v: number) => (v * 100).toFixed(7).replace(/\.?0+$/, '') || '0';
type Position = Show['fixtures'][number];
function location(f: Position, show: Show) {
  const v = show.venue;
  return [f.x * v.width, f.depth * v.depth, (1 - f.y) * v.height];
}
export function positionReview(
  root: HTMLElement,
  s: Show,
  diff: Changes,
  apply: HTMLButtonElement,
  host: Host,
) {
  const rows = diff.preview
    .map((r) => {
      const f = s.fixtures[r.number - 1],
        next = diff.show.fixtures[r.number - 1];
      const from = location(f, s),
        to = location(next, s);
      const move = to.map((v, i) => v - from[i]);
      return { n: r.number, f, from, to, move, distance: Math.hypot(...move) };
    })
    .sort((a, b) => a.n - b.n);
  const selected = new Set(rows.map((r) => r.n));
  const note = diff.warnings.map((n) => `<p>${esc(n)}</p>`).join('');
  const result = `<strong class="fe-status">${diff.rows} matched · ${diff.changed} changed</strong>`;
  apply.disabled = !rows.length;
  if (!rows.length) {
    root.innerHTML = result + note;
    return;
  }
  const groupsUsed = roles.filter((role) => rows.some((r) => r.f.group === role));
  const chosen = (first: number) => rows.find((r) => r.n === first)!;
  root.innerHTML = `<div class="pr">
 <div class="pr-title">${result}<span id="pr-count"></span></div>
 <div class="pr-map"><div>
 <div class="pr-tabs"><button type="button" id="pr-plan" aria-pressed="true">Plan</button><button type="button" id="pr-elevation" aria-pressed="false">Front</button></div>
 <svg viewBox="0 0 410 166" role="img" aria-label="Stage with current and proposed fixture positions"></svg>
 </div><div id="pr-readout"></div></div>
 <div class="pr-filters">
 <select id="pr-group" aria-label="Filter by group"><option value="all">All groups</option>${groupsUsed.map((g) => `<option value="${g}">${esc(groups[g])}</option>`).join('')}</select>
 <input type="search" id="pr-find" aria-label="Find fixture" placeholder="Number or name">
 <button type="button" class="box" id="pr-all">Select filtered</button><button type="button" class="box" id="pr-none">Clear filtered</button>
 </div>
 <div class="fe-grid"><table><thead><tr><th>Use</th><th>Fixture</th><th>Studio · m</th><th>File · m</th><th>Shift · mm</th></tr></thead><tbody id="fe-page"></tbody></table></div>
 <div class="fe-pages"><small>Right / upstage / height</small><button type="button" id="fe-prev">Previous</button><small id="fe-range"></small><button type="button" id="fe-next">Next</button></div>
 <div>${note}<p>Filters keep checked moves in other groups. Export again after applying.</p></div>
 <div class="pr-filters pr-out">
 <button type="button" id="pr-assist" class="box">${icon('Sparkles', 14)}Edit in Assistant</button>
 <button type="button" id="pr-save" class="box">${icon('Download', 14)}Save draft ZIP</button>
 <small id="pr-limit"></small>
 </div></div>`;
  root.querySelector('.pr-out')!.prepend(apply);
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#' + id)!;
  const button = (id: string) => get<HTMLButtonElement>(id);
  const input = (id: string) => get<HTMLInputElement>(id);
  let current = rows[0],
    filtered = rows,
    page = 0,
    front = false;
  const body = get('fe-page');
  const svg = root.querySelector('svg')!;
  function plot() {
    const v = s.venue;
    const ratio = Math.min(380 / v.width, 135 / (front ? v.height : v.depth));
    const width = v.width * ratio,
      height = (front ? v.height : v.depth) * ratio;
    const left = 205 - width / 2,
      top = 77 - height / 2;
    const xy = (p: number[]) => [left + p[0] * ratio, top + height - p[front ? 2 : 1] * ratio];
    const dot = (p: number[], radius: number, fill: string) => {
      const [x, y] = xy(p);
      return `<circle cx="${x}" cy="${y}" r="${radius}" fill="${fill}"/>`;
    };
    const trace = (r: typeof current) => {
      const [x, y] = xy(r.from),
        [a, b] = xy(r.to);
      return `<line x1="${x}" x2="${a}" y1="${y}" y2="${b}" stroke="#c3b2ff"/>` + dot(r.to, 1.75, '#68e4e2');
    };
    const [x, y] = xy(current.to);
    svg.innerHTML = `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="#141721" stroke="#414455"/>
   ${s.fixtures.map((f) => dot(location(f, s), 1.5, '#666b82')).join('')}
   ${rows
     .filter((r) => selected.has(r.n))
     .map(trace)
     .join('')}
   ${dot(current.from, 4, '#bb9cff')}<circle cx="${x}" cy="${y}" r="6.5" stroke="#fff" stroke-width="1.8" fill="none"/>
   <text x="205" y="160" font-size="10" fill="#adb1c7" text-anchor="middle">${front ? 'Deck' : 'Downstage'} · ${v.width} m</text>`;
    get('pr-readout').innerHTML =
      `<small>${esc(groups[current.f.group])} · ${selected.has(current.n) ? 'Selected' : 'Excluded'}</small>
   <strong>${current.n} · ${esc(current.f.name)}</strong>
   <div class="pr-delta">${current.move.map((d, i) => `<div><small>${['Right', 'Upstage', 'Height'][i]}</small>${mm(d)}</div>`).join('')}</div>
   <small>Movement in mm · White ring shows file position</small>`;
  }
  function summary() {
    const excluded = selected.size - filtered.filter((r) => selected.has(r.n)).length;
    get('pr-count').textContent =
      selected.size +
      ' selected' +
      (excluded ? ' · ' + excluded + ' outside filter' : '') +
      ' · ' +
      filtered.length +
      ' matched by filter';
    apply.disabled = button('pr-save').disabled = !selected.size;
    apply.innerHTML =
      icon('Check', 14) + 'Apply ' + selected.size + (selected.size === 1 ? ' move' : ' moves');
    button('pr-assist').hidden = !host.send;
    button('pr-assist').disabled = !selected.size || selected.size > maxSteps;
    get('pr-limit').textContent =
      host.send && selected.size > maxSteps ? 'Choose up to ' + maxSteps + ' moves for the Assistant.' : '';
    for (const row of body.querySelectorAll('tr'))
      row.classList.toggle('pr-active', Number(row.dataset.number) === current.n);
    plot();
  }
  function render() {
    const start = page * 50,
      end = Math.min(start + 50, filtered.length);
    body.innerHTML = filtered
      .slice(start, end)
      .map(
        (r) => `<tr data-number="${r.n}" class="fe-change">
     <td><input type="checkbox" aria-label="Include fixture ${r.n}" ${selected.has(r.n) ? 'checked' : ''}></td>
     <td><button type="button">${r.n} · ${esc(r.f.name)}</button></td>
     <td>${r.from.map(decimal).join(' / ')}</td><td>${r.to.map(decimal).join(' / ')}</td>
     <td>${mm(r.distance).replace('+', '')}</td></tr>`,
      )
      .join('');
    button('fe-prev').disabled = page === 0;
    button('fe-next').disabled = end >= filtered.length;
    get('fe-range').textContent = filtered.length
      ? `${start + 1}–${end} of ${filtered.length}`
      : 'No matches';
    body.closest('.fe-grid')!.scrollTop = 0;
    summary();
  }
  function filter() {
    const group = input('pr-group').value,
      term = input('pr-find').value.trim().toLowerCase();
    filtered = rows.filter(
      (r) =>
        (group === 'all' || r.f.group === group) &&
        (!term || String(r.n) === term || (!/^\d+$/.test(term) && r.f.name.toLowerCase().includes(term))),
    );
    page = 0;
    current = filtered[0] ?? current;
    render();
  }
  function guarded(fn: () => void) {
    return () => {
      try {
        host.notify();
        fn();
      } catch (e) {
        host.notify(e instanceof Error ? e.message : String(e), true);
      }
    };
  }
  function proposal() {
    if (!selected.size) throw Error('Choose at least one move.');
    return validateShow({
      ...s,
      fixtures: s.fixtures.map((f, i) => (selected.has(i + 1) ? diff.show.fixtures[i] : f)),
    });
  }
  body.onclick = (e) => {
    const target = e.target as HTMLElement;
    const row = target.closest('tr');
    if (!row) return;
    current = chosen(Number(row.dataset.number));
    if (target instanceof HTMLInputElement) {
      if (target.checked) selected.add(current.n);
      else selected.delete(current.n);
    }
    summary();
  };
  input('pr-group').onchange = input('pr-find').oninput = filter;
  button('pr-all').onclick = () => {
    for (const r of filtered) selected.add(r.n);
    render();
  };
  button('pr-none').onclick = () => {
    for (const r of filtered) selected.delete(r.n);
    render();
  };
  for (const id of ['pr-plan', 'pr-elevation'])
    button(id).onclick = () => {
      front = id === 'pr-elevation';
      button('pr-plan').setAttribute('aria-pressed', String(!front));
      button('pr-elevation').setAttribute('aria-pressed', String(front));
      plot();
    };
  button('fe-prev').onclick = () => {
    page--;
    current = filtered[page * 50];
    render();
  };
  button('fe-next').onclick = () => {
    page++;
    current = filtered[page * 50];
    render();
  };
  apply.onclick = guarded(() => host.apply(proposal()));
  button('pr-save').onclick = guarded(() => host.save(proposal()));
  button('pr-assist').onclick = guarded(() => {
    const draft = proposal();
    const commands = rows
      .filter((r) => selected.has(r.n))
      .map((r) => {
        const f = draft.fixtures[r.n - 1];
        return `fixtures ${r.n} position ${percent(f.x)} ${percent(f.y)} ${percent(f.depth)}`;
      });
    if (commands.length > maxSteps) throw Error('Select fewer moves.');
    host.send?.(commands.join('\n'));
  });
  render();
}
