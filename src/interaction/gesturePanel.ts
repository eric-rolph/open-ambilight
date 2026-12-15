import './gesturePanel.css';
import { GesturePass, compatibleInput, snapTime, songBeat, type PassSpec } from './gestureOverdub';
import { sources, targets, zones, type Surface, type Zone, type ReadingSet } from './routes';
import {
  GestureRecorder,
  blankGesture,
  decodeGesture,
  encodeGesture,
  easing,
  editGesture,
  keyAt,
  nearestKey,
  sampleGesture,
  span,
  stopReason,
  valueBounds,
  maxGestureBytes,
  type GestureClock,
  type GestureTransport,
  type GestureTake,
  type GestureKey,
} from './gestures';

const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const fixed = (x: number) => Number(x.toFixed(6));
const stamp = (t: number) => {
  const ms = Math.round(t * 1000);
  return Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
};
const button = (id: string, text: string, label: string) =>
  '<button type="button" id="gest-' +
  id +
  '" title="' +
  label +
  '" aria-label="' +
  label +
  '">' +
  text +
  '</button>';
type Snapshot = { take?: GestureTake; track: number; index: number; replay: boolean };
type Drag = { id: number; from: GestureKey; next: GestureKey };

export class GesturePanel {
  readonly el = document.createElement('section');
  readonly controls = document.createElement('div');
  private clock: GestureClock = { time: 0, duration: 0, playing: false };
  private live: ReadingSet = [];
  private bypassed = false;
  private state: Snapshot = { index: 0, track: 0, replay: false };
  private history: Snapshot[] = [];
  private future: Snapshot[] = [];
  private recorder?: GestureRecorder;
  private pass?: GesturePass;
  private revision?: GestureTake;
  private lastTempo?: number;
  private passLanes: ReadingSet = [];
  private recordedRoutes?: number;
  private lastPaint = -Infinity;
  private drag?: Drag;
  private zoom = 1;
  private disposed = false;
  private opening = 0;
  private resize?: ResizeObserver;
  private audition?: { start: number; end: number; last?: number; revision?: boolean };
  private get = <E extends HTMLElement = HTMLElement>(key: string) =>
    this.el.querySelector<E>('#gest-' + key)!;
  private input = (key: string) => this.get<HTMLInputElement>(key);
  private tool = (key: string) => this.controls.querySelector<HTMLButtonElement>('#gest-' + key)!;
  private get track() {
    return this.state.take?.tracks[this.state.track];
  }
  private get key() {
    return this.track?.keys[this.state.index];
  }
  private get canvas() {
    return this.get<HTMLCanvasElement>('canvas');
  }
  get recording() {
    return !!this.recorder;
  }
  get replaying() {
    return !!this.state.take && this.state.replay && !this.recording;
  }
  get previewingRevision() {
    return this.revision !== undefined;
  }
  get playingRevision() {
    return !!this.audition?.revision;
  }
  selection() {
    const { take, track } = this.state;
    return take ? { take, track } : undefined;
  }
  private checkedRevision(take: GestureTake) {
    if (this.disposed || this.recording || !this.state.take)
      throw Error('Stop recording and select a take first.');
    const copy = decodeGesture(encodeGesture(take), this.surface, this.available);
    if (copy.duration !== this.state.take.duration)
      throw Error('Choose a revision on the same song timeline.');
    return copy;
  }
  acceptRevision(take: GestureTake) {
    const safe = this.checkedRevision(take);
    const track = Math.min(this.state.track, safe.tracks.length - 1);
    this.commit({
      take: safe,
      track,
      index: nearestKey(safe.tracks[track].keys, this.clock.time),
      replay: true,
    });
  }
  previewRevision(take?: GestureTake) {
    // Previews are immutable products of revisedTake, never raw file or provider
    // data. Avoid serializing up to 12 MiB on every fader movement. Validate
    // and deep-copy the result once on acceptance.
    this.revision = take && !this.bypassed && !this.recording && this.state.take ? take : undefined;
    this.tool('replay').disabled = !!this.revision || this.recording || !this.state.take;
    if (this.playingRevision) {
      if (!this.revision) this.endRevision();
      else {
        const [start, end] = span(this.revision);
        this.audition = { ...this.audition!, start, end };
      }
    }
    if (!this.disposed) this.refresh();
  }
  private endRevision() {
    if (this.revision) this.tool('replay').disabled = this.recording || !this.state.take;
    this.revision = undefined;
    if (this.playingRevision) {
      this.audition = undefined;
      if (!this.disposed) this.transport.play?.(false);
    }
  }
  playRevision() {
    if (this.playingRevision) {
      this.audition = undefined;
      this.transport.play?.(false);
      this.time();
      return;
    }
    if (!this.revision || this.recording || this.bypassed || !this.transport.seek || !this.transport.play)
      throw Error('Choose a revision and resume Signals with a seekable song.');
    const [start, end] = span(this.revision);
    if (end > this.clock.duration) throw Error('Revision extends past the song.');
    this.audition = { start, end, revision: true };
    this.transport.seek(start);
    this.transport.play(true);
    this.time();
  }
  constructor(
    private surface: Surface,
    private refresh: () => void,
    private transport: GestureTransport = {},
    private available?: Zone[],
  ) {
    this.el.className = 'gestures';
    this.el.setAttribute('aria-label', 'Gesture editor');
    this.controls.className = 'gesture-controls';
    this.controls.innerHTML =
      button('record', '● Record', 'Record gestures') +
      button('replay', 'Take', 'Use recorded gestures') +
      button('play', 'Play', 'Play or pause the song');
    this.el.innerHTML =
      '<div class="gest-title"><strong>Gestures</strong><output id="gest-clock">0:00.000</output></div>' +
      '<div class="gest-actions">' +
      button('new', 'New', 'Create an empty take from the current routes') +
      button('open', 'Open', 'Open a gesture take') +
      button('save', 'Save', 'Save the gesture take') +
      '<input type="file" accept=".json" id="gest-file" hidden>' +
      button('undo', '↶', 'Undo gesture edit') +
      button('redo', '↷', 'Redo gesture edit') +
      '</div>' +
      '<div id="gest-empty"><strong>Perform with the song</strong><p>Record touch, audio or controller moves. Use New to draw a take by hand.</p></div>' +
      '<details id="gest-pass" hidden><summary>Overdub &amp; punch in <small id="gest-span"></small></summary>' +
      '<div class="gest-grid"><label>Record mode<select id="gest-mode"><option value="replace">New take</option><option value="overdub">Overdub</option><option value="punch">Punch in</option></select></label>' +
      '<label class="gest-source" id="gest-input-wrap">Live input<select id="gest-input"></select></label>' +
      '<label id="gest-lead-wrap">Count-in<select id="gest-lead"><option value="0">None</option><option value="1">1 beat</option><option value="2">2 beats</option><option value="4">4 beats</option><option value="8">8 beats</option></select></label></div>' +
      '<div id="gest-range" class="gest-line"><label>In · s<input id="gest-in" type="number" min="0" step="any"></label>' +
      button('mark-in', 'Set in', 'Set in at the playhead') +
      '<label>Out · s<input id="gest-out" type="number" min="0" step="any"></label>' +
      button('mark-out', 'Set out', 'Set out at the playhead') +
      button('range-reset', 'Fit', 'Use the selected track range') +
      '<label title="Fade into and out of the pass, up to half its length">Blend each end<select id="gest-blend"><option value="0">Cut</option><option value="80">80 ms</option><option value="160">160 ms</option><option value="260">260 ms</option><option value="500">500 ms</option><option value="1000">1 second</option><option value="2000">2 seconds</option></select></label>' +
      '</div><p id="gest-method"></p>' +
      button('begin', 'Record pass', 'Record the selected range') +
      '</details>' +
      '<div id="gest-editor" hidden><div class="gest-line"><select id="gest-track" aria-label="Recorded track"></select>' +
      button('active', 'On', 'Enable or mute this track') +
      '<select id="gest-grid" aria-label="Snap key timing to music"><option value="0">Snap off</option><option value="1">Beat</option><option value="2">½ beat</option><option value="3">⅓ beat</option><option value="4">¼ beat</option><option value="8">⅛ beat</option></select>' +
      '<select id="gest-zoom" aria-label="Timeline zoom"><option value="1">Fit</option><option value="2">2×</option><option value="8">8×</option><option value="32">32×</option><option value="128">128×</option></select></div>' +
      '<div class="gest-legend"><span>● Value</span><span>● Mix</span><output id="gest-count"></output></div>' +
      '<canvas id="gest-canvas" width="960" height="324" tabindex="0" aria-label="Keyframes. Arrow keys select keys and adjust value. Delete removes the selected key."></canvas>' +
      '<div class="gest-legend"><output id="gest-left"></output><output id="gest-right"></output></div>' +
      '<input id="gest-seek" type="range" min="0" step="0.001" aria-label="Seek in song">' +
      '<div class="gest-line">' +
      button('audition', 'Play take', 'Preview the recorded range once') +
      button('start', '|‹', 'Go to first key') +
      button('prev', '‹', 'Previous key') +
      button('next', '›', 'Next key') +
      button('add', '＋ Key', 'Insert a key at the playhead') +
      button('delete', 'Delete', 'Remove selected key') +
      '</div>' +
      '<div class="gest-grid"><label>Time · s<input id="gest-time" type="number" min="0" step="any"></label>' +
      '<label><span id="gest-unit">Value</span><input id="gest-value" type="number" step="any"></label>' +
      '<label>Mix · %<input id="gest-mix" type="number" min="0" max="100" step="any"></label>' +
      '<label>To next key<select id="gest-ease">' +
      Object.entries(easing)
        .map(([v, label]) => '<option value="' + v + '">' + label + '</option>')
        .join('') +
      '</select></label></div>' +
      '<p>Drag a key to change time and value. Double-click the graph to add one. Use Mix to fade back to the underlying look.</p></div>' +
      '<p id="gest-status" role="status"></p>';
    this.el.insertBefore(this.controls, this.get('open').parentElement);
    this.tool('record').onclick = () => (this.recording ? this.stop() : this.record());
    this.tool('replay').onclick = () => {
      if (!this.previewingRevision) this.replay(!this.replaying);
    };
    this.tool('play').hidden = !transport.play;
    this.tool('play').onclick = () => this.transport.play?.(!this.clock.playing);
    this.get('undo').onclick = () => this.undo();
    this.get('redo').onclick = () => this.undo(true);
    this.get('new').onclick = () =>
      this.attempt(() => {
        this.load(
          blankGesture(
            this.surface,
            this.clock.duration,
            this.live.map((r) => r.lane),
          ),
        );
        this.status('Empty take. Raise Mix to bring in the selected value.');
      });
    this.get('save').onclick = () =>
      this.attempt(() => {
        if (!this.state.take) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(
          new Blob([encodeGesture(this.state.take)], { type: 'application/json' }),
        );
        a.download = 'Gestures-' + this.surface + '.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      });
    this.get('open').onclick = () => this.input('file').click();
    this.input('file').onchange = () => {
      const file = this.input('file').files?.[0];
      this.input('file').value = '';
      if (file) void this.openFile(file);
    };
    this.get('track').onchange = () => {
      this.state.track = Number(this.input('track').value);
      this.state.index = nearestKey(this.track!.keys, this.clock.time);
      this.input('in').value = '';
      this.render();
    };
    this.get('zoom').onchange = () => {
      this.zoom = Number(this.input('zoom').value);
      this.paint();
    };
    this.get('mode').onchange = () => this.passFields(true);
    this.get('begin').onclick = () => this.record();
    this.get('range-reset').onclick = () => this.passFields(true);
    this.get('grid').onchange = () => this.paint();
    for (const name of ['in', 'out']) {
      this.get('mark-' + name).onclick = () => {
        this.input(name).value = String(this.snap(this.clock.time));
        this.passFields();
      };
      this.input(name).oninput = () => this.showRange();
      this.input(name).onchange = () => {
        const field = this.input(name);
        if (Number.isFinite(field.valueAsNumber)) field.value = String(this.snap(field.valueAsNumber));
        this.passFields();
      };
    }
    this.input('seek').hidden = !transport.seek;
    this.input('seek').oninput = () => this.seek(Number(this.input('seek').value));
    this.get('active').onclick = () => {
      if (!this.state.take || !this.track) return;
      const tracks = this.state.take.tracks.slice();
      tracks[this.state.track] = { ...this.track, lane: { ...this.track.lane, on: !this.track.lane.on } };
      this.commit({ ...this.state, take: { ...this.state.take, tracks } });
    };
    this.get('audition').hidden = !transport.seek || !transport.play;
    this.get('audition').onclick = () => {
      if (this.audition) {
        this.audition = undefined;
        this.transport.play?.(false);
        this.time();
        return;
      }
      if (!this.state.take || this.recording) return;
      if (this.bypassed) {
        this.status('Resume Signals before auditioning.');
        return;
      }
      const [start, end] = span(this.state.take);
      if (end > this.clock.duration) {
        this.status('This take extends past the end of the song.');
        return;
      }
      this.replay(true);
      this.audition = { start, end };
      this.transport.seek?.(start);
      this.transport.play?.(true);
      this.time();
    };
    this.get('start').onclick = () => this.select(0);
    this.get('prev').onclick = () => this.select(this.state.index - 1);
    this.get('next').onclick = () => this.select(this.state.index + 1);
    this.get('add').onclick = () => this.add(this.clock.time);
    this.get('delete').onclick = () => this.edit(undefined);
    for (const id of ['time', 'value', 'mix', 'ease'])
      this.get(id).onchange = () => {
        if (!this.key) return;
        const n = this.input(id);
        if (!n.value || !n.checkValidity()) {
          this.fields();
          this.status('Use a number inside the displayed range.');
          return;
        }
        const key = {
          ...this.key,
          [id]:
            id === 'ease'
              ? n.value
              : id === 'time'
                ? this.snap(Number(n.value))
                : Number(n.value) / (id === 'mix' ? 100 : 1),
        };
        if (id === 'ease') delete key.phase;
        this.edit(key);
      };
    this.chartEvents();
    if (typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver(() => this.paint());
      this.resize.observe(this.canvas);
    }
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Tab') return;
      e.stopPropagation();
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        this.undo(e.shiftKey);
      }
    });
    this.render();
  }

  private attempt(fn: () => void) {
    try {
      fn();
    } catch (e) {
      this.status(e instanceof Error ? e.message : 'Check the gesture take.');
    }
  }
  private status(s: string) {
    this.get('status').textContent = s;
  }
  private snap(time: number) {
    return snapTime(time, this.clock, Number(this.input('grid').value));
  }
  private passFields(reset = false) {
    if (!this.track || this.recording) return;
    const mode = this.input('mode').value,
      recording = mode !== 'replace';
    for (const id of ['range', 'lead-wrap', 'input-wrap', 'begin']) this.get(id).hidden = !recording;
    const source = this.get<HTMLSelectElement>('input'),
      last = source.value;
    const options: HTMLOptionElement[] = [];
    if (mode === 'overdub') options.push(new Option('All active routes', 'all'));
    for (const [i, { lane: l }] of this.live.entries()) {
      if (!l.on || (mode === 'punch' && !compatibleInput(this.track.lane, l))) continue;
      options.push(
        new Option(
          i +
            1 +
            ' · ' +
            sources[l.source] +
            ' → ' +
            targets[l.target] +
            (l.zone === 'all' ? '' : ' · ' + zones[l.zone]),
          String(i),
        ),
      );
    }
    if (!options.length) options.push(new Option('No matching input', ''));
    source.replaceChildren(...options);
    if (!reset && options.some((o) => o.value === last)) source.value = last;
    this.input('lead').disabled = !songBeat(this.clock);
    this.input('grid').disabled = !songBeat(this.clock);
    const { keys } = this.track;
    if (reset || !this.input('in').value) {
      this.input('in').value = String(keys[0].time);
      this.input('out').value = String(keys.at(-1)!.time);
    }
    this.get('method').textContent =
      mode === 'punch'
        ? 'Replace track ' +
          (this.state.track + 1) +
          ' only between In and Out. Match its target and group. Stopping early cancels the pass.'
        : mode === 'overdub'
          ? 'Listen to the existing take while adding active input as new tracks. Stopping early cancels the pass.'
          : 'Record creates a new take. Choose Overdub to add tracks or Punch in to replace a range.';
    this.get('begin').textContent = mode === 'punch' ? '● Punch in' : '● Overdub';
    this.tool('record').textContent = recording ? this.get('begin').textContent : '● Record';
    this.showRange();
  }
  private showRange() {
    const recording = this.input('mode').value !== 'replace';
    const a = this.input('in').valueAsNumber,
      b = this.input('out').valueAsNumber;
    this.get('span').textContent = recording && Number.isFinite(a + b) ? stamp(a) + ' – ' + stamp(b) : '';
    this.paint();
  }
  private beginPass() {
    if (!this.transport.play || !this.transport.seek) throw Error('Use a seekable song for range recording.');
    const input = this.input('input').value;
    if (!input) throw Error('Enable a live route with the same target, group and pattern pair.');
    const spec: PassSpec = {
      mode: this.input('mode').value === 'punch' ? 'punch' : 'overdub',
      input: input === 'all' ? undefined : Number(input),
      blend: Number(this.input('blend').value) / 1000,
      start: this.input('in').valueAsNumber,
      end: this.input('out').valueAsNumber,
      track: this.state.track,
    };
    if (Math.abs(this.clock.duration - this.state.take!.duration) > 0.00001)
      throw Error('Use the song this take was recorded on.');
    const pass = new GesturePass(this.state.take!, spec, this.available);
    const lead = Number(this.input('lead').value) * (songBeat(this.clock) ?? 0);
    this.opening++;
    this.audition = undefined;
    this.pass = pass;
    this.recorder = pass.recorder;
    this.render();
    this.status('Armed for ' + stamp(spec.start) + ' – ' + stamp(spec.end));
    this.transport.seek(Math.max(0, spec.start - lead));
    this.transport.play(true);
    this.refresh();
  }
  take() {
    return this.state.take ? structuredClone(this.state.take) : undefined;
  }
  load(take?: GestureTake, replay = true) {
    const safe = take ? decodeGesture(encodeGesture(take), this.surface, this.available) : undefined;
    this.stop();
    this.input('mode').value = 'replace';
    this.input('in').value = '';
    this.commit({ take: safe, index: 0, track: 0, replay: !!safe && replay });
  }
  async openFile(file: File) {
    const ticket = ++this.opening;
    try {
      if (file.size > maxGestureBytes) throw Error('Choose a gesture file up to 12 MiB.');
      const text = await file.text();
      if (ticket !== this.opening || this.disposed) return;
      this.load(decodeGesture(text, this.surface, this.available), false);
      this.status('Take loaded. Review it, then select Take to preview.');
    } catch (e) {
      if (ticket === this.opening && !this.disposed)
        this.status(e instanceof SyntaxError ? 'Choose a valid gesture JSON file.' : String(e));
    }
  }
  private commit(next: Snapshot) {
    this.endRevision();
    this.audition = undefined;
    this.opening++;
    this.history.push({ ...this.state });
    // Large independent recordings should not pin dozens of takes in memory.
    let budget = 400000;
    for (let i = this.history.length - 1; i >= 0; i--) {
      budget -= this.history[i].take?.tracks.reduce((n, t) => n + t.keys.length, 0) ?? 0;
      if (budget < 0 || this.history.length - i > 32) {
        this.history.splice(0, i + 1);
        break;
      }
    }
    this.future = [];
    this.state = next;
    this.status('');
    this.render();
    if (!this.disposed) this.refresh();
  }
  undo(redo = false) {
    if (this.recording) return;
    this.endRevision();
    this.audition = undefined;
    const next = (redo ? this.future : this.history).pop();
    if (!next) return;
    this.opening++;
    (redo ? this.history : this.future).push({ ...this.state });
    this.state = next;
    this.status('');
    this.render();
    this.refresh();
  }
  record() {
    if (this.disposed || this.recording) return;
    if (this.bypassed) {
      this.status('Resume Signals before recording.');
      return;
    }
    this.endRevision();
    if (this.state.take && this.input('mode').value !== 'replace') {
      this.attempt(() => this.beginPass());
      return;
    }
    this.opening++;
    this.audition = undefined;
    this.recorder = new GestureRecorder(this.surface, this.available);
    this.status(this.clock.playing ? 'Recording a new take.' : 'Armed. Start the song to record.');
    this.render();
    this.refresh();
  }
  stop(message = 'Recording stopped') {
    if (!this.recorder) return;
    if (this.pass) {
      const pass = this.pass;
      this.pass = undefined;
      this.recorder = undefined;
      this.recordedRoutes = undefined;
      this.render();
      this.attempt(() => {
        const take = pass.finish();
        if (!take) {
          this.status(message.includes('Original take') ? message : 'Pass cancelled. Original take kept.');
          return;
        }
        const track = pass.spec.mode === 'overdub' ? pass.base.tracks.length : pass.spec.track;
        this.commit({
          take,
          track,
          index: nearestKey(take.tracks[track].keys, pass.spec.start),
          replay: true,
        });
        this.status(
          pass.spec.mode === 'overdub'
            ? 'Overdub added. Prior tracks unchanged.'
            : 'Selected range replaced. Other tracks unchanged.',
        );
      });
      if (!this.disposed) this.refresh();
      return;
    }
    const take = this.recorder.finish();
    // Omit silent, reserved morph tracks if the fader was never used.
    const count = this.recordedRoutes;
    this.recordedRoutes = undefined;
    if (take && count !== undefined) {
      take.tracks = take.tracks.filter((t, i) => i < count || t.keys.some((k) => k.mix > 0));
    }
    this.recorder = undefined;
    if (take) {
      this.commit({ take, index: 0, track: 0, replay: true });
      this.status(message + ' · ' + take.tracks.reduce((n, t) => n + t.keys.length, 0) + ' keys.');
    } else {
      this.render();
      this.status('No new take. Record during playback.');
      if (!this.disposed) this.refresh();
    }
  }
  replay(on: boolean) {
    if (this.recording) return;
    this.endRevision();
    this.audition = undefined;
    this.state.replay = on && !!this.state.take;
    this.status(this.state.replay ? 'Take active at the recorded song times.' : 'Live routes active.');
    this.render();
    this.refresh();
  }
  dispose() {
    this.disposed = true;
    this.endRevision();
    this.opening++;
    this.resize?.disconnect();
    this.stop();
    this.el.remove();
    this.controls.remove();
  }

  tick(set: ReadingSet, clock: GestureClock, bypassed = false, routeCount = set.length): ReadingSet {
    if (this.disposed) return bypassed ? [] : set;
    const changed =
      this.clock.playing !== clock.playing || (!clock.playing && this.clock.time !== clock.time);
    this.clock = { ...clock };
    this.live = set;
    this.bypassed = bypassed;
    if (bypassed) this.endRevision();
    if (!this.recording && this.state.take) {
      if (
        clock.bpm !== this.lastTempo ||
        set.length !== this.passLanes.length ||
        set.some(({ lane }, i) => this.passLanes[i].lane !== lane)
      ) {
        this.passLanes = set;
        this.lastTempo = clock.bpm;
        this.passFields();
      }
    }
    let monitor: ReadingSet | undefined;
    if (this.audition) {
      const { start, end, last } = this.audition;
      if (
        bypassed ||
        (last !== undefined && (!clock.playing || clock.time < last - 0.001 || clock.time - last > 0.5))
      )
        this.audition = undefined;
      else if (clock.playing && clock.time >= start - 0.001) {
        if (clock.time >= end) {
          this.audition = undefined;
          this.transport.play?.(false);
          this.transport.seek?.(end);
        } else this.audition.last = clock.time;
      }
    }
    if (this.recording) {
      if (bypassed) this.stop('Bypassed');
      else {
        try {
          if (this.pass) {
            const pass = this.pass;
            const result = pass.push(clock, set);
            if (result) {
              this.stop(result);
              if (pass.complete) {
                this.transport.play?.(false);
                this.transport.seek?.(pass.spec.end);
              }
            } else monitor = pass.monitor(set, clock.time);
          } else {
            if (clock.playing) this.recordedRoutes ??= routeCount;
            const result = this.recorder!.push(clock, set);
            if (result) this.stop(stopReason(result));
          }
        } catch (e) {
          this.stop();
          this.status(e instanceof Error ? e.message : 'Check recorded routes.');
        }
      }
    }
    const now = performance.now();
    if (changed || now - this.lastPaint >= 50) {
      this.lastPaint = now;
      this.time();
    }
    if (bypassed) return [];
    if (monitor) return monitor;
    if (this.revision) {
      const revised = sampleGesture(this.revision, clock.time);
      return revised.length ? revised : set;
    }
    return this.program(set, clock.time);
  }
  program(set: ReadingSet, time: number) {
    if (this.replaying) {
      const take = this.state.take!;
      const sample = sampleGesture(take, time);
      if (sample.length) return sample;
    }
    return set;
  }

  private time() {
    this.get('clock').textContent = stamp(this.clock.time);
    this.tool('play').textContent = this.clock.playing ? 'Pause' : 'Play';
    this.get('audition').textContent = this.audition ? 'Pause take' : 'Play take';
    if (this.recording) {
      const lead = this.pass ? this.pass.spec.start - this.clock.time : 0;
      this.tool('record').textContent = this.recorder!.armed
        ? lead > 0
          ? '● ' + Math.ceil(lead / (songBeat(this.clock) ?? 1))
          : '● Armed'
        : this.pass
          ? '■ Cancel'
          : '■ Stop';
      if (this.pass && lead > 0)
        this.status(
          'Count-in · ' + stamp(lead) + ' to ' + (this.pass.spec.mode === 'punch' ? 'punch' : 'overdub'),
        );
      if (!this.recorder!.armed)
        this.status('Recording · ' + stamp(this.recorder!.until - this.recorder!.first!));
      if (this.pass) {
        const { start, end } = this.pass.spec;
        this.get('clock').textContent = stamp(this.clock.time) + ' / ' + stamp(end);
        this.get('clock').style.setProperty(
          '--progress',
          String(100 * clamp((this.clock.time - start) / (end - start))) + '%',
        );
      }
    }
    if (this.state.take && !this.recording) {
      this.input('seek').max = String(this.clock.duration);
      this.input('seek').value = String(this.clock.time);
      this.paint();
    }
  }

  private render() {
    this.drag = undefined;
    this.get('clock').classList.toggle('in-pass', !!this.pass);
    const ready = !!this.state.take && !this.recording;
    this.tool('record').setAttribute('aria-pressed', String(this.recording));
    this.tool('record').textContent = this.recording ? '■ Stop' : '● Record';
    this.tool('replay').setAttribute('aria-pressed', String(this.replaying));
    this.tool('replay').disabled = !ready || this.previewingRevision;
    this.tool('replay').title = this.replaying
      ? 'Return to live routes'
      : 'Use the recorded take at its song times';
    this.get('editor').hidden = !ready;
    this.get('pass').hidden = !ready;
    this.get('empty').hidden = !!this.state.take || this.recording;
    for (const id of ['new', 'open']) this.input(id).disabled = this.recording;
    this.input('save').disabled = !ready;
    this.input('undo').disabled = !this.history.length || this.recording;
    this.input('redo').disabled = !this.future.length || this.recording;
    if (ready) {
      const track = this.get<HTMLSelectElement>('track');
      track.replaceChildren(
        ...this.state.take!.tracks.map(
          ({ lane: l }, i) =>
            new Option(
              i +
                1 +
                ' · ' +
                sources[l.source] +
                ' → ' +
                targets[l.target] +
                (l.zone === 'all' ? '' : ' · ' + zones[l.zone]) +
                (l.on ? '' : ' · Off'),
              String(i),
            ),
        ),
      );
      track.value = String(this.state.track);
      this.fields();
      this.passFields();
    } else if (!this.recording) {
      this.input('mode').value = 'replace';
    }
    this.time();
  }

  private fields(key = this.key) {
    if (!key || !this.track) return;
    const [min, max] = valueBounds(this.track.lane);
    this.get('active').setAttribute('aria-pressed', String(this.track.lane.on));
    this.get('active').textContent = this.track.lane.on ? 'On' : 'Off';
    const i = this.state.index,
      n = this.track.keys.length;
    this.get('count').textContent = 'Key ' + (i + 1) + ' / ' + n;
    this.input('prev').disabled = i === 0;
    this.input('next').disabled = i === n - 1;
    this.input('delete').disabled = n <= 2;
    this.input('time').max = String(this.state.take!.duration);
    this.input('value').min = String(min);
    this.input('value').max = String(max);
    this.get('unit').textContent = 'Value · ' + (min < 0 ? '°' : '%');
    this.input('time').value = String(key.time);
    this.input('value').value = String(key.value);
    this.input('mix').value = String(fixed(100 * key.mix));
    this.input('ease').value = key.ease;
    this.get<HTMLSelectElement>('ease').querySelector<HTMLOptionElement>('option[value=arc]')!.hidden =
      min >= 0;
    this.input('ease').disabled = i === n - 1;
  }

  private seek(time: number) {
    this.audition = undefined;
    this.transport.seek?.(clamp(time, 0, this.clock.duration));
    this.refresh();
  }
  private select(index: number, seek = true) {
    if (!this.track) return;
    this.state.index = clamp(index, 0, this.track.keys.length - 1);
    this.fields();
    this.paint();
    if (seek) this.seek(this.key!.time);
  }
  private edit(key?: GestureKey, insert = false) {
    if (!this.state.take || this.recording) return;
    try {
      const t = editGesture(this.state.take, this.state.track, insert ? undefined : this.state.index, key);
      const keys = t.tracks[this.state.track].keys;
      this.commit({
        ...this.state,
        take: t,
        index: key ? nearestKey(keys, key.time) : Math.min(this.state.index, keys.length - 1),
      });
    } catch (e) {
      this.fields();
      this.paint();
      this.status(e instanceof Error ? e.message : 'Check key timing.');
    }
  }
  private add(time: number, value?: number) {
    if (!this.track) return;
    time = this.snap(time);
    const k = keyAt(this.track.keys, time);
    this.edit({ ...k, value: fixed(value ?? k.value), mix: value === undefined ? fixed(k.mix) : 1 }, true);
  }

  // Fit the whole take by default. Keep the selected key fixed in view while
  // zoomed so the curve won't scroll away under a pointer during playback.
  private view() {
    const [first, last] = span(this.state.take!);
    const length = (last - first) / this.zoom;
    const start = clamp(this.key!.time - length / 2, first, last - length);
    return { start, end: start + length, length };
  }
  private chartEvents() {
    const canvas = this.canvas;
    const pos = (e: MouseEvent) => {
      const b = canvas.getBoundingClientRect(),
        { start, length } = this.view(),
        [lo, hi] = valueBounds(this.track!.lane);
      const x = clamp((e.clientX - b.left - 9) / (b.width - 18)),
        y = clamp((e.clientY - b.top - 9) / (b.height - 18));
      return {
        time: fixed(start + length * x),
        value: fixed(lo + (hi - lo) * (1 - y)),
        radius: (10 * length) / (b.width - 18),
        range: (14 * (hi - lo)) / (b.height - 18),
      };
    };
    canvas.onpointerdown = (e) => {
      if (e.button !== 0 || this.drag || !this.track) return;
      const p = pos(e),
        keys = this.track.keys;
      const index = nearestKey(keys, p.time),
        k = keys[index];
      if (Math.abs(p.time - k.time) > p.radius || Math.abs(p.value - k.value) > p.range) {
        this.seek(p.time);
        return;
      }
      this.select(index, false);
      canvas.setPointerCapture(e.pointerId);
      this.drag = { id: e.pointerId, from: k, next: k };
    };
    canvas.onpointermove = (e) => {
      if (this.drag?.id !== e.pointerId || !this.track) return;
      const p = pos(e);
      const lower = this.track.keys[this.state.index - 1]?.time,
        upper = this.track.keys[this.state.index + 1]?.time;
      const time = clamp(
        this.snap(p.time),
        lower === undefined ? 0 : lower + 0.000001,
        upper === undefined ? this.state.take!.duration : upper - 0.000001,
      );
      this.drag.next = { ...this.drag.from, time: fixed(time), value: p.value };
      this.fields(this.drag.next);
      this.paint();
    };
    canvas.onpointerup = (e) => {
      if (this.drag?.id !== e.pointerId) return;
      const { next, from } = this.drag;
      this.drag = undefined;
      if (next !== from) this.edit(next);
      this.seek(next.time);
    };
    canvas.onpointercancel = canvas.onlostpointercapture = (e) => {
      if (this.drag?.id === e.pointerId) {
        this.drag = undefined;
        this.fields();
        this.paint();
      }
    };
    canvas.ondblclick = (e) => {
      if (!this.track) return;
      const p = pos(e);
      this.add(p.time, p.value);
    };
    canvas.onkeydown = (e) => {
      if (!this.key || !this.track) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        this.select(this.state.index + (e.key === 'ArrowLeft' ? -1 : 1));
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const delta = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1);
        this.edit({ ...this.key, value: clamp(this.key.value + delta, ...valueBounds(this.track.lane)) });
      } else if (e.key === 'Delete' || e.key === 'Backspace') this.edit(undefined);
      else return;
      e.preventDefault();
    };
  }
  private paint() {
    const track = this.track;
    if (!track || !this.key || this.recording || !this.el.isConnected) return;
    const canvas = this.canvas,
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (w < 24 || h < 24) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const { start, end, length } = this.view(),
      [lo, hi] = valueBounds(track.lane);
    const x = (t: number) => 9 + ((w - 18) * (t - start)) / length;
    const y = (v: number) => h - 9 - ((h - 18) * (v - lo)) / (hi - lo);
    this.get('left').textContent = stamp(start);
    this.get('right').textContent = stamp(end);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#343744';
    ctx.beginPath();
    for (let j = 0; j <= 4; j++) {
      const py = 9 + ((h - 18) * j) / 4,
        px = 9 + ((w - 18) * j) / 4;
      ctx.moveTo(9, py);
      ctx.lineTo(w - 9, py);
      ctx.moveTo(px, 9);
      ctx.lineTo(px, h - 9);
    }
    ctx.stroke();
    const interval = songBeat(this.clock);
    const division = Number(this.input('grid').value);
    if (interval && division) {
      let step = interval / division;
      while ((step / length) * w < 10) step *= 2;
      const offset = Number.isFinite(this.clock.beatOffset) ? this.clock.beatOffset! : 0;
      ctx.fillStyle = '#bba5ff33';
      const gridStart = offset + Math.ceil((start - offset) / step) * step;
      for (let j = 0; j <= w && gridStart + j * step <= end; j++)
        ctx.fillRect(x(gridStart + j * step), 8, 1, h - 16);
    }
    if (this.input('mode').value !== 'replace') {
      const from = Math.max(start, this.input('in').valueAsNumber),
        until = Math.min(end, this.input('out').valueAsNumber);
      if (from < until) {
        ctx.fillStyle = '#ff827c1a';
        ctx.fillRect(x(from), 1, x(until) - x(from), h - 2);
        ctx.fillStyle = '#ff978e';
        ctx.fillRect(x(from), 1, 1.5, h - 2);
        ctx.fillRect(x(until), 1, 1.5, h - 2);
      }
    }
    const keys = track.keys;
    const i = this.state.index;
    const original = keys[i];
    // A drag is provisional until pointerup. The recorder and undo snapshots
    // must never share a mutable drag buffer.
    const renderKeys = this.drag ? keys.slice() : keys;
    if (this.drag) renderKeys[i] = this.drag.next;
    const visible = nearestKey(renderKeys, start),
      last = nearestKey(renderKeys, end);
    const plot: GestureKey[] = [];
    const samples = Math.min(1500, Math.ceil(w));
    for (let j = 0; j <= samples; j++) plot.push(keyAt(renderKeys, start + (j / samples) * length));
    if (last - visible <= samples) {
      for (let j = visible; j <= last; j++) {
        const k = renderKeys[j];
        if (k.time < start || k.time > end) continue;
        if (j > 0 && renderKeys[j - 1].ease === 'hold')
          plot.push({
            ...renderKeys[j - 1],
            time: k.time - Math.min(0.000001, (k.time - renderKeys[j - 1].time) / 2),
          });
        plot.push(k);
      }
      plot.sort((a, b) => a.time - b.time);
    }
    for (const mix of [true, false]) {
      ctx.beginPath();
      ctx.strokeStyle = mix ? '#64dbc8' : '#bba5ff';
      ctx.lineWidth = mix ? 1.5 : 2;
      ctx.setLineDash(mix ? [4, 3] : []);
      for (const k of plot) {
        const v = mix ? h - 9 - (h - 18) * k.mix : y(k.value);
        ctx.lineTo(x(k.time), v);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (this.clock.time >= start && this.clock.time <= end) {
      ctx.fillStyle = '#fff4be';
      ctx.fillRect(x(this.clock.time), 1, 1.5, h - 2);
    }
    const dot = (key: GestureKey, chosen = false) => {
      if (key.time < start || key.time > end) return;
      ctx.beginPath();
      ctx.arc(x(key.time), y(key.value), chosen ? 5 : 3, 0, Math.PI * 2);
      ctx.fillStyle = chosen ? '#fff' : '#bba5ff';
      ctx.fill();
      if (chosen) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#6d51c4';
        ctx.stroke();
      }
    };
    for (let j = visible; j <= last; j += Math.max(1, Math.ceil((last - visible) / samples)))
      dot(renderKeys[j]);
    dot(this.drag?.next ?? original, true);
  }
}
