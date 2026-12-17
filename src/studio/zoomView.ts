import { esc, pad } from './ui';
import { csv } from './tourData';
import type { Show } from './model';
import type { ZoomArrival, ZoomCheck } from './zoomArrivals';

const angle = (n: number) => +n.toFixed(2) + '°';
const ms = (t: number) => Math.max(0, Math.ceil(t * 1000 - 1e-6)) + ' ms';
const result = (c: ZoomCheck) =>
  c.clipped ? 'Limit' : !c.measured ? 'No rate' : c.issue ? (c.error > 0.5 ? 'Late' : 'Settle') : 'Clear';

export const zoomColumns = `<div class="mt-columns"><b>Fixture</b><span>At GO</span><span>Target</span><span>Simulated</span><span>Peak error</span><span>Shortfall</span><span>Landing error</span><span>Result</span></div>`;
export function zoomLine(show: Show, check: ZoomCheck, selected: number, after?: ZoomCheck) {
  const c = after ?? check;
  const f = show.fixtures[c.fixture];
  const difference =
    after && check.measured && angle(check.error) !== angle(c.error) ? `<s>${angle(check.error)}</s> ` : '';
  return `<button type="button" class="mt-columns ${c.issue || !c.measured ? 'mt-risk' : ''}" data-mt-fixture="${c.fixture}" aria-pressed="${selected === c.fixture}">
  <b>${pad(c.fixture + 1)} · ${esc(f.name)}</b><span>${c.measured ? angle(c.goZoom) : '—'}</span><span>${angle(c.targetZoom)}</span><span>${c.measured ? angle(c.actualZoom) : '—'}</span>
  <span>${c.measured ? angle(c.peakError) : '—'}</span><span>${c.measured && c.late > 1e-5 ? ms(c.late) : '—'}</span><span>${difference}${c.measured ? angle(c.error) : '—'}</span><span>${result(c)}</span></button>`;
}
export function focusZoom(show: Show, c: ZoomCheck) {
  const f = show.fixtures[c.fixture];
  return `<b>${esc(f.name)}</b> · ${c.measured ? f.zoomRate + '°/s · Settle ' + (c.settleKnown ? ms(f.settleSeconds!) : 'unset') + ' · ' : ''}Requested ${angle(c.requestedZoom)}${c.clipped ? (Math.abs(c.requestedZoom - c.targetZoom) > 1e-8 ? ' → limited to ' + angle(c.targetZoom) : ' · Range limit earlier in transition') : ''}${c.measured ? ' · Arrived ' + angle(c.actualZoom) : c.rangeKnown ? ' · Enter a zoom rate in Motor timing.' : ' · Map the lens range first.'}`;
}
export function lensPlot(show: Show, draft: ZoomCheck, after?: ZoomCheck) {
  const c = after ?? draft;
  const trace = c.trace;
  const name = esc(show.fixtures[c.fixture].name);
  const head = `<div class="mt-flex"><b>${name}</b><span>${c.measured ? show.fixtures[c.fixture].zoomRate + '°/s' : 'No rate'}</span></div>`;
  if (!c.measured)
    return (
      head +
      `<small>Target ${angle(c.targetZoom)} · ${c.rangeKnown ? 'Enter a zoom speed in Motor timing to check arrival.' : 'Select a profile with a mapped zoom range.'}</small>`
    );
  const change = after && angle(draft.error) !== angle(c.error) ? angle(draft.error) + ' → ' : '';
  const legend = `<div class="mt-flex"><span>Landing error</span><strong>${change}${angle(c.error)}</strong></div>`;
  if (!trace || trace.length < 2)
    return head + `<small>GO · ${angle(c.goZoom)} → ${angle(c.targetZoom)} requested</small>` + legend;
  const prior = after ? draft.trace : undefined;
  const samples = prior ? [...trace, ...prior] : trace;
  const low = Math.min(...samples.map((p) => Math.min(p[1], p[2])));
  const high = Math.max(...samples.map((p) => Math.max(p[1], p[2])));
  const range = Math.max(1, high - low);
  const t0 = trace[0][0],
    duration = Math.max(0.001, trace[trace.length - 1][0] - t0);
  const line = (data: typeof trace, column: 1 | 2) =>
    data
      .map(
        (p) =>
          (((p[0] - t0) * 260) / duration + 2).toFixed(2) +
          ',' +
          (40 - (62 * (p[column] - (high + low) / 2)) / range).toFixed(2),
      )
      .join(' ');
  const label = `${angle(c.goZoom)} at GO. Target ${angle(c.targetZoom)}. Simulated ${angle(c.actualZoom)}. Peak error ${angle(c.peakError)}.`;
  return (
    head +
    `<svg viewBox="0 0 264 80" role="img" aria-label="${label}" fill="none"><path stroke="#363846" d="M2 9H262M2 40H262M2 71H262M67 3V77M132 3V77M197 3V77"/>
 ${prior ? `<polyline stroke="#ffc081" stroke-width="1.8" points="${line(prior, 2)}"/>` : ''}
 <polyline stroke="#68ead5" stroke-width="2.6" points="${line(trace, 2)}"/>
 <polyline stroke="#cab4ff" stroke-width="2" stroke-dasharray="5 4" points="${line(trace, 1)}"/>
 </svg><div class="mt-flex mt-scale"><span>GO · ${angle(c.goZoom)}</span><span>+${+duration.toFixed(3)} s · ${angle(c.actualZoom)}</span></div>
 <div class="mt-flex mt-key"><span>Target</span><span>${after ? 'Proposal' : 'Simulated'}</span>${prior ? '<span>Draft</span>' : ''}</div>${legend}`
  );
}

