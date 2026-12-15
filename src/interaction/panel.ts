import './signals.css';
import './workbench.css';
import { Rehearsal } from './rehearsal';
import { TakeRefiner } from './takeRefiner';
import { GesturePanel } from './gesturePanel';
import { type GestureClock, type GestureTransport } from './gestures';
import { GraphEngine, graphPreset, type Graph } from './graph';
import { graphPanel } from './graphPanel';
import { MorphPanel, morphPreset, morphValues, patternOptions } from './morph';
import {
  type Routing,
  type SignalSession,
  decodeSession,
  encodeSession,
  sessionBytes,
} from './signalSession';
import { appendDesign } from './interactionPlan';
import { InteractionDesigner } from './interactionDesigner';
const workspaces = {
  design: 'Interaction designer',
  keys: 'Gesture timeline',
  morph: 'Parameter morph',
  nodes: 'Signal graph',
};
type Workspace = keyof typeof workspaces;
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
  private history: Routing[] = [];
  private future: Routing[] = [];
  private gestures: GesturePanel;
  private morph: MorphPanel;
  private designer: InteractionDesigner;
  private refiner: TakeRefiner;
  private refining = false;
  private clock: GestureClock = { duration: 0, time: 0, playing: false };
  private hasMusic = false;
  private audition?: { rehearsal: Rehearsal; draft: Routing; engine?: GraphEngine; env: Envelope[] };
  private graph?: Graph;
  private engineKey = '';
  private engine?: GraphEngine;
  private graphView?: ReturnType<typeof graphPanel>;
  private dialog = document.createElement('section');
  private tool?: Workspace;
  private get body() {
    return this.dialog.querySelector<HTMLElement>('.sg-content')!;
  }
  private d = (id: string) => this.dialog.querySelector<HTMLButtonElement>('#sig-' + id)!;
  private q = <T extends HTMLElement = HTMLElement>(id: string) => this.el.querySelector<T>('#sig-' + id)!;
  constructor(
    private surface: Surface,
    private refresh: () => void,
    private close: () => void,
    initial: Lane[],
    private available: Zone[] = ['all'],
    bypassed = false,
    host: { session?: SignalSession; transport?: GestureTransport } = {},
  ) {
    this.data = initial.map((l) => ({ ...l }));
    this.el.className = 'sig';
    this.el.setAttribute('aria-label', 'Signal routing');
    this.el.innerHTML = `<div class="sig-top"><strong>Signals</strong><span>Preview</span><button id="sig-bypass" aria-pressed="false">Bypass</button><button id="sig-close" title="Close Signals" aria-label="Close Signals">×</button></div>
      <div class="sg-switch"><button id="sig-design">AI design</button><button id="sig-keys">Keys</button><button id="sig-morph">Morph</button><button id="sig-nodes">Nodes</button></div>
      <div id="sig-recorder"></div>
      <section id="sig-rehearsal" hidden aria-label="Draft monitor"></section>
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
      <div class="sig-tools"><button id="sig-save">Save session</button><button id="sig-load" title="Open Signals JSON or a Signals Max patch">Open</button><input type="file" id="sig-file" accept=".json,.maxpat" hidden><a href="${docs}signals.md" target="_blank" rel="noopener">Guide ↗</a></div>
      <div class="sig-tools"><button id="sig-max">Export Max patch</button><a href="${docs}max-exchange.md" target="_blank" rel="noopener">Edit in Max ↗</a></div>
      <p id="sig-status" role="status"></p>`;
    this.gestures = new GesturePanel(surface, refresh, host.transport, available);
    this.refiner = new TakeRefiner(this.gestures, () => this.open('keys'));
    this.q('recorder').append(this.gestures.controls);
    this.morph = new MorphPanel(surface, available, refresh, host.session?.morph);
    this.graph = host.session?.graph;
    if (host.session?.take) this.gestures.load(host.session.take, host.session.replay);
    this.designer = new InteractionDesigner(
      surface,
      available,
      (draft, append) => {
        const next = append ? appendDesign({ lanes: this.data, graph: this.graph }, draft) : draft;
        const first = append ? this.data.length : 0;
        if (this.gestures.recording) throw Error('Finish the recording before applying a new design.');
        this.gestures.replay(false);
        this.morph.load({ ...this.morph.model, enabled: false }, false);
        this.replace(next.lanes, first, false, next.graph);
        this.hide();
        this.status('Design loaded. Edit any route or open Nodes to change its wiring.');
      },
      {
        current: () => ({ lanes: this.data, graph: this.graph }),
        available: (s) =>
          s === 'osc'
            ? this.io.read('osc', 0, 0) !== undefined
            : s === 'note' || s === 'cc'
              ? !!this.io.port
              : ['kick', 'bass', 'melody'].includes(s)
                ? this.hasMusic
                : true,
        preview: (draft) => {
          if (draft && (this.bypass || this.gestures.recording))
            throw Error(this.bypass ? 'Resume Signals to audition.' : 'Stop recording to audition a design.');
          this.audition?.rehearsal.close();
          this.el.classList.toggle('auditioning', !!draft);
          this.audition = draft
            ? {
                draft,
                rehearsal: new Rehearsal(
                  this.q('rehearsal'),
                  draft,
                  () => this.designer.closePreview(),
                  this.refresh,
                ),
                engine: draft.graph ? new GraphEngine(draft.graph) : undefined,
                env: [],
              }
            : undefined;
          this.showPad(draft?.lanes, draft ? draft.graph : this.graph);
          this.refresh();
        },
      },
    );
    this.dialog.className = 'signal-workbench';
    this.dialog.setAttribute('role', 'region');
    this.dialog.setAttribute('aria-labelledby', 'sig-heading');
    this.dialog.hidden = true;
    this.dialog.innerHTML = `<div class="sg-heading"><strong id="sig-heading"></strong><small id="sig-state"></small><span class="sg-fill"></span><button id="sig-refine" hidden>AI refine</button><button id="sig-monitor" aria-pressed="false" hidden title="Fold the editor to see the show">Minimize</button><button id="sig-live" hidden>Use live</button><button id="sig-back" aria-label="Undo graph">↶</button><button id="sig-forward" aria-label="Redo graph">↷</button><button id="sig-compact" aria-pressed="false">Fader only</button><button id="sig-expand" aria-pressed="false">Expand</button><button id="sig-hide" aria-label="Close tool">×</button></div><div class="sg-content"></div>`;
    for (const key of Object.keys(workspaces) as Workspace[])
      this.q(key).onclick = () => (this.tool === key ? this.hide() : this.open(key));
    this.d('monitor').onclick = () => {
      if (this.dialog.classList.contains('expanded')) this.d('expand').click();
      const folded = this.dialog.classList.toggle('monitor');
      this.d('monitor').textContent = folded ? 'Restore' : 'Minimize';
      this.d('monitor').setAttribute('aria-pressed', String(folded));
      this.d('expand').hidden = folded;
    };
    this.d('refine').onclick = () => {
      if (this.dialog.classList.contains('monitor')) this.d('monitor').click();
      if (this.refining) {
        this.open('keys');
        return;
      }
      if (!this.refiner.open(this.clock)) return;
      this.refining = true;
      this.dialog.classList.add('refining');
      this.body.replaceChildren(this.refiner.el);
      this.body.scrollTop = 0;
      this.d('heading').textContent = 'Refine take';
      this.d('refine').textContent = 'Back to keys';
      this.refresh();
    };
    this.d('live').onclick = () => this.gestures.replay(false);
    this.d('back').onclick = () => this.undo(false);
    this.d('forward').onclick = () => this.undo(true);
    this.d('hide').onclick = () => this.hide();
    this.d('compact').onclick = () => {
      const compact = this.dialog.classList.toggle('compact');
      this.d('compact').textContent = compact ? 'Edit A / B' : 'Fader only';
      this.d('compact').setAttribute('aria-pressed', String(compact));
      if (compact && this.dialog.classList.contains('expanded')) this.d('expand').click();
    };
    this.d('expand').onclick = () => {
      const expanded = this.dialog.classList.toggle('expanded');
      if (expanded && this.dialog.classList.contains('compact')) this.d('compact').click();
      this.d('expand').textContent = expanded ? 'Compact' : 'Expand';
      this.d('expand').setAttribute('aria-pressed', String(expanded));
    };
    this.dialog.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.hide();
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.code === 'KeyZ' &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        if (this.tool === 'keys' && !this.refining) this.gestures.undo(e.shiftKey);
        if (this.tool === 'morph') this.morph.undo(e.shiftKey);
        if (this.tool === 'nodes') this.undo(e.shiftKey);
        e.preventDefault();
      }
    };
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.tool ? this.hide() : this.close();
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
      this.designer.closePreview();
      this.q('bypass').setAttribute('aria-pressed', String(this.bypass));
      this.q('bypass').textContent = this.bypass ? 'Resume' : 'Bypass';
      this.el.classList.toggle('sig-muted', this.bypass);
      this.clear();
      if (this.bypass) this.gestures.stop('Bypassed');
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
      if (max && this.graph?.outputs.some(Boolean))
        return this.status('A graph is connected. Save the session to keep its wiring.');
      let data: string;
      try {
        data = max ? exportMax(this.surface, this.data) : encodeSession(this.surface, this.snapshot());
      } catch (e) {
        this.status(String(e));
        return;
      }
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
      if (!max && file.size > sessionBytes) throw Error('Choose a Signals session under 12.1 MiB.');
      const text = await file.text();
      if (this.disposed || ticket !== this.opening) return;
      const imported: SignalSession = max
        ? { lanes: readMax(text, this.surface) }
        : decodeSession(text, this.surface, this.available);
      if (imported.lanes.some((l) => !this.available.includes(l.zone)))
        throw Error('This stage is missing a group in the file.');
      this.io.stopMidi();
      this.io.stopOSC();
      if (!this.bypass) this.q('bypass').click();
      this.hide();
      this.gestures.load(imported.take, imported.replay);
      this.morph.load(imported.morph ?? morphPreset(this.surface, this.available));
      this.replace(imported.lanes, 0, false, imported.graph);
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
    document.body.append(this.dialog);
  }
  snapshot(): SignalSession {
    this.gestures.stop();
    return {
      lanes: this.lanes(),
      graph: this.graph,
      morph: this.morph.model,
      take: this.gestures.take(),
      replay: this.gestures.replaying,
    };
  }
  private hide() {
    const old = this.tool;
    this.designer.closePreview();
    if (this.refining) this.refiner.close();
    this.refining = false;
    this.dialog.classList.remove('refining');
    if (this.dialog.classList.contains('monitor')) this.d('monitor').click();
    this.tool = undefined;
    this.graphView?.dispose();
    this.graphView = undefined;
    if (!this.graph) {
      this.engine = undefined;
      this.engineKey = '';
    }
    this.dialog.hidden = true;
    this.body.replaceChildren();
    if (old) {
      this.q(old).setAttribute('aria-pressed', 'false');
      this.q(old).focus({ preventScroll: true });
    }
  }
  private open(key: Workspace) {
    this.hide();
    this.tool = key;
    this.q(key).setAttribute('aria-pressed', 'true');
    this.dialog.hidden = false;
    this.dialog.dataset.tool = key;
    this.d('heading').textContent = workspaces[key];
    this.d('monitor').hidden = key !== 'design' && key !== 'keys';
    this.d('refine').hidden = key !== 'keys';
    this.d('refine').textContent = 'AI refine';
    this.d('refine').disabled = !this.gestures.selection() || this.gestures.recording;
    this.d('refine').title = this.d('refine').disabled
      ? 'Record or open a take first'
      : 'Compare and revise selected tracks';
    if (this.dialog.classList.contains('compact')) this.d('compact').click();
    this.d('compact').hidden = key !== 'morph';
    this.d('back').hidden = this.d('forward').hidden = key !== 'nodes';
    const rect = this.el.getBoundingClientRect();
    this.dialog.style.setProperty('--sg-offset', Math.max(12, innerWidth - rect.left + 10) + 'px');
    if (key === 'nodes') {
      const graph = this.graph ?? graphPreset(this.data);
      this.engine ??= new GraphEngine(graph);
      this.graphView = graphPanel(
        this.body,
        graph,
        this.data,
        (next) => this.replace(this.data, this.selected, false, next),
        (i) => {
          this.selected = i;
          this.render();
          this.q('editor').scrollIntoView({ block: 'nearest' });
        },
      );
    } else {
      this.body.append(
        key === 'keys' ? this.gestures.el : key === 'morph' ? this.morph.el : this.designer.el,
      );
    }
    if (key === 'design') this.designer.open();
    this.body.scrollTop = 0;
    this.d('hide').focus({ preventScroll: true });
    this.refresh();
  }
  lanes() {
    return this.data.map((l) => ({ ...l }));
  }
  dispose() {
    this.refiner.close();
    this.designer.closePreview();
    this.disposed = true;
    this.graphView?.dispose();
    this.dialog.remove();
    this.gestures.dispose();
    this.designer.dispose();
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
    this.engine?.reset();
    if (this.audition) {
      this.audition.engine?.reset();
      this.audition.env = [];
    }
    this.morph.clear();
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
  private replace(next: Lane[], index: number, keepFields = false, graph?: Graph) {
    if (!next.length || next.length > limit) return;
    this.designer.closePreview();
    this.history.push({ lanes: this.data, graph: this.graph });
    if (!graph && this.graph && next.length !== this.data.length && next.some((l) => this.data.includes(l)))
      graph = { ...this.graph, outputs: next.map((l) => this.graph!.outputs[this.data.indexOf(l)] ?? null) };

    this.graph = graph;
    if (this.history.length > 48) this.history.shift();
    this.future = [];
    this.data = next;
    this.selected = index;
    this.render(keepFields);
  }
  private undo(redo: boolean) {
    const prev = (redo ? this.future : this.history).pop();
    if (!prev) return;
    this.designer.closePreview();
    (redo ? this.history : this.future).push({ lanes: this.data, graph: this.graph });
    this.data = prev.lanes;
    this.env = [];
    this.graph = prev.graph;
    this.selected = Math.min(this.selected, prev.lanes.length - 1);
    this.render();
  }
  private patch(diff: Partial<Lane>, keepFields = false) {
    const next = [...this.data],
      i = this.selected;
    next[i] = { ...next[i], ...diff };
    if (diff.target) {
      delete next[i].patternA;
      delete next[i].patternB;
      if (diff.target === 'composition') {
        next[i].patternA = -1;
        next[i].patternB = 11;
      }
    }
    try {
      decode(encode(this.surface, next), this.surface);
      const graph =
        diff.source && this.graph
          ? { ...this.graph, outputs: this.graph.outputs.map((v, j) => (j === i ? null : v)) }
          : this.graph;
      this.replace(next, i, keepFields, graph);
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
    const visible = this.graph ?? (this.graphView ? graphPreset(this.data) : undefined);
    const key = visible
      ? JSON.stringify({ nodes: visible.nodes.map(({ x, y, ...rest }) => rest), outputs: visible.outputs })
      : '';
    if (key !== this.engineKey) {
      this.engineKey = key;
      this.engine = visible ? new GraphEngine(visible) : undefined;
      this.env = [];
    }
    if (visible) this.graphView?.update(visible, this.data);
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
    this.q<HTMLSelectElement>('preset').value =
      current < 0 || this.graph?.outputs.some(Boolean) ? '' : String(current);
    this.q<HTMLButtonElement>('undo').disabled = !this.history.length;
    this.q<HTMLButtonElement>('redo').disabled = !this.future.length;
    this.q<HTMLButtonElement>('add').disabled = this.data.length >= limit;
    this.q('total').textContent = this.data.length + ' / ' + limit;
    this.d('back').disabled = !this.history.length;
    this.d('forward').disabled = !this.future.length;
    const routing = this.audition?.draft ?? { lanes: this.data, graph: this.graph };
    this.showPad(routing.lanes, routing.graph);
    const list = this.q('list');
    list.replaceChildren();
    this.data.forEach((l, i) => {
      const line = document.createElement('div');
      line.className = 'sig-line';
      line.classList.toggle('chosen', i === this.selected);
      line.innerHTML = `<input type="checkbox" aria-label="Enable route ${i + 1}" ${l.on ? 'checked' : ''}>
      <button aria-pressed="${i === this.selected}" aria-label="Edit route ${i + 1}"><span>${this.graph?.outputs[i] ? 'Node ' + this.graph.outputs[i] : label(l, this.surface)}</span><i></i><span>${targets[l.target]}</span></button>`;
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
    const linked = this.graph?.outputs[this.selected];
    const midi = !linked && ['note', 'cc'].includes(lane.source);
    const editor = this.q('editor');
    // Keep numeric fields mounted while tabbing, dragging the spinner or clicking another control.
    if (keepFields) {
      for (const field of editor.querySelectorAll<HTMLInputElement>('input[data-route]'))
        field.value = String(lane[field.dataset.route as keyof Lane]);
      this.q('range-label').textContent = `Input range · ${lane.inLow}–${lane.inHigh}%`;
      this.refresh();
      return;
    }
    editor.innerHTML = `${linked ? '<p>Wired to ' + linked + '. Choose a direct input to disconnect.</p>' : ''}<div class="sig-grid">
      ${select('source', 'Input', keys, this.surface === 'wall' ? { ...sources, melody: 'Mid / other' } : sources)}${select('target', 'Control', targetsFor(this.surface), targets)}
      ${this.surface === 'stage' ? select('zone', 'Group', this.available, zones) : select('curve', 'Curve', Object.keys(curves), curves)}
      ${select('shape', 'Mode', Object.keys(shapes), shapes)}
      ${midi ? num('channel', 'Channel', 1, 16) + num('number', lane.source === 'cc' ? 'Controller' : 'Note', 0, 127) : ''}
      ${lane.target === 'composition' ? select('patternA', 'Pattern A', Object.keys(patternOptions), patternOptions) + select('patternB', 'Pattern B', Object.keys(patternOptions), patternOptions) : ''}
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
    if (linked) this.q<HTMLSelectElement>('source').add(new Option('Graph · ' + linked, ''), 0);
    for (const el of editor.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-route]')) {
      const k = el.dataset.route as keyof Lane;
      el.value = linked && k === 'source' ? '' : String(lane[k]);
      el.onchange = () => {
        if (!el.value || !el.checkValidity()) {
          this.status('Choose a whole number within the range.');
          el.value = String(this.data[this.selected][k]);
          return;
        }
        const diff: Partial<Lane> = {
          [k]:
            el instanceof HTMLInputElement || k === 'patternA' || k === 'patternB'
              ? Number(el.value)
              : el.value,
        };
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
    if (
      midi ||
      lane.source === 'osc' ||
      this.graph?.nodes.some((n) => n.source && ['osc', 'note', 'cc'].includes(n.source))
    )
      this.q<HTMLDetailsElement>('devices').open = true;
    this.syncPorts();
    this.refresh();
  }
  private showPad(lanes: Lane[] = this.data, graph?: Graph) {
    const assigned =
      lanes.some((l, i) => l.on && !graph?.outputs[i] && ['down', 'x', 'y'].includes(l.source)) ||
      !!graph?.nodes.some((n) => n.source && ['x', 'y', 'down'].includes(n.source));
    this.q('axes').textContent = assigned ? 'X / Y' : 'Pad unassigned';
    this.q('pad').hidden = !assigned;
  }
  tick(now: number, music: Music | undefined, clock: GestureClock) {
    this.clock = clock;
    this.hasMusic = !!music;
    if (this.audition && (this.bypass || this.gestures.recording)) this.designer.closePreview();
    const touch = (this.pressed || this.tap) && !document.hidden;
    this.tap = false;
    const read = (k: Source, channel: number, number: number) =>
      this.bypass
        ? undefined
        : k === 'x' || k === 'y' || k === 'down'
          ? touch
            ? k === 'down'
              ? 1
              : this[k]
            : undefined
          : k === 'kick' || k === 'bass' || k === 'melody'
            ? music?.[k]
            : this.io.read(k, channel, number);
    const measure = (
      lanes: Lane[],
      graph: Graph | undefined,
      engine: GraphEngine | undefined,
      envelopes: Envelope[],
      input = read,
    ) => {
      if (engine && !this.bypass) engine.step(now, input);
      return lanes.map((lane, i) => {
        const wired = graph?.outputs[i];
        const value = wired ? engine?.input(i) : input(lane.source, lane.channel, lane.number);
        const env = (envelopes[i] ??= new Envelope());
        return { lane, reading: env.step(lane, now, value, !wired && lane.source === 'note') };
      });
    };
    this.result = measure(this.data, this.graph, this.engine, this.env);
    const morph = this.morph.tick(now, this.result, this.bypass);
    // Reserve dormant tracks during capture so switching on a morph is recordable.
    const extra = this.gestures.recording && !morph.length ? morphValues(this.morph.model) : morph;
    // Run the saved show in parallel. Audition never changes recording inputs or saved routing.
    const inputs = [...this.result, ...extra];
    const saved = this.gestures.tick(inputs, clock, this.bypass, this.result.length);
    const programSet = this.gestures.previewingRevision
      ? this.gestures.program(inputs, clock.time)
      : undefined;
    const a = this.audition;
    const set = a ? measure(a.draft.lanes, a.draft.graph, a.engine, a.env, a.rehearsal.read(read)) : saved;
    a?.rehearsal.update(set, now);
    const active = !this.bypass && set.some((item) => item.lane.on && item.reading.mix > 0);
    if (this.graphView && this.engine) this.graphView.meter(this.engine);
    this.q('morph').classList.toggle('has-morph', this.morph.model.enabled && !this.bypass);
    if (this.tool) {
      if (this.tool === 'keys') {
        const disabled = !this.refining && (!this.gestures.selection() || this.gestures.recording);
        if (disabled !== this.d('refine').disabled) {
          this.d('refine').disabled = disabled;
          this.d('refine').title = disabled
            ? 'Record or open a take first'
            : 'Compare and revise selected tracks';
        }
        if (this.refining) this.refiner.tick(this.bypass);
      }
      this.d('live').hidden = !!a || !this.gestures.replaying || this.tool === 'keys' || this.bypass;
      const status = this.bypass
        ? 'Bypassed'
        : this.gestures.recording
          ? clock.playing
            ? 'Recording'
            : 'Armed'
          : a
            ? 'Auditioning draft'
            : this.gestures.previewingRevision
              ? 'Comparing'
              : this.gestures.replaying
                ? 'Take enabled'
                : 'Live preview';
      if (this.d('state').textContent !== status) this.d('state').textContent = status;
    }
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
        ? !r.present || (!this.graph?.outputs[this.selected] && lane.source === 'note' && !r.raw)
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
      set: active ? set : [],
      // A separately enabled wall publisher must never transmit test faders or A/B edits.
      programSet: a ? saved : programSet,
      redraw,
      listen: !!(
        this.audition ||
        this.io.port ||
        this.io.oscEnabled ||
        active ||
        redraw ||
        this.gestures.recording ||
        this.graphView
      ),
    };
  }
}
