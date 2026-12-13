import { clamp, type Show } from './model';
import { type MarkPlan } from './marks';
import { clock, esc, pad } from './ui';
import { modes } from './markView';

export const seconds = (s: number) => Number(s.toFixed(3)) + ' s';
export type Bank = { p: MarkPlan; indices: number[]; scope: string };

export function numbers(indices: number[]) {
  const r: string[] = [];
  for (let i = 0; i < indices.length; i++) {
    const first = indices[i];
    while (i + 1 < indices.length && indices[i + 1] === indices[i] + 1) i++;
    r.push(first === indices[i] ? String(first + 1) : first + 1 + '-' + (indices[i] + 1));
  }
  return r.join(',');
}

export function banks(plans: MarkPlan[]): Bank[] {
  const byTime = new Map<string, Bank>();
  for (const p of plans) {
    const key = JSON.stringify([p.status, p.reason, p.dark, p.source, p.blackAt, p.start, p.mark]);
    let bank = byTime.get(key);
    if (!bank) byTime.set(key, (bank = { p, indices: [], scope: '' }));
    bank.indices.push(p.fixture);
  }
  const result = Array.from(byTime.values());
  for (const row of result) row.scope = numbers(row.indices.sort((a, b) => a - b));
  return result.sort((a, b) => a.p.start - b.p.start || a.indices[0] - b.indices[0]);
}

export function schedule(s: Show, index: number, rows: Bank[], fixture: number) {
  const q = s.cues[index];
  const valid = rows.filter((r) => r.p.status !== 'blocked');
  const start = valid.length
    ? Math.min(...valid.map((r) => s.cues[r.p.dark].time))
    : (s.cues[index - 1]?.time ?? 0);
  const finish = Math.min(s.duration, s.cues[index + 1]?.time ?? s.duration, q.time + Math.max(1.5, q.fade));
  const span = Math.max(0.001, finish - start);
  const percent = (at: number) => 100 * clamp((at - start) / span);
  const block = (a: number, b: number) =>
    `left:${percent(a)}%;width:${Math.max(0, percent(b) - percent(a))}%`;
  const cues = s.cues.flatMap((cue, i) => (cue.time >= start && i <= index ? [{ cue, i }] : []));
  let edge = -20;
  const ticks = cues
    .map(({ cue, i }) => {
      const x = percent(cue.time),
        go = i === index;
      if (!go && (x - edge < 16 || percent(q.time) - x < 20)) return '';
      edge = x;
      return `<button type="button" style="left:${x}%" data-t="${cue.time}" class="${go ? 'mk-arrive' : ''}" title="${esc(cue.name)}">${go ? 'GO' : 'Q' + pad(i + 1)} · ${clock(cue.time, true)}</button>`;
    })
    .join('');
  document.getElementById('mk-axis')!.innerHTML =
    `<small>Fixture bank</small><div>${ticks}</div><small>Margin</small>`;
  const list = document.getElementById('mk-rows')!;
  list.innerHTML =
    rows
      .map(({ p, indices, scope }, n) => {
        const name =
          p.mark.mode === 'defined' ? 'Cue ' + (p.source < 0 ? '?' : pad(p.source + 1)) : modes[p.mark.mode];
        const detail =
          p.status === 'blocked'
            ? p.reason
            : name + ' · ' + seconds(p.start) + ' to ' + seconds(p.end) + ' · ' + p.mark.lanes.join(', ');
        const warn = p.status !== 'ready';
        const bar =
          p.status === 'blocked'
            ? `<small>${esc(p.reason)}</small>`
            : `<i class="mk-hold" style="${block(p.blackAt, q.time)}"></i>
     <i class="mk-settle" style="${block(p.end, p.ready)}"></i>
     <button data-move="${n}" aria-label="${esc(detail)}" class="mk-move" style="${block(p.start, p.end)}" title="Drag to reschedule · ${esc(detail)}"><span>${seconds(p.mark.duration)}</span></button>`;
        return `<div class="mk-row" data-mode="${p.mark.mode}" data-skip="${warn}" data-selected="${indices.includes(fixture)}">
   <button type="button" class="mk-bank" data-bank="${n}" title="${esc(detail)}"><b>${name}</b><span>#${scope}</span></button>
   <div class="mk-lane">${bar}</div><small title="${esc(p.reason)}">${p.status === 'blocked' ? 'Skip' : (p.margin > 0 ? '+' : '') + seconds(p.margin)}</small></div>`;
      })
      .join('') || '<p>No marks here. Choose a group of heads and use Auto to find their next entrance.</p>';
  const chart = document.getElementById('mk-chart')!;
  chart.style.setProperty('--go', percent(q.time) + '%');
  chart.style.setProperty('--gutter', list.offsetWidth - list.clientWidth + 'px');
  const selected = list.querySelector<HTMLElement>('[data-selected=true]');
  if (
    selected &&
    (selected.offsetTop < list.scrollTop ||
      selected.offsetTop + selected.clientHeight > list.scrollTop + list.clientHeight)
  )
    list.scrollTop = selected.offsetTop;
  return { start, finish, span, percent };
}
