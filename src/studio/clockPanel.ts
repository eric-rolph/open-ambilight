import type { Show } from './model';
import { atCode, getClock, convertRate } from './syncClock';
import { parseCode, type Rate } from './timecode';
import { validateArtClock, validateChaseDuration, parseArtClock, type ArtClockConfig } from './artTimeCode';
import { byId, esc, icon, opts } from './ui';
import { isPractice } from './clockKit';

const rates = { '24': '24 fps', '25': '25 fps', '29.97df': '29.97 DF', '30': '30 fps' };

export function clockFields(show: Show, practice: boolean) {
  const clock = getClock(show);
  const supported = Object.hasOwn(rates, clock.rate);
  return `<div id="op-transport">
  <label class="op-input">Playback clock<select id="op-position">
    <option value="internal">Internal · Player timer</option>
    <option value="external" ${practice ? 'selected' : ''}>External · ArtTimeCode</option>
  </select></label>
  <fieldset class="op-network" id="op-network" hidden>
   <div class="op-wire">
    <b>${icon('Radio', 16)}ArtTimeCode · UDP 6454</b>
    <button type="button" id="op-loop">Use loopback</button>
    <button type="button" id="op-clock-open">${icon('Upload', 14)}Import JSON</button>
    <input type="file" id="op-clock-file" accept=".json,application/json" hidden>
   </div>
   <div class="op-bind">
    <label>Local adapter IPv4<input id="op-bind" value="127.0.0.1" inputmode="decimal" maxlength="15" autocomplete="off"></label>
    <label>Sender IPv4<input id="op-source" value="127.0.0.1" inputmode="decimal" maxlength="15" autocomplete="off"></label>
    <label>Stream ID<input id="op-stream" type="number" value="0" min="0" max="255"></label>
   </div>
   <div class="op-origin">
    <label>Frame rate<select id="op-rate">${supported ? '' : '<option value="">Choose a rate</option>'}${(['24', '25', '29.97df', '30'] as const).map((id) => opts({ [id]: rates[id] }, clock.rate)).join('')}</select></label>
    <label>Show start<input id="op-start" maxlength="11" spellcheck="false" value="${esc(atCode(clock, 0))}"></label>
    <div>End label<output id="op-end"></output></div>
   </div>
   <div class="op-pack"><label class="check"><input id="op-include" type="checkbox" checked>Include player</label><span id="op-kind"></span></div>
   <p id="op-clock-error" class="warn" role="alert" hidden></p>
  </fieldset></div>`;
}

export function attachClockFields(show: Show, refresh: () => void) {
  const field = (id: string) => byId<HTMLInputElement>('op-' + id);
  const position = byId<HTMLSelectElement>('op-position');
  const rate = byId<HTMLSelectElement>('op-rate');
  const network = byId<HTMLFieldSetElement>('op-network');
  const stream = field('stream'),
    local = field('bind'),
    source = field('source'),
    start = field('start');
  const file = field('clock-file');
  const error = byId('op-clock-error');
  const clock = getClock(show);
  let previous: Rate = clock.rate;
  let generation = 0;
  function note(text: string) {
    error.textContent = text;
    error.hidden = !text;
  }
  function config(): ArtClockConfig {
    const result = validateArtClock({
      version: 1,
      protocol: 'artnet',
      bind: local.value.trim(),
      source: source.value.trim(),
      stream: stream.valueAsNumber,
      rate: rate.value,
      start: start.value.trim(),
    });
    validateChaseDuration(show.duration, result.rate);
    return result;
  }
  function update() {
    try {
      const result = config();
      const c = { ...clock, rate: result.rate, origin: parseCode(result.start, result.rate) };
      byId('op-end').textContent = atCode(c, show.duration);
      byId('op-kind').textContent = isPractice(result)
        ? 'Practice clock · This computer only'
        : 'External sender · Unicast';
      note('');
      return true;
    } catch (e) {
      byId('op-end').textContent = '—';
      byId('op-kind').textContent = '';
      note(e instanceof Error ? e.message : 'Check the timecode settings.');
      return false;
    }
  }
  function change() {
    generation++;
    refresh();
  }
  rate.onchange = () => {
    if (rate.value) {
      try {
        const origin = parseCode(start.value, previous);
        start.value = atCode(convertRate({ ...clock, rate: previous, origin }, rate.value as Rate), 0);
      } catch {
        /* Preserve an unfinished label until the operator corrects it. */
      }
      previous = rate.value as Rate;
    }
    change();
  };
  byId('op-loop').onclick = () => {
    local.value = source.value = '127.0.0.1';
    change();
  };
  byId('op-clock-open').onclick = () => file.click();
  file.onchange = async () => {
    const data = file.files?.[0];
    file.value = '';
    if (!data) return;
    const request = ++generation;
    try {
      if (data.size > 4096) throw Error('Choose a timecode file of 4 KiB or less.');
      const result = parseArtClock(
        new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await data.arrayBuffer()),
      );
      if (request !== generation || !file.isConnected || network.disabled) return;
      local.value = result.bind;
      source.value = result.source;
      stream.value = String(result.stream);
      rate.value = previous = result.rate;
      start.value = result.start;
      change();
    } catch (e) {
      if (request === generation) note(e instanceof Error ? e.message : 'Check the clock JSON.');
    }
  };
  for (const el of [local, source, stream, start, field('include')]) el.oninput = change;
  position.onchange = change;
  return {
    selected: () => position.value === 'external',
    config,
    include: () => field('include').checked,
    busy(busy: boolean) {
      if (busy) generation++;
      network.disabled = position.disabled = busy;
    },
    render(timeline: boolean) {
      byId('op-transport').hidden = !timeline;
      network.hidden = !timeline || position.value !== 'external';
      return network.hidden || update();
    },
  };
}
