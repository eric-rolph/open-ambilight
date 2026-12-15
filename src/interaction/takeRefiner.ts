import './takeRefiner.css';
import { isLauncher } from '../studio/audio';
import { connectionLabel } from '../studio/modelConnection';
import { localRequest } from '../studio/directorRequest';
import { type GesturePanel } from './gesturePanel';
import { targets, zones } from './routes';
import { keyAt, valueBounds, type GestureTake, type GestureClock } from './gestures';
import {
  revisionLimits,
  unchanged,
  fields,
  offlineEdits,
  revisionRequest,
  revisedTake,
  validateEdits,
  type Revision,
  type Adjustment,
  type RevisionGrid,
} from './takeRevision';

const names = {
  strength: 'Influence',
  smooth: 'Smooth',
  shift: 'Timing',
  snap: 'Grid pull',
  offset: 'Value offset',
};
const signed = (n: number) => (n > 0 ? '+' : '') + n;
const preset = ['25% softer', 'Smooth 60%', '80 ms earlier', 'Snap 75%'];
export class TakeRefiner {
  readonly el = document.createElement('section');
  private base?: GestureTake;
  private revised?: GestureTake;
  private edits = new Map<number, Revision>();
  private selected = 0;
  private compare: 'before' | 'after' = 'after';
  private grid: RevisionGrid = { bpm: 120, beatOffset: 0 };
  private request?: AbortController;
  private blocked = false;
  private drawFrame = 0;
  private q = <T extends HTMLElement = HTMLElement>(key: string) =>
    this.el.querySelector<T>('#refine-' + key)!;
  private get prompt() {
    return this.q<HTMLTextAreaElement>('brief');
  }
  constructor(
    private editor: GesturePanel,
    private back: () => void,
  ) {
    this.el.className = 'take-refiner';
    this.el.innerHTML = `<div class="refine-brief">
    <label for="refine-brief">Describe a change to the selected tracks</label>
    <textarea id="refine-brief" rows="2" maxlength="600" placeholder="Soften the sweeps and bring the movement 80 ms earlier"></textarea>
    <div class="sg-line">${preset.map((v, i) => `<button data-tip="${i}">${v}</button>`).join('')}</div>
    <div class="sg-line"><button id="refine-model">Ask AI</button><button id="refine-offline">Draft offline</button><button id="refine-cancel" hidden>Cancel</button><small id="refine-connection"></small></div>
    <small>${isLauncher() ? 'Ask AI sends your brief, tempo and statistics for checked tracks. Keys and media stay here.' : 'Offline edits use rules on this device. Ask AI is available in the local Studio launcher.'}</small>
  </div>
  <div id="refine-status" role="status"></div>
  <div class="refine-split"><div><div class="sg-line"><strong>Tracks</strong><span class="sg-fill"></span><button id="refine-all">All</button><button id="refine-solo">Only this</button></div><div id="refine-tracks"></div></div>
  <div class="refine-shape">
   <div class="sg-line"><strong id="refine-title"></strong><span class="sg-fill"></span><small id="refine-tempo"></small></div>
   <canvas id="refine-curve" width="920" height="224" aria-label="Original and revised track envelopes"></canvas>
   <div class="sg-line"><small class="refine-a">● Original</small><small class="refine-b">● Revision</small><span class="sg-fill"></span><small id="refine-report"></small></div>
   <div id="refine-values">${fields
     .map((k) => {
       const [a, b] = revisionLimits[k];
       return `<label>${names[k]}<input type="range" min="${a}" max="${b}" data-adjust="${k}"><output></output></label>`;
     })
     .join('')}</div>
   <small>Grid pull moves keys toward sixteenth notes. Influence scales the recorded mix. Timing tapers at song boundaries when a full shift won’t fit.</small>
  </div></div>
  <div class="sg-line refine-bottom"><button id="refine-before">Original</button><button id="refine-after">Revision</button><button id="refine-play">Play pass</button><span class="sg-fill"></span><button id="refine-back">Discard</button><button id="refine-apply">Keep edits</button></div>`;
    this.el.querySelectorAll<HTMLButtonElement>('[data-tip]').forEach(
      (b) =>
        (b.onclick = () => {
          this.prompt.value = preset[+b.dataset.tip!];
          void this.draft(false);
        }),
    );
    this.prompt.oninput = () => this.cancel();
    this.q('cancel').onclick = () => this.cancel();
    this.q('model').onclick = () => void this.draft(true);
    this.q('offline').onclick = () => void this.draft(false);
    this.q('solo').onclick = () => this.scope([this.selected]);
    this.q('all').onclick = () => this.scope(this.base!.tracks.map((_, i) => i));
    this.q('before').onclick = () => this.show('before');
    this.q('after').onclick = () => this.show('after');
    this.q('play').onclick = () =>
      this.attempt(() => {
        if (!this.editor.previewingRevision) this.show(this.compare);
        this.editor.playRevision();
      });
    this.q('apply').onclick = () =>
      this.attempt(() => {
        this.check();
        if (this.drawFrame) {
          cancelAnimationFrame(this.drawFrame);
          this.drawFrame = 0;
          this.update();
        }
        if (this.revised && !this.request && !this.blocked && this.hasChanges()) {
          this.editor.acceptRevision(this.revised);
          this.back();
        }
      });
    this.q('back').onclick = () => this.back();
    for (const input of this.el.querySelectorAll<HTMLInputElement>('[data-adjust]')) {
      input.oninput = () => {
        this.cancel();
        const edit = this.edits.get(this.selected);
        if (!edit) return;
        edit[input.dataset.adjust as Adjustment] = Number(input.value);
        this.parameters();
        if (!this.drawFrame)
          this.drawFrame = requestAnimationFrame(() => {
            this.drawFrame = 0;
            if (this.base) this.update();
          });
      };
    }
  }
  open(clock: GestureClock) {
    const picked = this.editor.selection();
    if (!picked || this.editor.recording) return false;
    this.close();
    this.base = picked.take;
    this.selected = picked.track;
    this.grid = {
      bpm: clock.bpm && clock.bpm >= 20 && clock.bpm <= 400 ? clock.bpm : 120,
      beatOffset: clock.beatOffset ?? 0,
    };
    this.q('tempo').textContent = this.grid.bpm.toFixed(1) + ' BPM';
    this.q('connection').textContent = isLauncher() ? connectionLabel() : 'Offline';
    this.prompt.value = 'Smooth 50% and shift 60 ms earlier';
    this.blocked = false;
    this.scope([picked.track]);
    return true;
  }
  close() {
    this.cancel();
    this.base = this.revised = undefined;
    this.edits.clear();
    if (this.drawFrame) cancelAnimationFrame(this.drawFrame);
    this.drawFrame = 0;
    if (this.editor.previewingRevision) this.editor.previewRevision();
  }
  tick(bypass: boolean) {
    const unavailable = bypass || this.editor.recording || this.editor.selection()?.take !== this.base;
    if (unavailable !== this.blocked) {
      this.blocked = unavailable;
      if (unavailable) {
        this.cancel();
        this.status(
          bypass ? 'Resume Signals to compare.' : 'The take changed. Reopen Refine to start again.',
        );
      } else {
        this.status('');
        this.show(this.compare);
      }
    }
    const text = this.editor.playingRevision ? 'Pause' : 'Play pass';
    if (this.q('play').textContent !== text) this.q('play').textContent = text;
    const play = this.q<HTMLButtonElement>('play');
    if (play.disabled !== unavailable) play.disabled = unavailable;
    const apply = this.q<HTMLButtonElement>('apply');
    const disabled = unavailable || !this.hasChanges() || !!this.request;
    if (apply.disabled !== disabled) apply.disabled = disabled;
  }
  private check() {
    if (!this.base || this.editor.selection()?.take !== this.base || this.editor.recording)
      throw Error('The take changed. Reopen Refine to start again.');
  }
  private status(s: string) {
    this.q('status').textContent = s;
  }
  private attempt(fn: () => void) {
    try {
      fn();
    } catch (e) {
      this.status(e instanceof Error ? e.message : 'Could not apply this edit.');
    }
  }
  private cancel() {
    if (this.request) {
      this.request.abort();
      this.request = undefined;
      this.status('');
    }
    this.q('cancel').hidden = true;
    this.q<HTMLButtonElement>('model').disabled = !isLauncher();
  }
  private scope(ids: number[]) {
    if (!ids.length) {
      this.status('Keep at least one track selected.');
      this.tracks();
      return;
    }
    this.cancel();
    this.edits = new Map(ids.map((i) => [i, this.edits.get(i) ?? unchanged(i)]));
    if (!this.edits.has(this.selected)) this.selected = ids[0];
    this.tracks();
    this.parameters();
    this.update();
  }
  private tracks() {
    const list = this.q('tracks');
    list.replaceChildren();
    this.base!.tracks.forEach(({ lane }, i) => {
      const row = document.createElement('div');
      row.innerHTML = `<input type="checkbox" aria-label="Include track ${i + 1}" ${this.edits.has(i) ? 'checked' : ''}><button aria-pressed="${this.selected === i}">${i + 1} · ${targets[lane.target]}<small>${zones[lane.zone]}${lane.on ? '' : ' · Muted'}</small></button>`;
      row.querySelector('input')!.onchange = (e) => {
        const ids = [...this.edits.keys()];
        this.scope((e.target as HTMLInputElement).checked ? [...ids, i] : ids.filter((x) => x !== i));
      };
      row.querySelector('button')!.onclick = () => {
        this.selected = i;
        if (!this.edits.has(i)) this.scope([...this.edits.keys(), i]);
        else {
          this.tracks();
          this.parameters();
          this.paint();
        }
      };
      list.append(row);
    });
  }
  private parameters() {
    const l = this.base!.tracks[this.selected].lane;
    this.q('title').textContent = targets[l.target] + ' · ' + zones[l.zone];
    const edit = this.edits.get(this.selected)!;
    for (const input of this.el.querySelectorAll<HTMLInputElement>('[data-adjust]')) {
      const k = input.dataset.adjust as Adjustment;
      input.value = String(edit[k]);
      const [min, max] = revisionLimits[k];
      input.style.setProperty('--pct', (100 * (edit[k] - min)) / (max - min) + '%');
      const v = edit[k],
        text =
          k === 'shift'
            ? signed(v) + ' ms'
            : k === 'offset'
              ? signed(v) + (l.target === 'hue' ? '°' : ' pp')
              : v + '%';
      input.nextElementSibling!.textContent = text;
      input.setAttribute('aria-valuetext', text);
    }
  }
  private async draft(model: boolean) {
    this.cancel();
    const controller = (this.request = new AbortController());
    try {
      this.check();
      const ids = [...this.edits.keys()];
      let edits: Revision[];
      if (model) {
        if (this.q('connection').textContent !== connectionLabel()) {
          this.q('connection').textContent = connectionLabel();
          throw Error('The destination changed. Check the model and ask again.');
        }
        this.q('cancel').hidden = false;
        this.q<HTMLButtonElement>('model').disabled = true;
        this.status('Preparing a revision…');
        const result = await localRequest(
          'direct',
          revisionRequest(this.base!, this.prompt.value, ids, this.grid.bpm),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        this.check();
        edits = validateEdits(result, ids);
      } else edits = offlineEdits(this.prompt.value, this.base!, ids);
      this.edits = new Map(edits.map((e) => [e.index, e]));
      this.parameters();
      this.update(model ? 'AI proposal' : 'Offline proposal');
    } catch (e) {
      if (!controller.signal.aborted)
        this.status(e instanceof Error ? e.message : 'Unable to draft an edit.');
    } finally {
      if (!controller.signal.aborted) {
        this.request = undefined;
        this.cancel();
      }
    }
  }
  private hasChanges() {
    return !!this.revised?.tracks.some((t, i) => t !== this.base?.tracks[i]);
  }
  private update(origin = '') {
    this.attempt(() => {
      this.check();
      this.revised = revisedTake(this.base!, [...this.edits.values()], this.grid);
      this.status(
        origin ? origin + ' · ' + this.edits.size + ' selected. All other tracks stay unchanged.' : '',
      );
      this.show('after');
      this.paint();
      this.q<HTMLButtonElement>('apply').disabled = !this.hasChanges() || this.blocked;
    });
  }
  private show(compare: 'before' | 'after') {
    this.attempt(() => {
      this.check();
      this.compare = compare;
      for (const k of ['before', 'after']) this.q(k).setAttribute('aria-pressed', String(k === compare));
      this.editor.previewRevision(compare === 'before' ? this.base : this.revised);
    });
  }
  private paint() {
    if (!this.base || !this.revised) return;
    const track = this.base.tracks[this.selected],
      next = this.revised.tracks[this.selected];
    const [low, high] = valueBounds(track.lane);
    const a = Math.min(track.keys[0].time, next.keys[0].time),
      b = Math.max(track.keys.at(-1)!.time, next.keys.at(-1)!.time);
    const canvas = this.q<HTMLCanvasElement>('curve'),
      ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 920, 224);
    const beat = 60 / this.grid.bpm;
    const n = Math.max(1, Math.ceil((b - a) / beat / 25)),
      origin = this.grid.beatOffset;
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#353947';
    ctx.beginPath();
    for (let t = origin + Math.ceil((a - origin) / (beat * n)) * beat * n; t < b; t += beat * n) {
      const x = ((t - a) * 920) / (b - a);
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 224);
    }
    ctx.moveTo(0, 164);
    ctx.lineTo(920, 164);
    ctx.stroke();
    for (const t of [track, next]) {
      ctx.strokeStyle = t === next ? '#80ead0' : '#bd9bff';
      for (const mix of [false, true]) {
        ctx.beginPath();
        ctx.lineWidth = mix ? 2 : 3;
        for (let x = 0; x <= 920; x += 2) {
          const time = a + (x / 920) * (b - a);
          if (time < t.keys[0].time || time > t.keys.at(-1)!.time) continue;
          const k = keyAt(t.keys, time);
          ctx.lineTo(x, mix ? 216 - 45 * k.mix : 154 - (144 * (k.value - low)) / (high - low));
        }
        ctx.stroke();
      }
    }
    let changed = 0;
    next.keys.forEach((k, i) => {
      if (track.keys[i] !== k) changed++;
    });
    this.q('report').textContent = changed + ' / ' + track.keys.length + ' keys changed';
  }
}
