import './music.css';
import type { AppSettings, AudioAnalysisFrame } from '../types';
import { StudioAudio, type StudioSource } from '../studio/audio';
import { Director } from '../studio/director';
import { type Cue, clamp, cueAt, type Layer, groups } from '../studio/model';
import { type Scene } from '../studio/songScan';
import { activeRoles, initialDirection, sceneNames, stageMap } from '../studio/score';
import { clock, download, icon } from '../studio/ui';
import { MusicRig, type MusicOutput } from './musicRig';
import {
  CueEditor,
  fitScore,
  lead,
  readScore,
  type Score,
  SilentClock,
  writeScore,
  review,
  targets,
  type Review,
  type Scope,
} from './musicTimeline';
import { cueForm, cueList, drawTape, musicPanel, reviewView, button } from './musicView';
import { harmony, hue, schemes, type Rule } from '../studio/harmony';
import { parseRevision, type Revision } from '../studio/revision';
import { suggestRevision } from '../studio/creativeEdit';

export interface MusicFrame extends MusicOutput {
  analysis: AudioAnalysisFrame;
  title: string;
  cue: string;
  progress: number;
}
type Control = HTMLInputElement | HTMLSelectElement | HTMLButtonElement;
const blankPeaks = new Float32Array();
const describe = (error: unknown) =>
  error instanceof Error ? error.message : 'Unable to complete this action.';

/** A Studio score is one source in Classic. The caller still owns output selection,
 * brightness, topology, safety limits, and the connection to the physical strip. */
export class ClassicMusic {
  private audio = new StudioAudio((message) => this.notify(message));
  private rig = new MusicRig();
  private director!: Director;
  private controls = new Map<string, HTMLElement>();
  private listeners = new AbortController();
  private editor?: CueEditor;
  private suggestion?: AbortController;
  private draft?: { review: Review; row: number; source: string };
  private silent?: SilentClock;
  private editing = false;
  private layer = 0;
  private enabled = false;
  private designer = false;
  private attaching = false;
  private request = 0;
  private pending = false;
  private dirty = true;
  private last = -Infinity;
  private cursor = -1;
  private tape?: Cue[];
  private disposal = false;
  private livePeaks = new Float32Array(320);
  private meter: HTMLElement[] = [];
  private broken = false;
  private routeKey = '';
  private originalRoute = '';
  private rescore?: { source: Cue[]; cues: Cue[] };

