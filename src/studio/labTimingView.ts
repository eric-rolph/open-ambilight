import { Stage } from './stage';
import type { Show } from './model';
import { labChannelState, type LabReport } from './rigLab';
import type { Patch } from './patch';
import { cycleMs, type Cycle } from './rigTiming';
import { decodeLabFrame } from './labFrames';
import { channelName, slotAddress } from './outputReview';
import { spansOf } from './labFaults';
import { clock, esc, opts } from './ui';

export const showTime = (ms: number) => clock(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0');
export const duration = (v: number) =>
  (v > cycleMs && Number(v.toFixed(2)) === cycleMs ? '>' : '') + v.toFixed(2) + ' ms';

export function timingView(r: LabReport, focus: number, ready: boolean, canEdit: boolean) {
  const { timing: t, overBudget, p99Ms } = r.result;
  const cycle = ready ? t.slowestReady : t.byCue[focus];
  const title = (index: number) => r.cues[index].call + ' · ' + r.cues[index].name;
  const summary = (id: string, name: string, value: number, p99: number, count: number, selected: boolean) =>
    `<button id="rl-${id}" aria-pressed="${selected}">
     <span>${name}</span><b>${duration(value)}</b>
     <small>p99 ${duration(p99)} <span class="${count ? 'late' : ''}">${count} over 25&nbsp;ms</span></small></button>`;
  const lead = t.readyOver
    ? 'Some frames took over 25 ms to prepare. Check scheduled playback at 40 Hz.'
    : overBudget
      ? 'Every frame was ready within 25 ms. Some cycles crossed the limit during receiver checks.'
      : 'Every cycle finished within 25 ms in this run.';
  const choices = Object.fromEntries(t.byCue.map((c, i) => [
    i, title(i) + (ready && focus === i ? ' · Frame preparation' : c ? ' · ' + duration(c.totalMs) + (r.cues[i].exceeded ? ' · ' + r.cues[i].exceeded + ' over' : '') : ' · No sample'),
  ]));
  const header = `<div class="rl-peaks">
   ${summary('full', 'Slowest full cycle', t.slowest.totalMs, p99Ms, overBudget, !ready && cycle?.tick === t.slowest.tick)}
   ${summary('ready', 'Slowest frame preparation', t.slowestReady.readyMs, t.readyP99Ms, t.readyOver, ready)}
  </div>
  <p>${lead}${overBudget ? ' Longest streak · ' + t.longestOver + (t.longestOver === 1 ? ' cycle.' : ' cycles.') : ''}</p>
  <div class="rl-locate"><label for="rl-cycle">Inspect cue</label><select id="rl-cycle">${opts(choices, focus)}</select>
  <button class="box" data-cue="${focus}">Cue trace</button></div>`;
  if (!cycle) return header + '<p>No sample here. The cue fell between two ticks of the 40 Hz clock.</p>';
  const portions = [
    ['Render', cycle.renderMs, '#b5a0ff'],
    ['Encode', cycle.encodeMs, '#74d9ff'],
    ['Decode', cycle.decodeMs, '#60dec2'],
    ['Verify', cycle.checkMs, '#ffc487'],
  ] as const;
  const breakdown = portions.map(([name, ms, color]) =>
    `<span><i style="background:${color}"></i>${name} <b>${duration(ms)}</b></span>`).join('');
  const scale = Math.max(t.budgetMs, cycle.totalMs);
  return header + `<section class="rl-sample">
    <div class="rl-frame"><div id="rl-viewport"></div>
    <div class="rl-caption"><strong>${showTime(cycle.atMs)}</strong><span>${!cycle.tick ? 'First frame' : 'Frame ' + (cycle.tick + 1)}</span></div></div>
    <div class="rl-durations">
      <small>${ready ? 'Slowest frame preparation' : 'Slowest cycle in this cue'}</small>
      <h3>${esc(title(focus))}</h3>
      <div class="rl-split">${breakdown}</div>
      <div class="rl-meter" aria-hidden="true">${portions.map(([,ms,color]) => `<i style="width:${100*ms/scale}%;background:${color}"></i>`).join('')}<b style="left:${100*t.budgetMs/scale}%"></b></div>
      <div class="rl-line"><span>Ready · ${duration(cycle.readyMs)}</span><b class="${cycle.totalMs > t.budgetMs ? 'late' : ''}">Total · ${duration(cycle.totalMs)}</b></div>
      ${canEdit ? `<button class="box" id="rl-design">Open this time in Design</button>
      <button class="box" id="rl-rehearse">Rehearse at 40 Hz</button>` : ''}
    </div>
  </section>
  <small>Decoded channels · No injected faults, video or special effects. Optics are simulated.${canEdit ? ' Both actions close this report. Save JSON to keep the results. Design opens the full timeline. Playback monitor starts in Preview only at this time and stays dark until GO.' : ''}</small>
  <details id="rl-bytes"><summary>Inspect fixture channels</summary></details>
  <details><summary>How to read these times</summary>
  <p>Setup took ${duration(r.result.setupMs)} before playback. ${r.result.preparationFrames ? 'A disposable player sampled ' + r.result.preparationFrames + ' opening frames before GO.' : 'No opening frames were prepared.'} The timed run starts on a fresh player at frame one. At 40 Hz there are 25 ms per frame. Ready includes playback, motor checks and encoding. The full cycle also decodes a healthy receiver and checks it against the intended output. p99 indicates how long 99% of samples took or less. The white line marks the 25 ms limit.</p>
  <p>Elapsed times include scheduling pauses. Startup counts. Faults, extra blackout tests, graphics, network delivery and physical response are outside the measurement. The two peaks can occur on different frames.</p>
  </details>`;
}

type Selection = { open: boolean; fixture: number; range: number };
function channels(details: HTMLElement, patch: Patch, wire: Uint8Array, selected: Selection) {
  // Page by address span even for a single, very large pixel fixture.
  const fixtures = Object.fromEntries(patch.rows.map((row, i) => [i, (i+1) + ' · ' + row.fixture.name]));
  details.insertAdjacentHTML('beforeend', `<div class="rl-selects">
    <label>Fixture<select id="rl-fixture">${opts(fixtures, selected.fixture)}</select></label>
    <label>Address range<select id="rl-span"></select></label></div><div class="rl-bytes"></div>`);
  const unit = details.querySelector<HTMLSelectElement>('#rl-fixture')!;
  const span = details.querySelector<HTMLSelectElement>('#rl-span')!;
  const bytes = details.querySelector<HTMLElement>('.rl-bytes')!;
  function select() {
    if (selected.fixture !== Number(unit.value)) selected.range = 0;
    selected.fixture = Number(unit.value);
    const row = patch.rows[selected.fixture];
    const ranges = spansOf(row);
    span.innerHTML = opts(Object.fromEntries(ranges.map((s,i) => [i, 'U' + slotAddress(s.u,s.start) + ' – ' + s.end])), selected.range);
    function render() {
      const i = selected.range = Number(span.value);
      const s = ranges[i];
      let first = 0;
      for (let j = 0; j < i; j++) first += ranges[j].end - ranges[j].start + 1;
      bytes.innerHTML = Array.from({ length: s.end - s.start + 1 }, (_, j) => {
        const state = labChannelState(row, first + j);
        const label = state === 'mapped' ? '' : ' · ' + state;
        return `<div><small>${slotAddress(s.u,s.start+j)}</small><span>${esc(channelName(row.fixture, first+j))}${label}</span><b>${wire[s.offset+j]}</b></div>`;
      }).join('');
      bytes.scrollTop = 0;
    }
    span.onchange = render;
    render();
  }
  unit.onchange = select;
  select();
}

// A single graphics context follows the report through tab and cue changes.
// Replacing the surrounding controls must not exhaust the editor's GPU contexts.
export function samplePreview(show: Show, patch: Patch) {
  const selected: Selection = { open: false, fixture: 0, range: 0 };
  const snapshot = { ...show, effects: undefined };
  const host = document.createElement('div');
  const canvas = document.createElement('canvas');
  canvas.id = 'rl-stage';
  canvas.setAttribute('aria-label', 'Decoded fixture levels and motor positions');
  host.append(canvas);
  let active = true, raf = 0, at = 0;
  let frame: ReturnType<typeof decodeLabFrame> | undefined;
  const schedule = () => {
    if (!active || raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!active || !host.isConnected || !frame) return;
      stage.render(snapshot, frame, '', false, at);
      host.dataset.at = String(at);
    });
  };
  const stage = new Stage(canvas, schedule);
  stage.gpu.layer.id = 'rl-gl';
  stage.gpu.marker.id = 'rl-selection';
  stage.prepare(show.fixtures);
  const size = new ResizeObserver(schedule);
  size.observe(host);
  return {
    universe: () => patch.rows[selected.fixture]?.spans[selected.range]?.universe ?? patch.universes[0],
    display(root: HTMLElement, cycle: Cycle, wire?: Uint8Array) {
      const viewport = root.querySelector<HTMLElement>('#rl-viewport')!;
      const details = root.querySelector<HTMLDetailsElement>('#rl-bytes')!;
      if (!wire) {
        viewport.textContent = 'Frame storage limit reached. Choose either overall peak to see a retained frame.';
        details.hidden = true;
        return;
      }
      const fill = () => {
        if (details.open && !details.querySelector('select')) channels(details, patch, wire, selected);
      };
      details.open = selected.open;
      details.ontoggle = () => {
        if (!details.isConnected) return;
        selected.open = details.open;
        fill();
      };
      fill();
      frame = decodeLabFrame(show, patch, wire);
      at = cycle.atMs;
      delete host.dataset.at;
      viewport.append(host);
      schedule();
    },
    destroy() {
      active = false;
      cancelAnimationFrame(raf);
      size.disconnect();
      const gl = stage.gpu.active ? stage.gpu.layer.getContext('webgl2') : null;
      stage.gpu.destroy();
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      frame = undefined;
      host.remove();
    },
  };
}