export function zoomCsv(show: Show, rows: ZoomArrival[], proposal?: ZoomArrival[]) {
  const header = [
    'Version',
    'Cue',
    'Cue ID',
    'Cue name',
    'GO s',
    'Deadline s',
    'Arrival s',
    'Interrupted',
    'Fixture',
    'Fixture ID',
    'Fixture name',
    'Rate deg/s',
    'Settle s',
    'Before GO deg',
    'GO request deg',
    'GO simulated deg',
    'Requested deg',
    'Target deg',
    'Simulated deg',
    'Error deg',
    'Peak error deg',
    'Peak at s',
    'Shortfall s',
    'Clipped',
    'Result',
    'Review',
  ];
  const chunks = [csv([header])];
  const write = (version: string, list: ZoomArrival[]) => {
    for (const r of list) {
      const cue = show.cues[r.index];
      const base = [
        version,
        r.index + 1,
        cue.id,
        cue.name,
        r.go,
        r.deadline,
        r.missed ? '' : r.at,
        r.interrupted ? 'Yes' : 'No',
      ];
      if (!r.checks.length) {
        chunks.push(
          csv([
            [
              ...base,
              ...Array(header.length - base.length - 2).fill(''),
              r.missed ? 'Missed frame' : 'No lenses',
              'Yes',
            ],
          ]).slice(1),
        );
        continue;
      }
      chunks.push(
        csv(
          r.checks.map((c) => {
            const f = show.fixtures[c.fixture];
            const value = (v: number) => (c.measured ? +v.toFixed(6) : '');
            return [
              ...base,
              c.fixture + 1,
              f.id,
              f.name,
              f.zoomRate ?? '',
              f.settleSeconds ?? '',
              value(c.startZoom),
              c.goTarget,
              value(c.goZoom),
              c.requestedZoom,
              c.targetZoom,
              value(c.actualZoom),
              value(c.error),
              value(c.peakError),
              value(c.peakAt),
              value(c.late),
              c.clipped ? 'Yes' : 'No',
              result(c),
              c.issue || !c.measured || r.interrupted ? 'Yes' : 'No',
            ];
          }),
        ).slice(1),
      );
    }
  };
  write('Draft', rows);
  if (proposal) write('Proposal', proposal);
  return chunks.join('');
}