  constructor(
    private host: HTMLElement,
    private settings: () => AppSettings,
    private activate: () => void,
  ) {
    this.audio.pause();
    this.host.classList.add('cm-director');
    this.host.innerHTML = musicPanel({ ...initialDirection, quality: 'offline' });
    this.host.querySelectorAll<HTMLElement>('[data-m]').forEach((el) => this.controls.set(el.dataset.m!, el));
    this.meter = Array.from(this.host.querySelectorAll<HTMLElement>('.cm-meter i'));
    const options = { signal: this.listeners.signal };
    this.host.addEventListener(
      'click',
      (e) => {
        const key = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-m]')?.dataset.m;
        if (key) void this.action(key).catch((error) => this.notify(describe(error)));
      },
      options,
    );
    this.host.addEventListener(
      'change',
      (e) => {
        const input = e.target as HTMLInputElement;
        if (input.dataset.m)
          void this.change(input.dataset.m, input).catch((error) => {
            this.notify(describe(error));
            this.refresh();
          });
      },
      options,
    );
    this.host.addEventListener(
      'input',
      (e) => {
        const el = e.target as HTMLInputElement;
        const key = el.dataset.m;
        if (el.closest('[data-m="editor"]')) this.discardReview();
        if (key === 'seek') this.seek(+el.value * this.duration);
        if (key === 'motion' || key === 'contrast' || key === 'gain') {
          this.text(key + 'Label', Math.round(+el.value * 100) + '%');
          if (key === 'gain') this.audio.sensitivity = +el.value;
        }
      },
      options,
    );
    this.syncRig();
    this.startDirector();
    this.refresh();
  }
  get active() {
    return this.enabled;
  }
  get stage() {
    return this.designer;
  }
  get playing() {
    return this.enabled && (this.silent?.playing ?? this.audio.playing);
  }
  private get live() {
    return !this.silent && !this.audio.seekable;
  }
  private get time() {
    return (
      this.silent?.read(performance.now(), this.audio.loop) ??
      (this.live ? this.director.seconds : this.audio.time)
    );
  }
  private get duration() {
    return this.editor?.score.duration ?? this.director.duration;
  }
  private get cues() {
    if (this.editor) return this.editor.score.cues;
    const d = this.director;
    if (this.routeKey === this.originalRoute || !d.map) return d.cues;
    if (this.rescore?.source !== d.cues) {
      this.rescore = {
        source: d.cues,
        cues: stageMap(d.map, d.concept, d.direction, activeRoles(this.rig.show.fixtures)),
      };
    }
    return this.rescore.cues;
  }
  private get bpm() {
    return this.editor?.score.bpm ?? this.director.bpm;
  }
  private get title() {
    return this.editor?.score.name || this.director.track || this.audio.title;
  }
  private get ready() {
    return !!this.editor || this.director.ready;
  }
  private el<T extends HTMLElement = Control>(key: string) {
    return (this.controls.get(key) || this.host.querySelector('[data-m="' + key + '"]')) as T;
  }
  private text(key: string, text: string) {
    const el = this.el(key);
    if (el.textContent !== text) el.textContent = text;
  }
  private notify(message = '') {
    this.el('message').hidden = !message;
    this.text('message', message);
  }
  private syncRig() {
    try {
      const changed = this.rig.sync(this.settings(), this.designer);
      if (changed) {
        const roles = activeRoles(this.rig.show.fixtures).join(',');
        if (roles !== this.routeKey) {
          this.routeKey = roles;
          this.rescore = undefined;
          this.dirty = true;
        }
      }
      this.broken = false;
      return changed;
    } catch (error) {
      if (!this.broken) this.notify(describe(error));
      this.broken = true;
      return false;
    }
  }
  private startDirector() {
    const previous = this.director;
    previous?.dispose();
    this.originalRoute = this.routeKey;
    this.rescore = undefined;
    this.rig.show.duration = this.audio.duration;
    this.rig.show.bpm = clamp(this.audio.bpm || 128, 40, 240);
    this.director = new Director(
      this.audio,
      this.rig.show,
      () => {
        this.dirty = true;
      },
      previous ?? {
        direction: { ...initialDirection, quality: 'offline' },
        brief: '',
        automatic: false,
        variation: 0,
      },
    );
    this.dirty = true;
  }
  setStage(on: boolean) {
    if (this.designer === on) return;
    this.designer = on;
    this.syncRig();
    // Reorchestrate the scanned map on demand. Never re-run a file scan
    // while the user drags fixtures or switches between Designer and strip.
    if (!this.editor && !this.live && !this.broken && !this.director.hasFixtures) this.startDirector();
    this.refresh();
  }
  private async select(source: StudioSource, file?: File, attach = false) {
    this.notify();
    const request = ++this.request;
    this.pending = true;
    this.text('status', source === 'file' ? 'Decoding audio…' : 'Opening input…');
    const ok = await this.audio.select(source, file);
    if (request !== this.request || this.disposal) return;
    this.pending = false;
    if (!ok) return this.refresh();
    this.activate();
    this.enabled = true;
    this.editing = false;
    this.silent = undefined;
    if (attach && this.editor) {
      this.editor = new CueEditor(fitScore(this.editor.score, this.audio.duration));
      this.notify('Song attached. Cue times were scaled to fit the track.');
    } else this.editor = undefined;
    this.livePeaks.fill(0);
    this.syncRig();
    this.startDirector();
    this.refresh();
  }
  private pause() {
    if (this.silent) this.silent.pause(performance.now(), this.audio.loop);
    else this.audio.pause();
  }
  // Study links open an isolated layout and an editable silent rehearsal.
  // An explicit music input replaces it through the usual source selector.
  rehearse({ name, bpm, duration, cues }: Score, at: number) {
    this.editing = false;
    this.enabled = true;
    this.designer = true;
    this.syncRig();
    this.director.dispose();
    this.silent = new SilentClock(duration, bpm);
    this.editor = new CueEditor({ name, bpm, duration, cues });
    const now = performance.now();
    this.silent.seek(at, now);
    this.silent.play(now);
    this.notify('Playing the study with a silent beat. Attach a song or generate a new show from audio.');
    this.refresh();
  }
  preview() {
    if (!this.pending && !this.disposal) this.enabled = true;
  }
  async playPause() {
    if (this.pending || this.disposal) return;
    if (this.playing) this.pause();
    else {
      this.enabled = true;
      this.editing = false;
      if (this.silent) this.silent.play(performance.now());
      else await this.audio.play();
    }
    this.refresh();
  }
  stop() {
    ++this.request;
    this.pending = false;
    this.pause();
    if (this.silent) this.audio.pause();
    this.enabled = false;
    this.refresh();
  }
  dispose() {
    this.discardReview();
    this.disposal = true;
    this.enabled = false;
    ++this.request;
    this.director.dispose();
    this.audio.dispose();
    this.listeners.abort();
  }
  get playhead() {
    return this.time;
  }
  get canSeek() {
    return !this.live;
  }
  get positionLabel() {
    return this.live ? 'Live' : clock(this.time) + ' / ' + clock(this.duration);
  }
  seekFraction(fraction: number) {
    this.seek(fraction * this.duration);
  }
  private seek(t: number) {
    if (this.live) return;
    const time = clamp(t, 0, this.duration);
    if (this.silent) this.silent.seek(time, performance.now());
    else this.audio.seek(time);
    if (this.editing && this.cursor !== cueAt(this.cues, time)) {
      this.layer = lead(this.cues[cueAt(this.cues, time)]);
      this.refresh();
    } else this.syncTime();
  }
  private snapshot(): Score {
    if (this.editor) return this.editor.score;
    const { duration, cues } = this.director.mapped
      ? { duration: this.duration, cues: structuredClone(this.cues) }
      : this.director.snapshot;
    if (!cues.length) throw Error('Wait for the track scan to finish.');
    return { name: this.title, bpm: clamp(this.bpm || 128, 40, 240), duration, cues };
  }
  private edit() {
    if (!this.enabled) {
      this.activate();
      this.enabled = true;
    }
    const score = this.snapshot();
    this.pause();
    if (this.live) {
      this.silent = new SilentClock(score.duration, score.bpm);
      this.silent.seek(score.cues.at(-1)!.time, performance.now());
      this.director.dispose();
      this.notify('Listening stopped. Edit the captured cues in silent replay, or attach a song.');
    }
    this.editor ??= new CueEditor(score);
    this.editing = true;
    this.layer = lead(score.cues[cueAt(score.cues, this.time)]);
    this.refresh();
  }
  private async open(file: File) {
    if (file.size > 16 * 1024 * 1024) throw Error('Choose a Studio show smaller than 16 MB.');
    const request = ++this.request;
    const score = readScore(await file.text());
    if (request !== this.request || this.disposal) return;
    this.pause();
    this.activate();
    this.enabled = true;
    this.editing = false;
    this.pending = false;
    this.syncRig();
    if (this.audio.source === 'file') {
      this.audio.seek(0);
      this.editor = new CueEditor(fitScore(score, this.audio.duration));
      this.silent = undefined;
      this.notify('Imported cues scaled to the open song. Classic keeps your current light layout.');
    } else {
      this.director.dispose();
      this.silent = new SilentClock(score.duration, score.bpm);
      this.editor = new CueEditor(score);
      this.notify('Imported lighting only. Play with a silent beat or attach a song.');
    }
    this.refresh();
  }
  private discardReview() {
    this.suggestion?.abort();
    this.suggestion = undefined;
    this.draft = undefined;
    const panel = this.el('reviewPanel');
    if (panel) {
      panel.hidden = true;
      panel.replaceChildren();
    }
  }
  private showReview(step = 0) {
    if (!this.draft) return;
    const d = this.draft;
    d.row = (d.row + step + d.review.changes.length) % d.review.changes.length;
    const panel = this.el('reviewPanel');
    panel.hidden = false;
    panel.innerHTML = reviewView(d.review, d.row, d.source);
  }
  private async revise(key: string) {
    if (!this.editing || !this.editor) return;
    this.discardReview();
    const panel = this.el('reviewPanel');
    panel.hidden = false;
    const editor = this.editor,
      score = editor.score;
    const scope: Scope = {
      cue: this.cursor,
      layer: this.layer,
      target: this.el('match').value as Scope['target'],
      span: this.el('scope').value as Scope['span'],
      last: Number(this.el('until').value) - 1,
    };
    const controller = new AbortController();
    this.suggestion = controller;
    try {
      const matches = targets(score, scope);
      const first = matches[0],
        cue = score.cues[first.index],
        layer = cue.layers[first.layer];
      const instruction = this.el('adjustment').value.trim();
      const rule = this.el('harmony').value;
      let revision: Revision = {};
      if (key === 'suggest') {
        if (!instruction) throw Error('Describe the change for the local model.');
        panel.innerHTML =
          '<div class="cm-line">Waiting for the local model…' +
          button('discard', 'RotateCcw', 'Cancel pending revision', 'Cancel') +
          '</div>';
        revision = await suggestRevision(
          instruction,
          { cue, layer, count: matches.length },
          controller.signal,
        );
        if (controller.signal.aborted || this.editor !== editor || editor.score !== score) return;
      } else if (key === 'less') revision = { levelFactor: 0.8 };
      else if (key === 'still') revision = { movement: 'hold' };
      else if (key === 'smooth') revision = { fade: 2 };
      else if (instruction) revision = parseRevision(instruction, layer);
      if (key === 'review' || key === 'suggest') {
        if (rule === 'copy') revision.colors = [...score.cues[this.cursor].layers[this.layer].colors];
        else if (Object.hasOwn(schemes, rule))
          revision.colors = harmony(hue(this.el('seed').value), rule as Rule);
      }
      if (!Object.keys(revision).length) throw Error('Choose a palette or describe your change.');
      this.draft = {
        review: review(score, scope, revision),
        source: key === 'suggest' ? 'Local AI' : 'Review',
        row: 0,
      };
      this.showReview();
    } catch (error) {
      if (!controller.signal.aborted) panel.textContent = describe(error);
    } finally {
      if (this.suggestion === controller) this.suggestion = undefined;
    }
  }
  private async action(key: string) {
    this.notify();
    if (['suggest', 'review', 'less', 'still', 'smooth'].includes(key)) return this.revise(key);
    if (key === 'reviewNext' || key === 'reviewBack') return this.showReview(key === 'reviewNext' ? 1 : -1);
    if (key === 'discard') return this.discardReview();
    if (key === 'accept' && this.editor && this.draft) {
      const draft = this.draft.review;
      this.editor.apply(draft);
      this.notify('Applied ' + draft.summary + '. Undo restores all changes together.');
      this.refresh();
      return;
    }
    if (key === 'file' || key === 'attach') {
      this.attaching = key === 'attach';
      return this.el('song').click();
    }
    if (key === 'open' && this.pending)
      return this.notify('Finish selecting a music source before importing a show.');
    if (key === 'open') return this.el('project').click();
    if (key === 'system' || key === 'mic' || key === 'demo' || key === 'spotify') return this.select(key);
    if (key === 'play') {
      if (!this.enabled) this.activate();
      return this.playPause();
    }
    if (key === 'save') {
      const score = this.snapshot();
      download(score.name + '.show.json', writeScore(score, this.rig.show, this.designer));
      this.notify('Saved Studio cues and layout. Audio is separate.');
    }
    if (key === 'generate') {
      if (this.silent) return this.notify('Attach a song or choose a music source to generate a new score.');
      if (!this.enabled) {
        this.activate();
        await this.playPause();
      }
      this.editor = undefined;
      this.editing = false;
      const job = this.director.design(true);
      this.refresh();
      await job;
    }
    if (key === 'edit') return this.edit();
    if (key === 'done') this.editing = false;
    if (key === 'mute') this.audio.setMuted(!this.audio.muted);
    if (key === 'loop') this.audio.loop = !this.audio.loop;
    if (key === 'hold') this.director.toggleHold();
    if (key === 'mark') this.director.trigger(this.el('scene').value as Scene, false);
    if (key === 'tap' || key === 'reset') {
      if (key === 'tap') this.audio.tap();
      else this.audio.setBpm(0);
      if (this.audio.source === 'demo' && !this.editor) this.startDirector();
    }
    const i = cueAt(this.cues, this.time);
    if (key === 'prev' || key === 'next')
      return this.seek(this.cues[clamp(i + (key === 'prev' ? -1 : 1), 0, this.cues.length - 1)].time);
    if (this.editor) {
      if (key === 'undo' || key === 'redo') {
        const current = this.cues[i];
        if (key === 'undo') this.editor.undo();
        else this.editor.redo();
        const saved = this.cues.find((c) => c.id === current.id);
        if (saved && saved.time !== current.time) this.seek(saved.time);
      }
      if (key === 'add') this.editor.add(this.time);
      if (key === 'remove') this.editor.remove(i);
    }
    this.refresh();
  }
  private async change(key: string, el: HTMLInputElement) {
    const value = el.value;
    if (['match', 'scope', 'until', 'harmony', 'seed', 'adjustment'].includes(key)) {
      if (key === 'scope') this.el('untilRow').hidden = value !== 'through';
      if (key === 'seed' && this.el('harmony').value === 'keep') this.el('harmony').value = 'analogous';
      return;
    }
    if (key === 'song' || key === 'project') {
      const file = el.files?.[0];
      el.value = '';
      if (file) return key === 'song' ? this.select('file', file, this.attaching) : this.open(file);
      return;
    }
    if (key === 'cue') return this.seek(this.cues[+value].time);
    if (key === 'target') return this.setStage(value === 'stage');
    if (key === 'brief') {
      this.director.brief = value;
      if (this.director.direction.quality !== 'offline')
        this.notify('Generate show to use the new direction.');
    }
    if (['style', 'rule', 'quality', 'motion', 'contrast', 'rainbow'].includes(key)) {
      Object.assign(this.director.direction, { [key]: el.type === 'range' ? +value : value });
      this.director.styleChanged();
      if (this.editor) this.notify('Edited cues kept. Generate show to replace them with the new style.');
    }
    if (this.editing && this.editor) {
      if (key === 'layer') this.layer = +value;
      if (key === 'length') {
        const i = this.cursor;
        this.editor.hold(i, Number(value));
        if (this.time >= this.cues[i + 1].time) this.seek(this.cues[i].time);
      }
      if (
        [
          'name',
          'layerName',
          'lights',
          'state',
          'mix',
          'amount',
          'optic',
          'time',
          'fade',
          'effect',
          'signal',
          'level',
          'speed',
          'movement',
          'zoom',
          'phase',
          'travel',
          'color0',
          'color1',
          'color2',
        ].includes(key)
      ) {
        const index = cueAt(this.cues, this.time);
        if (el.type === 'number' && (!value || !Number.isFinite(+value))) throw Error('Enter a number.');
        this.editor.edit(index, (c) => {
          const layer = c.layers[this.layer];
          if (key === 'name') c.name = value.trim();
          if (key === 'layerName') layer.name = value.trim();
          if (key === 'state') layer.enabled = value === 'on';
          if (key === 'lights' && !layer.mask) layer.target = value as Layer['target'];
          if (key === 'mix') layer.blend = value as Layer['blend'];
          if (key === 'amount') layer.amount = clamp(+value / 100);
          if (key === 'optic') layer.gobo = value === 'inherit' ? undefined : (value as Layer['gobo']);
          if (key === 'time') c.time = +value;
          if (key === 'fade') c.fade = +value;
          if (key === 'effect') layer.effect = value as Layer['effect'];
          if (key === 'signal') layer.signal = value as Layer['signal'];
          if (key === 'level') layer.level = clamp(+value / 100);
          if (key === 'movement') layer.movement = value as Layer['movement'];
          if (key === 'zoom') layer.zoom = clamp(+value, 2, 60);
          if (key === 'travel' || key === 'phase') layer[key] = clamp(+value / 100);
          if (key === 'speed') layer.speed = clamp(+value, 0, 4);
          if (key.startsWith('color')) layer.colors[+key.slice(-1)] = value;
        });
        if (key === 'time') this.seek(+value);
      }
    }
    // Rebuilding the entire form on blur drops the click that caused the blur.
    if (key !== 'seek') this.refresh(['layer', 'lights', 'time'].includes(key));
  }
  private transport(key: string, glyph: Parameters<typeof icon>[0], label: string) {
    const button = this.el(key);
    if (button.title === label) return;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = icon(glyph);
  }
  private syncTime() {
    const t = this.time;
    const pos = clamp(t / this.duration);
    this.text('clock', clock(t) + (this.live ? '' : ' / ' + clock(this.duration)));
    this.text('tempo', this.bpm ? Math.round(this.bpm) + ' BPM' : 'Listening');
    this.text(
      'track',
      this.live ? this.audio.inputStatus : this.silent ? 'Silent · ' + this.title : this.audio.title,
    );
    this.transport('play', this.playing ? 'Pause' : 'Play', this.playing ? 'Pause' : 'Play');
    if (this.live) return;
    this.el('seek').value = String(pos);
    this.el('head').style.left = pos * 100 + '%';
    const index = cueAt(this.cues, t);
    if (index !== this.cursor) {
      this.cursor = index;
      this.el('cue').value = String(index);
      const cue = this.cues[index];
      this.text('reason', cue?.notes.split('\n')[0] || cue?.name || 'Listening for musical phrases…');
    }
  }
  private refresh(rebuildEditor = true) {
    if (rebuildEditor || !this.editing) this.discardReview();
    this.dirty = false;
    const d = this.director;
    const live = this.live;
    const cues = this.cues;
    const edited = !!this.editor;
    const route = this.designer ? 'stage' : 'strip';
    this.el('target').value = route;
    for (const key of ['file', 'system', 'mic', 'spotify', 'demo']) {
      this.controls
        .get(key)
        ?.setAttribute('aria-pressed', String(this.active && !this.silent && this.audio.source === key));
    }
    this.text('engine', edited ? 'Cue playback' : d.concept.model ? 'Local AI' : 'On device');
    this.transport('mute', this.audio.muted ? 'VolumeX' : 'Volume2', this.audio.muted ? 'Unmute' : 'Mute');
    this.el('loop').setAttribute('aria-pressed', String(this.audio.loop));
    this.el('live').hidden = !live;
    this.el('seek').disabled = live;
    this.el('head').hidden = live;
    this.el('attach').hidden = !edited;
    this.el('generate').disabled = !!this.silent || d.pending || !d.ready || !this.routeKey;
    this.el('save').disabled = this.el('edit').disabled = !this.ready;
    this.el('tap').disabled = this.el('reset').disabled = !!this.silent;
    this.el('mute').hidden = !!this.silent || live;
    for (const name of ['cue', 'prev', 'next', 'loop']) this.el(name).hidden = live;
    for (const name of ['cue', 'prev', 'next']) this.el(name).disabled = !cues.length;
    if (this.controls.has('brief')) this.el('brief').disabled = d.direction.quality === 'offline';
    this.text('hold', d.held ? 'Follow music' : 'Hold look');
    if (!this.pending) {
      const note = !this.routeKey
        ? 'Add or enable a Designer light to render the show.'
        : edited
          ? this.silent
            ? 'Silent preview uses a simulated beat. Attach a song for audio.'
            : 'Edited lighting · Generate show replaces this sequence.'
          : d.job ||
            d.problem ||
            d.scanIssue ||
            (d.ready ? d.concept.story : 'Play music to start listening.');
      this.text('status', (this.ready ? (edited ? cues.length : d.count) + ' cues · ' : '') + note);
    }
    if (live) this.text('reason', sceneNames[d.active.scene] + ' · ' + d.active.reason);
    if (this.tape !== cues || live) {
      this.tape = cues;
      this.el('cue').innerHTML = cueList(cues);
      drawTape(
        this.el<HTMLCanvasElement>('wave'),
        this.silent ? blankPeaks : live ? this.livePeaks : this.audio.peaks,
        cues,
        this.duration,
      );
    }
    this.cursor = -1;
    this.syncTime();
    this.el('editor').hidden = !this.editing;
    if (this.editing && this.editor) {
      const c = cues[this.cursor];
      if (!c.layers[this.layer]) this.layer = lead(c);
      if (rebuildEditor) {
        const open = this.el<HTMLDetailsElement>('refine')?.open;
        this.el('editor').innerHTML = cueForm(
          c,
          this.cursor,
          this.layer,
          this.duration,
          cues,
          this.designer ? activeRoles(this.rig.show.fixtures) : [],
        );
        if (open) this.el<HTMLDetailsElement>('refine').open = true;
      } else {
        const layer = c.layers[this.layer];
        this.el<HTMLSelectElement>('match').options[0].textContent = 'Named · ' + layer.name;
        this.el<HTMLSelectElement>('layer').options[this.layer].textContent =
          layer.name +
          ' · ' +
          (layer.mask
            ? layer.mask.length + ' fixtures'
            : layer.target === 'all'
              ? 'All'
              : groups[layer.target]);
      }
      this.el('undo').disabled = !this.editor.canUndo;
      this.el('redo').disabled = !this.editor.canRedo;
    }
  }
  tick(now: number): MusicFrame | undefined {
    if (!this.enabled || this.disposal) return;
    const changed = this.syncRig();
    if (this.broken) {
      this.stop();
      return;
    }
    if (changed && !this.editor && !this.live && !this.director.hasFixtures && this.routeKey)
      this.startDirector();
    const d = this.director;
    const analysis = this.silent
      ? this.silent.analysis(this.time)
      : d.update(this.audio.tick(d.live), now, this.audio.time);
    const time = this.time;
    const index = cueAt(this.cues, time);
    const sequence = this.editor || this.cues !== d.cues;
    const cue = sequence ? this.cues[index] : d.cue;
    const previous = sequence ? this.cues[index - 1] : d.previous;
    const mix = sequence
      ? cue.fade && (this.playing || time > cue.time)
        ? clamp((time - cue.time) / cue.fade)
        : 1
      : d.mix;
    this.rig.show.cues = this.cues.length ? this.cues : [cue];
    this.rig.show.duration = this.duration;
    this.rig.show.bpm = this.bpm;
    this.rig.show.name = this.title;
    const output = this.rig.render({
      cue,
      previous,
      mix,
      time: this.editor ? time : d.timebase,
      audio: analysis,
      cueAge: sequence ? time - cue.time : d.age,
      motionTime: this.playing ? now / 1000 : undefined,
      blackout: false,
    });
    if (this.dirty && !this.editing) this.refresh();
    if (now - this.last > 45) {
      this.last = now;
      this.syncTime();
      this.meter.forEach(
        (el, i) => (el.style.transform = 'scaleY(' + clamp(analysis.bands5[i], 0.04, 1) + ')'),
      );
      if (this.live && this.playing) {
        this.livePeaks.copyWithin(0, 1);
        this.livePeaks[this.livePeaks.length - 1] = analysis.overall;
        drawTape(this.el<HTMLCanvasElement>('wave'), this.livePeaks, [], 1);
      }
    }
    return { ...output, analysis, title: this.title, cue: cue.name, progress: clamp(time / this.duration) };
  }
}
