import type { Show } from './model';
import { callLabel } from './callNumbers';
import { scoreLimits, compareScoreSample } from './scoreSample';
import { channelPanel } from './cadChannelPanel';
import { modeLabel } from './cadChannelReview';
import { addressOf } from './outputReview';
import { clock, esc, opts } from './ui';
import type { productionPreview } from './productionPreview';
import './scoreImpact.css';

type Preview = ReturnType<typeof productionPreview>;
type Selection = {
  edit?: (layer: number, time: number) => void;
  original: Show; current: Show; index: number; preview: Preview; source: string;
  name: string; baseline: string; time?: number; onCue: (index: number) => void;
};
type Limits = ReturnType<ReturnType<typeof scoreLimits>>;
const stamp = (t: number) => {
  const ms = Math.round(t * 1000);
  return clock(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0');
};

export function scoreImpact(host: HTMLElement, inspect: (unit: number) => void, signal: AbortSignal) {
  host.innerHTML = `
    <div class="ei-toolbar">
      <label>Cue<select id="eq-impact-cue"></select></label>
      <button type="button" class="box" id="eq-impact-next">Next with limits</button>
      <span id="eq-impact-origin"></span>
    </div>
    <div class="ei-grid">
      <div class="ei-left">
        <h3 id="eq-impact-summary"></h3>
        <p>Layer requests before tracking, fades and other playbacks. Select a limit to see which fixtures it affects.</p>
        <div id="eq-impact-list"></div>
        <p id="eq-impact-advice"></p>
        <label id="eq-impact-picker">Affected fixture<select id="eq-impact-fixture"></select></label>
        <p id="eq-impact-unit"></p>
        <div class="ei-actions">
          <button type="button" id="eq-impact-edit" class="box">Edit layer in Design</button>
          <button type="button" id="eq-impact-open" class="box">See equipment</button>
          <button type="button" id="eq-impact-trace" class="box">Trace channels</button>
        </div>
      </div>
      <div class="ei-right">
        <div class="ei-line"><h3>Output at playhead</h3><output id="eq-impact-time"></output></div>
        <div class="ei-line">
          <button type="button" id="eq-impact-back" title="Back 25 ms" aria-label="Back 25 milliseconds">−25 ms</button>
          <input type="range" aria-label="Cue inspection time" step="any" id="eq-impact-scrub">
          <button type="button" id="eq-impact-forward" title="Forward 25 ms" aria-label="Forward 25 milliseconds">+25 ms</button>
        </div>
        <p id="eq-impact-count" role="status"></p>
        <small id="eq-impact-note"></small>
        <details id="mi-channels" open></details>
      </div>
    </div>`;
  const get = <T extends HTMLElement = HTMLElement>(name: string) =>
    host.querySelector<T>('#eq-impact-' + name)!;
  const button = (id: string) => get<HTMLButtonElement>(id);
  const list = get('list'), cue = get<HTMLSelectElement>('cue');
  const fixture = get<HTMLSelectElement>('fixture'), scrub = get<HTMLInputElement>('scrub');
  const details = host.querySelector<HTMLDetailsElement>('#mi-channels')!;
  const channels = channelPanel(details, render, () => {});
  details.querySelector('summary')!.textContent = 'Inspect DMX channels';
  let active: Selection | undefined, limits: Limits = [], selected = 0;
  let position = 0, lo = 0, hi = 0, pending = 0;
  let lastFixture = 0;
  function render() {
    if (!active || signal.aborted || host.hidden) return;
    const { original, current, preview, source, name, baseline } = active;
    try {
      const result = compareScoreSample(original, current, position, preview.sample(position), source);
      const { frame, slots, changed } = result;
      const single = name === 'Current show' && !slots;
      frame.sides = { before: baseline, after: name, single };
      const delta = slots.toLocaleString() + (slots === 1 ? ' changed slot' : ' changed slots') +
        ' · ' + changed.size.toLocaleString() + (changed.size === 1 ? ' fixture' : ' fixtures') + ' · ';
      get('count').textContent = (single ? '' : delta) + frame.packet.count.toLocaleString() + ' patched slots';
      const before = frame.beforeIndex!;
      const from = single ? '' : baseline + ' cue ' + callLabel(original.cues[before], before) + ' → ';
      frame.proposal = from + name + ' · ' + frame.proposal;
      get('note').textContent = from +
        name + ' cue ' + callLabel(current.cues[frame.row.index], frame.row.index) + ' · ' + source +
        (single ? '.' : '. Same preview sample on both sides.') +
        ' Encoded targets only. No motor history, live inputs, executor rides or equipment output.';
      channels.show(frame);
    } catch (error) {
      channels.clear('No channel data for this comparison.');
      get('count').textContent = error instanceof Error ? error.message : 'Check the patch.';
      get('note').textContent = 'Choose a time covered by both shows and check each patch.';
    }
  }
  function seek(t: number, defer = false) {
    clearTimeout(pending);
    position = Math.max(lo, Math.min(hi, t));
    scrub.value = String(position);
    scrub.setAttribute('aria-valuetext', stamp(position));
    get('time').textContent = stamp(position);
    button('back').disabled = position <= lo;
    button('forward').disabled = position >= hi;
    if (defer) {
      channels.clear('Sampling…');
      get('count').textContent = 'Comparing…';
      pending = window.setTimeout(render, 85);
    } else render();
  }
  function unit() {
    const f = active?.current.fixtures[Number(fixture.value) - 1];
    if (f) lastFixture = Number(fixture.value);
    get('unit').textContent = f ? modeLabel(f) + ' · U' + addressOf(f) : '';
    get('picker').hidden = button('open').hidden = button('trace').hidden = !f;
  }
  function select(i: number) {
    selected = i;
    list.querySelectorAll('button').forEach((b, n) => b.setAttribute('aria-pressed', String(i === n)));
    const limit = limits[i];
    const advice = get('advice');
    advice.hidden = !limit;
    if (limit) {
      const reason = limit.label.split(' · ')[0];
      advice.textContent = reason === 'House movement'
        ? 'Only the stage aim is encoded. Choose a stage focus or hold the position to match the rig.'
        : reason === 'Gobo artwork'
          ? 'Select a mapped wheel slot in the programmer to use a physical gobo.'
        : reason === 'No enabled fixture in target'
          ? 'Check the layer target and selection. No enabled fixtures receive this layer.'
        : reason.endsWith('beyond model range')
          ? 'Inspect the mode’s range. Adjust the layer and its keyframes to avoid clipping.'
        : reason === 'Use tracked tilt for hybrid movement'
          ? 'Program tilt as a tracked attribute instead of using a layer sweep.'
          : 'These fixtures lack the requested control. Target compatible fixtures or change the layer.';
    }
    button('edit').hidden = !active?.edit || !limit;
    const numbers = limit?.fixtures ?? [];
    fixture.replaceChildren(...numbers.map(n => new Option('#' + n + ' · ' + active!.current.fixtures[n - 1].name, String(n))));
    if (numbers.includes(lastFixture)) fixture.value = String(lastFixture);
    unit();
  }
  function update(state: Selection) {
    const { current, index } = state;
    const same = active?.index === index;
    active = state;
    const review = scoreLimits(current);
    const flagged: number[] = [];
    const titles = current.cues.map((c, i) => {
      const entries = review(i);
      if (index === i) limits = entries;
      if (entries.length) flagged.push(i);
      const row = c.callNumber === undefined ? '' : ' · Row ' + (i + 1);
      return [i, callLabel(c, i) + ' · ' + c.name + row + (entries.length ? ' · ' + entries.length + (entries.length === 1 ? ' limit' : ' limits') : '')];
    });
    cue.innerHTML = opts(Object.fromEntries(titles), index);
    get('origin').textContent = state.name + ' · ' + flagged.length + ' of ' + current.cues.length + ' cues with limits';
    const next = flagged.find(n => n > index) ?? flagged[0];
    button('next').disabled = next === undefined || next === index;
    button('next').onclick = () => { if (next !== undefined) state.onCue(next); };
    const affected = new Set(limits.flatMap(l => l.fixtures)).size;
    get('summary').textContent = limits.length
      ? limits.length + (limits.length === 1 ? ' limit' : ' limits') + ' · ' + affected + (affected === 1 ? ' fixture' : ' fixtures')
      : 'No layer limits found';
    list.innerHTML = limits.length ? limits.map(limit =>
      `<button type="button"><span>${esc(limit.name)}</span><strong>${esc(limit.label)}</strong></button>`,
    ).join('') : '<p>All checked layer requests fit their mapped controls. Physical performance still needs verification.</p>';
    select(same && selected < limits.length ? selected : 0);
    if (!same) list.scrollTop = 0;
    lo = current.cues[index].time;
    const end = current.cues[index + 1]?.time ?? current.duration;
    hi = end - Math.min(0.001, (end - lo) / 2);
    if (state.time !== undefined && state.time < end) hi = Math.max(hi, state.time);
    scrub.min = String(lo);
    scrub.max = String(hi);
    const start = state.time !== undefined && state.time >= lo && state.time < end
      ? state.time : same ? position : lo + Math.min((hi - lo) * 0.6, Math.max(0.4, current.cues[index].fade + 0.05));
    seek(start);
  }
  cue.onchange = () => active?.onCue(Number(cue.value));
  list.onclick = e => {
    const item = (e.target as Element).closest('button');
    if (item) select(Array.from(list.children).indexOf(item));
  };
  fixture.onchange = unit;
  button('edit').onclick = () => {
    const limit = limits[selected];
    if (limit) active?.edit?.(limit.layer - 1, position);
  };
  button('open').onclick = () => { if (fixture.value) inspect(Number(fixture.value) - 1); };
  button('trace').onclick = () => {
    if (!fixture.value) return;
    channels.inspectFixture(Number(fixture.value));
    host.querySelector<HTMLInputElement>('#mi-channel-search')!.focus();
    details.scrollIntoView({ block: 'nearest' });
  };
  button('back').onclick = () => seek(position - 0.025);
  button('forward').onclick = () => seek(position + 0.025);
  scrub.oninput = () => seek(scrub.valueAsNumber, true);
  scrub.onchange = () => seek(scrub.valueAsNumber);
  signal.addEventListener('abort', () => {
    clearTimeout(pending);
    channels.clear();
    active = undefined;
  }, { once: true });
  return { update, position: () => position, clear() {
    clearTimeout(pending);
    channels.clear('Recheck the score before comparing.');
    get('count').textContent = 'No valid score to compare.';
    get('note').textContent = '';
    active = undefined;
  }};
}
