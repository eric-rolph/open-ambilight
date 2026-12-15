import { bindingKey, rehearsalSources } from './interactionPlan';
import { sources, targets, zones, type ReadingSet, type Source } from './routes';
import type { Routing } from './signalSession';

// Draft-only signal overrides. No writes to InteractionInputs, recorder or graph.
export class Rehearsal {
  private overrides = new Map<string, number>();
  private meters: { bar: HTMLElement; value: HTMLElement }[] = [];
  private last = -Infinity;
  constructor(
    private el: HTMLElement,
    draft: Routing,
    stop: () => void,
    refresh: () => void,
  ) {
    el.hidden = false;
    el.innerHTML = `<div class="sig-tools"><strong>Draft monitor</strong><button id="sig-rehearsal-stop">Stop audition</button></div>`;
    el.querySelector('button')!.onclick = stop;
    const bindings = rehearsalSources(draft);
    if (bindings.size) {
      const caption = document.createElement('small');
      caption.textContent = 'Check an input to simulate it in this preview.';
      el.append(caption);
    }
    const inputs = document.createElement('div');
    inputs.className = 'rehearsal-inputs';
    for (const [id, { source, channel, number }] of bindings) {
      const title =
        sources[source] + (source === 'note' || source === 'cc' ? ' ' + number + ' · Ch ' + channel : '');
      const row = document.createElement('div');
      row.innerHTML = `<label><input type="checkbox" data-sim="${id}">${title}</label><input type="range" aria-label="Simulated ${title}" min="0" max="100" value="65" disabled><output>Live</output>`;
      const [enable, fader] = row.querySelectorAll('input');
      const update = () => {
        fader.disabled = !enable.checked;
        fader.style.setProperty('--pct', fader.value + '%');
        row.querySelector('output')!.textContent = enable.checked ? fader.value + '%' : 'Live';
        if (enable.checked) this.overrides.set(id, +fader.value / 100);
        else this.overrides.delete(id);
      };
      enable.onchange = fader.oninput = () => {
        update();
        refresh();
      };
      update();
      inputs.append(row);
    }
    el.append(inputs);
    this.meters = draft.lanes.map((l) => {
      const row = document.createElement('div');
      row.className = 'rehearsal-meter';
      row.innerHTML = `<small>${targets[l.target]} · ${zones[l.zone]}</small><span><i></i></span><output></output>`;
      el.append(row);
      return { value: row.querySelector('output')!, bar: row.querySelector('i')! };
    });
  }
  read(raw: (source: Source, channel: number, number: number) => number | undefined) {
    return (s: Source, c: number, n: number) => this.overrides.get(bindingKey(s, c, n)) ?? raw(s, c, n);
  }
  update(set: ReadingSet, now: number) {
    if (now - this.last < 50) return;
    this.last = now;
    set.forEach(({ lane, reading }, i) => {
      const { value, bar } = this.meters[i];
      bar.style.width = 100 * reading.shaped * reading.mix + '%';
      const label = !lane.on
        ? 'Off'
        : reading.mix
          ? Math.round(reading.value) + (lane.target === 'hue' ? '°' : '%')
          : '—';
      if (value.textContent !== label) value.textContent = label;
    });
  }
  close() {
    this.el.hidden = true;
    this.el.replaceChildren();
    this.overrides.clear();
  }
}
