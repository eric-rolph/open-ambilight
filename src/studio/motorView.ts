import { esc, icon, pad, clock } from './ui';
import type { Show } from './model';
import type { ShowTravelRow } from './showTravel';
import type { TravelCheck } from './referenceTravel';

export const mtSide = `<div id="mt-side" hidden>
  <div class="mt-flex"><b>Motor rehearsal</b><span id="mt-state" data-state="idle" role="status">Ready</span></div>
  <div class="mt-flex"><select id="mt-scope" aria-label="Motor rehearsal scope">
    <option value="all">Whole show</option><option value="range">Cue range</option><option value="selection" hidden>Selected cues</option></select>
    <button type="button" id="mt-run" class="cm-box">Recheck</button>
    <button type="button" id="mt-csv" class="cm-box" title="Download motor report · CSV" aria-label="Download motor report">${icon('Download', 15)} CSV</button>
  </div>
  <div id="mt-range" class="cm-pair" hidden><label>First cue<input id="mt-from" min="2" type="number" value="2"></label>
    <label>Last cue<input id="mt-to" min="2" type="number"></label></div>
  <progress id="mt-progress" hidden></progress>
  <div class="mt-score" id="mt-score" hidden></div>
  <div id="mt-solve" hidden>
    <div class="mt-flex"><button type="button" class="cm-main" id="mt-fit">${icon('Gauge', 16)} Fit moves</button><button type="button" id="mt-one" class="cm-box">Fit this cue</button></div>
    <small>Try earlier position arrivals. Keep GO, fade times and light levels.</small>
  </div>
  <div id="mt-proposal" hidden>
    <strong id="mt-change"></strong>
    <div class="mt-flex"><button type="button" id="mt-accept" class="cm-main">${icon('Check', 15)} Add to draft</button><button type="button" id="mt-discard" class="cm-box">Discard</button></div>
  </div>
  <p id="mt-notice" role="status" hidden></p>
  <div id="mt-filter" class="mt-flex" hidden><b>Arrivals</b>
    <select aria-label="Show arrivals" id="mt-show"><option value="all">All cues</option><option value="risk">Needs review</option><option value="changed">Improved</option></select>
  </div>
  <div id="mt-list"></div>
  <details id="mt-notes"><summary>How to read the simulation</summary>
    <p>Checks the end of each transition after the opener, or the last instant before an interruption. A cut has zero travel time.</p>
    <p>Review means a clipped target, too little time for the move or more than 2° of simulated error on either axis. Shortfall is a speed and settle estimate. Error comes from Studio’s motion model.</p>
    <p>Enter motor rates on each fixture in Design. Defaults are 155°/s pan, 115°/s tilt and no added settling time. Use a real rig to verify movement and clearances.</p>
  </details>
</div>`;
export const mtDock = `<div id="mt-dock" hidden>
  <div class="mt-flex"><strong id="mt-cue"></strong><span id="mt-arrival"></span>
  <button type="button" id="mt-locate" class="cm-box" title="Pause at this arrival">${icon('SkipForward', 13)} Locate</button></div>
  <div id="mt-table" tabindex="0" aria-label="Motor arrivals"></div>
  <div class="mt-flex" id="mt-detail"><span id="mt-focus"></span><button type="button" class="cm-box" id="mt-inspect">Inspect fixture</button></div>
</div>`;
export const deg = (n: number) => +n.toFixed(1) + '°';
export const sec = (n: number) => +n.toFixed(3) + ' s';
export const needsReview = (r: ShowTravelRow) => r.issues > 0 || r.interrupted;
const delta = (a: string | number, b?: string | number) =>
  b !== undefined && a !== b ? `<s>${a}</s> ${b}` : String(a);
const short = (v: number) => (v > 0.00001 ? Math.ceil(v * 1000) + ' ms' : '—');

export function tally(rows: ShowTravelRow[], proposal?: ShowTravelRow[]) {
  const issues = (list: ShowTravelRow[]) => list.reduce((n, r) => n + r.issues, 0);
  const cues = (list: ShowTravelRow[]) => list.filter(needsReview).length;
  return `<span><b>${rows.length}</b>Checked</span><span><b>${delta(cues(rows), proposal && cues(proposal))}</b>Need review</span><span><b>${delta(issues(rows), proposal && issues(proposal))}</b>Moves flagged</span>`;
}
export function arrival(
  show: Show,
  r: ShowTravelRow,
  selected: number,
  after?: ShowTravelRow,
  better = false,
) {
  const result = after ?? r;
  const cue = show.cues[r.index];
  const reason = result.interrupted
    ? 'Interrupted'
    : result.clipped
      ? result.clipped + ' clipped'
      : result.issues
        ? result.issues + ' to review'
        : 'Clear';
  return `<button type="button" data-mt-cue="${r.index}" aria-pressed="${selected === r.index}" class="${better ? 'mt-improved ' : ''}${needsReview(result) ? 'mt-risk' : ''}">
 <small>${pad(r.index + 1)}</small><span><b>${esc(cue.name)}</b><small>${clock(r.at, true)} · ${reason}</small></span>
 <span>${delta(deg(r.lag), after && deg(after.lag))}<small>${better ? 'Improved' : result.late > 0.00001 ? short(result.late) + ' short' : 'Peak error'}</small></span></button>`;
}
export const motorColumns = `<div class="mt-columns"><b>Fixture</b><span>Pan Δ</span><span>Tilt Δ</span><span>Window</span><span>Min. time</span><span>Shortfall</span><span>Axis error</span><span>Result</span></div>`;
export function motorLine(show: Show, check: TravelCheck, selected: number, after?: TravelCheck) {
  const f = show.fixtures[check.fixture],
    c = after ?? check;
  const verdict = c.clipped ? 'Limit' : c.late > 0.00001 ? 'Short' : c.issue ? 'Lag' : 'Clear';
  return `<button type="button" class="mt-columns ${c.issue ? 'mt-risk' : ''}" data-mt-fixture="${c.fixture}" aria-pressed="${selected === c.fixture}">
 <b>${pad(c.fixture + 1)} · ${esc(f.name)}</b><span>${deg(c.pan)}</span><span>${deg(c.tilt)}</span><span>${sec(c.window)}</span><span>${sec(c.required)}</span><span>${short(c.late)}</span>
 <span>${delta(deg(check.lag), after && deg(c.lag))}</span><span>${verdict}</span></button>`;
}
export function focusMotor(show: Show, c: TravelCheck) {
  const f = show.fixtures[c.fixture];
  return `<b>${esc(f.name)}</b> · ${c.measured ? 'Entered' : 'Estimated'} · Pan ${deg(c.startPan)} → ${deg(c.targetPan)} (${deg(c.panError)} off) · Tilt ${deg(c.startTilt)} → ${deg(c.targetTilt)} (${deg(c.tiltError)} off) · Settle ${sec(c.settle)}`;
}
