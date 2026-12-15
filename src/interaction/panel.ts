import './signals.css';
import { InteractionInputs } from './inputs';
import { exportMax, maxPatchSize, readMax } from './maxExchange';
import {
  Envelope,
  route,
  sources,
  targets,
  curves,
  shapes,
  zones,
  preset,
  presets,
  targetsFor,
  encode,
  decode,
  limit,
  type Lane,
  type Zone,
  type Source,
  type Surface,
  type ReadingSet,
} from './routes';

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const docs = 'https://github.com/eric-rolph/open-ambilight/blob/main/docs/';
type Music = { kick: number; bass: number; melody: number };
const label = (l: Lane, surface: Surface) =>
  (surface === 'wall' && l.source === 'melody' ? 'Mid / other' : sources[l.source]) +
  (l.source === 'cc' || l.source === 'note' ? ' ' + l.number : '');
const option = (value: string, text: string) => `<option value="${value}">${text}</option>`;

export class Signals {
  private el = document.createElement('section');
  private io = new InteractionInputs(() => this.syncPorts());
  private selected = 0;
  private data: Lane[];
  private env: Envelope[] = [];
  private result: ReadingSet = [];
  private x = 0.5;
  private y = 0.5;
  private pressed = false;
  private tap = false;
  private pointer?: number;
  private lastPlot = -Infinity;
  private lastRaw = 0;
  private trace: number[][] = [];
  private prior = false;
  private bypass = false;
  private disposed = false;
  private opening = 0;
  private history: Lane[][] = [];
  private future: Lane[][] = [];
  private q = <T extends HTMLElement = HTMLElement>(id: string) => this.el.querySelector<T>('#sig-' + id)!;
  constructor(
    private surface: Surface,
    private refresh: () => void,
    private close: () => void,
    initial: Lane[],
    private available: Zone[] = ['all'],
    bypassed = false,
  ) {
    this.data = initial.map((l) => ({ ...l }));
    this.el.className = 'sig';
    this.el.setAttribute('aria-label', 'Signal routing');
    this.el.innerHTML = `<div class="sig-top"><strong>Signals</strong><span>Preview</span><button id="sig-bypass" aria-pressed="false">Bypass</button><button id="sig-close" title="Close Signals" aria-label="Close Signals">×</button></div>
      <div class="sig-tools"><select id="sig-preset" aria-label="Signal preset">${presets.map((p, i) => option(String(i), p)).join('')}<option value="" disabled>Custom</option></select><button id="sig-undo" title="Undo route edit" aria-label="Undo route edit">↶</button><button id="sig-redo" title="Redo route edit" aria-label="Redo route edit">↷</button></div>
      <div id="sig-pad" role="button" tabindex="0" aria-label="Touch pad. Drag or hold Space and use arrow keys.">
        <div class="sig-orb"></div><span id="sig-xy">Hold and drag</span><span id="sig-axes"></span>
      </div>
      <div class="sig-tools"><strong>Routes</strong><small id="sig-total"></small><button id="sig-add">＋ Add</button></div>
      <div id="sig-list"></div>
      <div class="sig-scope"><canvas width="520" height="92" id="sig-plot" aria-label="Recent input and response"></canvas>
        <div><span id="sig-raw">Input</span><span id="sig-out">Output</span></div></div>
      <div id="sig-editor"></div>
      <details id="sig-devices"><summary>MIDI &amp; OSC</summary>
        <div class="sig-tools"><button id="sig-midi">Enable MIDI</button><small id="sig-midiState"></small></div>
        <select hidden id="sig-port" aria-label="MIDI port"></select>
        <div class="sig-tools"><button id="sig-osc">Preview OSC</button><small id="sig-oscState"></small></div>
        <p>${this.io.oscAvailable ? 'Start OSC in the <a href="http://127.0.0.1:5199/" target="_blank" rel="noopener">local monitor ↗</a>.' : 'OSC requires <a href="' + docs + 'signals.md" target="_blank" rel="noopener">local Studio ↗</a>.'}</p>
        <div class="sig-tools"><a href="./extras/Interaction.maxpat" download>Max patch ↓</a><a href="./extras/touchdesigner_level.py" download>TouchDesigner DAT ↓</a></div>
      </details>
      <div class="sig-tools"><button id="sig-save">Save routes</button><button id="sig-load" title="Open Signals JSON or a Signals Max patch">Open</button><input type="file" id="sig-file" accept=".json,.maxpat" hidden><a href="${docs}signals.md" target="_blank" rel="noopener">Guide ↗</a></div>
      <div class="sig-tools"><button id="sig-max">Export Max patch</button><a href="${docs}max-exchange.md" target="_blank" rel="noopener">Edit in Max ↗</a></div>
      <p id="sig-status" role="status"></p>`;
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        this.undo(e.shiftKey);
      }
      if (e.key !== 'Tab') e.stopPropagation();
    });
    this.q('close').onclick = () => this.close();
    this.q('undo').onclick = () => this.undo(false);
    this.q('redo').onclick = () => this.undo(true);
    this.q('bypass').onclick = () => {
      this.bypass = !this.bypass;
      this.q('bypass').setAttribute('aria-pressed', String(this.bypass));
      this.q('bypass').textContent = this.bypass ? 'Resume' : 'Bypass';
      this.el.classList.toggle('sig-muted', this.bypass);
      this.clear();
      this.status(this.bypass ? 'Underlying look only.' : '');
    };
    this.q<HTMLSelectElement>('preset').onchange = () => {
      this.replace(preset(+this.q<HTMLSelectElement>('preset').value, this.surface), 0);
    };
    this.q('add').onclick = () =>
      this.replace([...this.data, route('down', 'gain', { low: 100, high: 35 })], this.data.length);
    this.q('midi').onclick = () => {
      if (this.io.port || this.io.ports().length) this.io.stopMidi();
      else void this.io.midi();
    };
    this.q<HTMLSelectElement>('port').onchange = () =>
      this.io.select(this.q<HTMLSelectElement>('port').value);
    this.q('osc').onclick = () => (this.io.oscEnabled ? this.io.stopOSC() : this.io.startOSC());
    const save = (max: boolean) => {
      const a = document.createElement('a');
      const data = max ? exportMax(this.surface, this.data) : encode(this.surface, this.data);
      a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      a.download = 'Signals-' + this.surface + (max ? '.maxpat' : '.json');
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    };
    this.q('save').onclick = () => save(false);
    this.q('max').onclick = () => save(true);
    const file = this.q<HTMLInputElement>('file');
    this.q('load').onclick = () => file.click();
    file.onchange = () => {
      const f = file.files?.[0];
      file.value = '';
      if (f) void this.openFile(f);
    };
    const pad = this.q('pad');
    const position = (e: PointerEvent) => {
      const b = pad.getBoundingClientRect();
      this.x = clamp((e.clientX - b.left) / b.width);
      this.y = clamp(1 - (e.clientY - b.top) / b.height);
      this.drawPad();
    };
    pad.onpointerdown = (e) => {
      if (e.button !== 0 || this.pointer !== undefined) return;
      pad.setPointerCapture(e.pointerId);
      this.pointer = e.pointerId;
      this.pressed = this.tap = true;
      position(e);
    };
    pad.onpointermove = (e) => {
      if (e.pointerId === this.pointer) position(e);
    };
    pad.onpointerup =
      pad.onlostpointercapture =
      pad.onpointercancel =
        (e) => {
          if (this.pointer === e.pointerId) {
            this.pressed = false;
            this.pointer = undefined;
            this.drawPad();
          }
        };
    pad.onkeydown = (e) => {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        this.pressed = this.tap = true;
      } else if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        this.x = clamp(this.x + (e.key === 'ArrowRight' ? 0.05 : e.key === 'ArrowLeft' ? -0.05 : 0));
        this.y = clamp(this.y + (e.key === 'ArrowUp' ? 0.05 : e.key === 'ArrowDown' ? -0.05 : 0));
      }
      this.drawPad();
    };
    pad.onkeyup = (e) => {
      if (e.code === 'Space' || e.code === 'Enter') {
        this.pressed = false;
        this.drawPad();
      }
    };
    pad.onblur = () => {
      if (this.pointer === undefined) {
        this.pressed = false;
        this.drawPad();
      }
    };
    window.addEventListener('blur', this.clear);
    window.addEventListener('pagehide', this.clear);
    document.addEventListener('visibilitychange', this.clear);
    this.render();
    if (bypassed) this.q('bypass').click();
  }

  get bypassed() {
    return this.bypass;
  }
  async openFile(file: File): Promise<void> {
    const ticket = ++this.opening;
    const max = /\.maxpat$/i.test(file.name);
    try {
      if (max && file.size > maxPatchSize) throw Error('Choose a Max patch up to 5 MiB.');
      if (!max && file.size > 32768) throw Error('Choose a Signals file under 32 KB.');
      const text = await file.text();
      if (this.disposed || ticket !== this.opening) return;
      const imported = (max ? readMax : decode)(text, this.surface);
      if (imported.some((l) => !this.available.includes(l.zone)))
        throw Error('This stage is missing a group in the file.');
      this.io.stopMidi();
      this.io.stopOSC();
      if (!this.bypass) this.q('bypass').click();
      this.replace(imported, 0);
      this.status(
        max
          ? 'Max routes loaded in bypass. Review and select Resume. No patch code runs.'
          : 'Routes opened in bypass. Review and select Resume.',
      );
    } catch (e) {
      if (!this.disposed && ticket === this.opening)
        this.status(e instanceof SyntaxError ? 'Choose a valid Signals JSON or Max patch.' : String(e));
    }
  }
  mount(parent: HTMLElement) {
    parent.append(this.el);
  }
  lanes() {
    return this.data.map((l) => ({ ...l }));
  }
  dispose() {
    this.disposed = true;
    this.io.dispose();
    window.removeEventListener('blur', this.clear);
    window.removeEventListener('pagehide', this.clear);
    document.removeEventListener('visibilitychange', this.clear);
    this.el.remove();
  }
  private clear = () => {
    this.pressed = this.tap = false;
    this.pointer = undefined;
    this.io.release();
    this.env = [];
    this.trace = [];
    this.drawPad();
  };
  private drawPad() {
    const pad = this.q('pad');
    pad.style.setProperty('--x', 100 * this.x + '%');
    pad.style.setProperty('--y', 100 * (1 - this.y) + '%');
    pad.classList.toggle('held', this.pressed);
    this.q('xy').textContent = this.pressed
      ? `X ${Math.round(this.x * 100)}   Y ${Math.round(this.y * 100)}`
      : 'Hold and drag';
    this.refresh();
  }
  private status(text: string) {
    this.q('status').textContent = text;
  }
  private syncPorts() {
    if (this.disposed) return;
    const io = this.io,
      ports = io.ports();
    const sel = this.q<HTMLSelectElement>('port');
    if (JSON.stringify(ports) !== sel.dataset.ports) {
      sel.replaceChildren(new Option('Choose port', ''), ...ports.map((p) => new Option(p.name, p.id)));
      sel.dataset.ports = JSON.stringify(ports);
    }
    sel.value = io.port;
    sel.hidden = !ports.length;
    this.q('midiState').textContent = io.midiStatus;
    this.q('midi').textContent = io.port || ports.length ? 'Stop MIDI' : 'Enable MIDI';
    this.q<HTMLButtonElement>('osc').disabled = !io.oscAvailable;
    this.q('osc').textContent = io.oscEnabled ? 'Stop OSC' : 'Preview OSC';
    this.q('oscState').textContent = io.oscAvailable ? io.oscStatus : 'Local only';
    const learn = this.q<HTMLButtonElement>('learn');
    if (learn) {
      learn.disabled = !io.port;
      learn.textContent = io.learning ? 'Cancel learn' : 'Learn MIDI';
    }
    this.refresh();
  }
  private replace(next: Lane[], index: number, keepFields = false) {
    if (!next.length || next.length > limit) return;
    this.history.push(this.data);
    if (this.history.length > 48) this.history.shift();
    this.future = [];
    this.data = next;
    this.selected = index;
    this.render(keepFields);
  }
  private undo(redo: boolean) {
    const prev = (redo ? this.future : this.history).pop();
    if (!prev) return;
    (redo ? this.history : this.future).push(this.data);
    this.data = prev;
    this.selected = Math.min(this.selected, prev.length - 1);
    this.render();
  }
  private patch(diff: Partial<Lane>, keepFields = false) {
    const next = [...this.data],
      i = this.selected;
    next[i] = { ...next[i], ...diff };
    try {
      decode(encode(this.surface, next), this.surface);
      this.replace(next, i, keepFields);
    } catch {
      this.render(keepFields);
      this.status(
        next[i].inLow >= next[i].inHigh
          ? 'Minimum must be below maximum.'
          : 'Rearm must be below the trigger.',
      );
    }
  }
  private render(keepFields = false) {
    this.io.cancelLearn();
    this.status('');
    const prior = new Map(this.result.map((row, i) => [row.lane, this.env[i]]));
    this.env = this.data.map((l) => prior.get(l) ?? new Envelope());
    this.result = this.data.map((lane, i) => ({ lane, reading: this.env[i].reading }));
    this.trace = [];
    this.lastPlot = -Infinity;
    const lane = this.data[this.selected],
      keys = Object.keys(sources) as Source[];
    const current = presets.findIndex(
      (_, i) => encode(this.surface, preset(i, this.surface)) === encode(this.surface, this.data),
    );
    this.q<HTMLSelectElement>('preset').value = current < 0 ? '' : String(current);
    this.q<HTMLButtonElement>('undo').disabled = !this.history.length;
    this.q<HTMLButtonElement>('redo').disabled = !this.future.length;
    this.q<HTMLButtonElement>('add').disabled = this.data.length >= limit;
    this.q('total').textContent = this.data.length + ' / ' + limit;
    const assigned = this.data.some((l) => l.on && ['down', 'x', 'y'].includes(l.source));
    this.q('axes').textContent = assigned ? 'X / Y' : 'Pad unassigned';
    this.q('pad').hidden = !assigned;
    const list = this.q('list');
    list.replaceChildren();
    this.data.forEach((l, i) => {
      const line = document.createElement('div');
      line.className = 'sig-line';
      line.classList.toggle('chosen', i === this.selected);
      line.innerHTML = `<input type="checkbox" aria-label="Enable route ${i + 1}" ${l.on ? 'checked' : ''}>
      <button aria-pressed="${i === this.selected}" aria-label="Edit route ${i + 1}"><span>${label(l, this.surface)}</span><i></i><span>${targets[l.target]}</span></button>`;
      line.querySelector('button')!.onclick = () => {
        this.selected = i;
        this.render();
        this.q<HTMLButtonElement>('list').querySelectorAll('button')[i].focus({ preventScroll: true });
      };
      line.querySelector('input')!.onchange = () => {
        this.selected = i;
        this.patch({ on: !l.on });
      };
      list.append(line);
    });
    const select = (key: keyof Lane, title: string, choices: string[], names: Record<string, string>) =>
      `<label>${title}<select id="sig-${key}" data-route="${key}">${choices.map((k) => option(k, names[k])).join('')}</select></label>`;
    const num = (key: keyof Lane, title: string, low: number, high: number) =>
      `<label>${title}<input type="number" id="sig-${key}" data-route="${key}" min="${low}" max="${high}" value="${lane[key]}"></label>`;
    const degrees = lane.target === 'hue',
      min = degrees ? -180 : 0,
      max = degrees ? 180 : 100,
      unit = degrees ? '°' : '%';
    const midi = ['note', 'cc'].includes(lane.source);
    const editor = this.q('editor');
    // Keep numeric fields mounted while tabbing, dragging the spinner or clicking another control.
    if (keepFields) {
      for (const field of editor.querySelectorAll<HTMLInputElement>('input[data-route]'))
        field.value = String(lane[field.dataset.route as keyof Lane]);
      this.q('range-label').textContent = `Input range · ${lane.inLow}–${lane.inHigh}%`;
      this.refresh();
      return;
    }
    editor.innerHTML = `<div class="sig-grid">
      ${select('source', 'Input', keys, this.surface === 'wall' ? { ...sources, melody: 'Mid / other' } : sources)}${select('target', 'Control', targetsFor(this.surface), targets)}
      ${this.surface === 'stage' ? select('zone', 'Group', this.available, zones) : select('curve', 'Curve', Object.keys(curves), curves)}
      ${select('shape', 'Mode', Object.keys(shapes), shapes)}
      ${midi ? num('channel', 'Channel', 1, 16) + num('number', lane.source === 'cc' ? 'Controller' : 'Note', 0, 127) : ''}
      ${num('low', 'From ' + unit, min, max)}${num('high', 'To ' + unit, min, max)}
      ${num('attack', 'Attack ms', 0, 3000)}${num('release', 'Release ms', 0, 5000)}
      ${lane.shape !== 'follow' ? num('threshold', 'Trigger %', 1, 100) + num('reset', 'Rearm %', 0, 99) : ''}
      ${lane.shape === 'pulse' ? num('hold', 'Hold ms', 10, 3000) + num('cooldown', 'Cooldown ms', 0, 5000) : ''}
      ${this.surface === 'stage' ? select('curve', 'Curve', Object.keys(curves), curves) : ''}
      <button id="sig-remove" ${this.data.length === 1 ? 'disabled' : ''}>Remove</button>
      </div>
      <details class="sig-scale" ${lane.inLow || lane.inHigh !== 100 ? 'open' : ''}>
        <summary id="sig-range-label">Input range · ${lane.inLow}–${lane.inHigh}%</summary>
        <div class="sig-grid">${num('inLow', 'Minimum %', 0, 99)}${num('inHigh', 'Maximum %', 1, 100)}</div>
      </details>
      ${midi ? '<button id="sig-learn">Learn MIDI</button>' : ''}
      <p>${lane.target === 'gain' ? 'Intensity scales the existing look. ' : lane.target === 'mix' ? 'Choose a media source first. ' : ''}${lane.shape === 'pulse' ? 'One shot fires on a new crossing after rearm.' : lane.shape === 'gate' ? 'Cross the trigger to open. Fall to rearm to close.' : 'The last active route to a control wins.'}</p>`;
    for (const el of editor.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-route]')) {
      const k = el.dataset.route as keyof Lane;
      el.value = String(lane[k]);
      el.onchange = () => {
        if (!el.value || !el.checkValidity()) {
          this.status('Choose a whole number within the range.');
          el.value = String(this.data[this.selected][k]);
          return;
        }
        const diff: Partial<Lane> = { [k]: el instanceof HTMLInputElement ? Number(el.value) : el.value };
        if (diff.target && diff.target !== lane.target) {
          const d = route(lane.source, diff.target);
          diff.low = d.low;
          diff.high = d.high;
        }
        if (el instanceof HTMLInputElement) return this.patch(diff, true);
        this.patch(diff);
        this.q(k)?.focus({ preventScroll: true });
      };
    }
    this.q('remove').onclick = () =>
      this.replace(
        this.data.filter((_, i) => i !== this.selected),
        Math.max(0, this.selected - 1),
      );
    if (midi) {
      this.q('learn').onclick = () =>
        this.io.learning
          ? this.io.cancelLearn()
          : this.io.learn((b) => this.patch({ source: b.kind, channel: b.channel, number: b.number }));
    }
    if (midi || lane.source === 'osc') this.q<HTMLDetailsElement>('devices').open = true;
    this.syncPorts();
    this.refresh();
  }
  tick(now: number, music?: Music) {
    const touched = this.pressed || this.tap;
    const touch = touched && !document.hidden;
    this.tap = false;
    this.result = this.data.map((lane, i) => {
      const k = lane.source;
      const value =
        k === 'x' || k === 'y' || k === 'down'
          ? touch
            ? k === 'down'
              ? 1
              : this[k]
            : undefined
          : k === 'kick' || k === 'bass' || k === 'melody'
            ? music?.[k]
            : this.io.read(k, lane.channel, lane.number);
      const env = (this.env[i] ??= new Envelope());
      return { lane, reading: env.step(lane, now, this.bypass ? undefined : value) };
    });
    const active = !this.bypass && this.result.some((item) => item.lane.on && item.reading.mix > 0);
    // A paused wall only schedules frames through the tail. Always draw the final return.
    if (
      now - this.lastPlot >= 40 ||
      active !== this.prior ||
      (this.result[this.selected].reading.raw > 0 && !this.lastRaw)
    ) {
      this.lastPlot = now;
      const { lane, reading: r } = this.result[this.selected];
      this.lastRaw = r.raw;
      this.trace.push([r.raw, r.shaped * r.mix]);
      if (this.trace.length > 100) this.trace.shift();
      const canvas = this.q<HTMLCanvasElement>('plot'),
        ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, 520, 92);
      ctx.lineWidth = 3;
      for (let n = 0; n < 2; n++) {
        ctx.beginPath();
        ctx.strokeStyle = n ? '#bba4ff' : '#68e3cc';
        this.trace.forEach((pair, i) =>
          ctx.lineTo(519 - (this.trace.length - 1 - i) * 5.2, 87 - pair[n] * 82),
        );
        ctx.stroke();
      }
      this.q('raw').textContent = r.present ? 'Input ' + Math.round(r.raw * 100) + '%' : 'No input';
      this.q('out').textContent = r.mix
        ? !r.present || (lane.source === 'note' && !r.raw)
          ? 'Releasing'
          : targets[lane.target] + ' ' + Math.round(r.value) + (lane.target === 'hue' ? '°' : '%')
        : 'Base look';
      this.result.forEach(({ reading }, i) => {
        const row = this.q('list').children[i] as HTMLElement;
        row.style.setProperty('--read', String(reading.shaped * reading.mix));
        row.classList.toggle('silent', !reading.present);
      });
    }
    const redraw = this.prior || active;
    this.prior = active;
    return {
      set: active ? this.result : [],
      redraw,
      listen: !!(this.io.port || this.io.oscEnabled || active || redraw),
    };
  }
}
