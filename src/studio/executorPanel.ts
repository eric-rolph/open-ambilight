import { clamp, type Show, type Cue } from './model';
import { visibleColors } from './arcColor';
import { byId, esc, icon, clock, pad, dialog, toast, type Icon } from './ui';
import { generatePage } from './executorDesign';
import { PlaybackRack, TakeRecorder, type EventType } from './executorRuntime';
import { type ClaimTarget, type Executor, type ExecutorFrame, modes, resolveSequence } from './executors';
import { openBuilder, type PagePreview } from './executorBuilder';
import { programSlot } from './executorEditor';
import { openTakeEditor } from './takeEditor';
import { openPlaybackTracking } from './playbackTrackingPanel';
import { priorityNames } from './playbackRules';
import { assignment, midiLevel, onPress, PadGestures, padNames, type Pad } from './executorControls';
import './executor.css';

type Host = {
  show: () => Show;
  cue: () => Cue;
  time: () => number;
  seek: (t: number) => void;
  start: () => Promise<void>;
  live: () => boolean;
  available: () => boolean;
  setTakes: () => boolean;
  stopSetTakes: () => void;
  editable: () => void;
  stackControls:()=>string;
  followable: () => boolean;
  delay: () => number;
  learnSpeed: (master: number) => void;
  dirty: () => void;
  save: (s: Show) => void;
  previewPage: (preview: PagePreview) => void;
  audition: (draft: Show, x: Executor, step: () => number | undefined) => void;
};
const now = () => performance.now() / 1000;
const percent = (level: number) => Math.round(100 * level) + '%';
const button = (a: string, title: string, i?: Icon, label = '', cls = '') =>
  `<button type="button" class="${cls}" data-pb="${a}" title="${esc(title)}" aria-label="${esc(title)}">${i ? icon(i, 14) : ''}${label}</button>`;
const pads = Object.keys(padNames) as Pad[];
const actionIcons = { bump: 'Zap', temp: 'CircleDashed', swop: 'Spotlight', toggle: 'Power', learn: 'Gauge', off: 'CircleStop' } as const;
function padButton(x: Executor, pad: Pad, n: number) {
  const { press, release } = assignment(x, pad);
  const label = (a: typeof press) => a === 'learn' ? 'Tap M' + (x.controls?.master ?? 1) : onPress[a];
  const keys = pad === 'go' ? String(n) : pad === 'flash' ? 'Shift + ' + n : '';
  const name = [label(press) + ' · ' + x.name, release !== 'none' ? 'Release → ' + label(release) : '', keys].filter(Boolean).join(' · ');
  const marker = release === 'none' ? '' : '<sup aria-hidden="true">↑</sup>';
  const key = press === 'none' ? release : press;
  if (key === 'none') return button(pad, name, undefined, '–', 'pb-unused');
  const text = key === 'go' ? 'GO' : pad === 'go' ?
    (key === 'learn' ? 'M' + (x.controls?.master ?? 1) : label(key)) : '';
  return button(pad, name, text || key === 'go' ? undefined : actionIcons[key], text + marker);
}
function tile(slot: number, x?: Executor) {
  const n = ((slot - 1) % 8) + 1;
  const index = `<kbd>${n}</kbd>`;
  if (!x)
    return `<div class="pb-empty" data-slot="${slot}">${button('edit', 'Program playback ' + slot, 'Plus', index + 'Store cue')}</div>`;
  const first = x.steps[0];
  const col = visibleColors(first, first.layers.find((l) => l.enabled) ?? first.layers[0]);
  return `<div class="pb-channel" style="--ink:${col[1]};--a:${col[0]};--b:${col[2]}" data-slot="${slot}">
 <div class="pb-heading"><button data-pb="edit" aria-label="Edit playback ${slot}" title="Edit ${esc(x.name)}">${index}<strong>${esc(x.name)}</strong></button>
 ${x.sequenceSource ? button('edit', 'Inspect linked sequence for playback ' + slot, 'Rows3', 'Link', 'pb-tracked') : button('tracking', 'Playback ' + slot + ' tracking and ownership', 'Rows3', x.trackingPriority === undefined ? 'Track' : x.priorityClass ? priorityNames[x.priorityClass] : 'P' + x.trackingPriority, x.trackingPriority === undefined ? '' : 'pb-tracked')}</div>
 <div class="pb-info"><span>${modes[x.mode]}</span>${x.trackingPriority === undefined ? '' : button('assert', 'Assert ' + x.name + ' tracked values without advancing', undefined, 'Assert')}<small></small></div>
 <div class="pb-meter"><i></i></div>
 <label><input type="range" min="0" max="1" step="0.01" value="${x.level}" aria-label="Playback ${slot} level"><output>${percent(x.level)}</output></label>
 <div class="pb-pads">${pads.map((pad) => padButton(x, pad, n)).join('')}</div></div>`;
}

/** Manual gestures have a wall clock. Takes use show time for repeatable seeks. */
export class PlaybackDesk {
  private row = document.createElement('div');
  private hud = document.createElement('div');
  private rack = new PlaybackRack(() => this.h.show().fixtures);
  private source?: Show;
  private starter?: Executor[];
  private page = 1;
  private returnPage = 1;
  private hidden = false;
  private replay = false;
  private rec?: TakeRecorder;
  private eventTime = 0;
  private paintAt = -1;
  private grips = new PadGestures((x, a) => {
    if (a === 'learn') {
      if (this.rehearsing) return toast('Speed learning is unavailable during recording or replay.');
      this.h.learnSpeed(x.controls?.master ?? 1);
      return;
    }
    if (a === 'toggle') {
      const t = this.rec ? this.h.time() : now();
      this.rack.advance(t, this.h.show().bpm, this.fired);
      const v = this.rack.status(x, t, this.h.show().bpm);
      this.perform(x, v.on || v.bump || v.queued ? 'off' : 'go');
      return;
    }
    this.perform(x, a);
  });
  private assist = 0;

  private lastPlaying = false;
  private saving = false;
  get rehearsing() {
    return !!this.rec || this.replay || this.saving;
  }
  get recording() {
    return !!this.rec;
  }
  get running() {
    // A set follows its own transport, not the editor's rehearsal state.
    // Keep the output interlock in force even between recorded events.
    return this.rack.occupied || this.rehearsing || this.h.setTakes();
  }
  constructor(private h: Host) {
    const el = this.row;
    this.hud.id = 'pb-hud';
    this.hud.hidden = true;
    byId('stage').append(this.hud);
    this.hud.innerHTML = `<button type="button" title="Stop replay" aria-label="Stop replay">${icon('CircleStop', 15)}Replay</button><input aria-label="Seek recorded take" type="range" step=".01" min="0"><output></output>`;
    this.hud.querySelector('button')!.onclick = () => this.stopReplay();
    this.hud.querySelector('input')!.oninput = (e) => {
      if (this.replay) {
        this.eventTime = (e.target as HTMLInputElement).valueAsNumber;
        this.h.seek(this.eventTime);
      }
    };
    el.id = 'playbacks';
    el.hidden = true;
    byId('timeline').after(el);
    el.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-pb]');
      if (!a) return;
      const id = Number(a.closest<HTMLElement>('[data-slot]')?.dataset.slot);
      if (a.closest('.pb-pads')) {
        // Physical buttons already fired on pointerdown or keydown.
        if (e.detail !== 0) return;
        const code = 'assist' + ++this.assist;
        this.press(code, id, a.dataset.pb as Pad);
        window.setTimeout(() => this.lift(code), 250);
      } else this.action(a.dataset.pb!, id, e.shiftKey).catch(toastError);
    });
    el.addEventListener('change', (e) => {
      if ((e.target as HTMLElement).id === 'pb-pages') {
        this.page = Number((e.target as HTMLSelectElement).value);
        this.render();
      }
    });
    el.addEventListener('input', (e) => {
      const a = e.target as HTMLInputElement;
      const x = this.slot(Number(a.closest<HTMLElement>('[data-slot]')?.dataset.slot));
      if (x) this.perform(x, 'level', a.valueAsNumber);
    });
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const a = (e.target as HTMLElement).closest<HTMLButtonElement>('.pb-pads button');
      if (a && !a.disabled) {
        a.setPointerCapture(e.pointerId);
        this.press('ptr' + e.pointerId, Number(a.closest<HTMLElement>('[data-slot]')?.dataset.slot), a.dataset.pb as Pad);
      }
    });
    el.addEventListener('keydown', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLButtonElement>('.pb-pads button');
      if (!a || a.disabled || !['Space', 'Enter', 'NumpadEnter'].includes(e.code)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) this.press(e.code, Number(a.closest<HTMLElement>('[data-slot]')?.dataset.slot), a.dataset.pb as Pad);
    });
    for (const key of ['pointerup', 'pointercancel', 'lostpointercapture'])
      el.addEventListener(key, (e) => this.lift('ptr' + (e as PointerEvent).pointerId, key !== 'pointerup'));
    window.addEventListener('blur', () => this.releaseHeld());
    window.addEventListener('keyup', (e) => this.lift(e.code));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.releaseHeld();
        this.rack.cancel();
      }
    });
  }
  private get list() {
    const s = this.h.show();
    if (s.executors) return s.executors;
    return (this.starter ??= generatePage(
      s,
      /theatre|theater/i.test(s.name)
        ? 'theatre'
        : /house|winter|holiday/i.test(s.name)
          ? 'winter'
          : s.fixtures.length < 8
            ? 'club'
            : 'festival',
      1,
    ));
  }
  focusSlot(slot: number) {
    this.hidden = false;
    this.page = Math.ceil(slot / 8);
  }
  materialize(): Show {
    return { ...this.h.show(), executors: this.list };
  }
  private slot(n: number) {
    const list = this.list;
    const x = list.find((x) => x.slot === n);
    return x && resolveSequence(x, list);
  }
  private nth(n: number) {
    return (this.page - 1) * 8 + n;
  }
  private save = (s: Show) => {
    this.reset();
    this.h.save(s);
  };
  reset() {
    this.hud.hidden = true;
    this.rack.reset();
    this.grips.reset();
    this.rec = undefined;
    this.replay = false;
    this.starter = undefined;
    this.source = undefined;
    this.h.dirty();
  }
  leave() {
    if (this.rec) this.finish();
    this.reset();
    this.hidden = false;
    this.page = 1;
  }
  blackout() {
    this.rack.cancel();
    this.releaseHeld();
  }
  toggle() {
    if (this.rehearsing) throw Error('Stop the recording or replay first.');
    this.hidden = !this.hidden;
    this.render();
  }
  updateToggle() {
    const toggle = byId('pb-view');
    if (toggle) toggle.textContent = this.hidden ? 'Show playbacks' : 'Show timeline';
  }
  render() {
    this.releaseHeld();
    const h = this.h,
      s = h.show(),
      el = this.row;
    if (s !== this.source) {
      this.reset();
      this.source = s;
    }
    const show = h.live() && !this.hidden;
    el.hidden = !show;
    this.hud.hidden = !this.replay || !show;
    this.hud.querySelector('input')!.max = String(Math.max(0, s.duration - 0.01));
    byId('studio').classList.toggle('has-playbacks', show);
    this.updateToggle();
    if (!show) return;
    const calls=h.stackControls();
    el.innerHTML = `<div class="pb-sidebar">
    <div>${button('prev', 'Previous playback page', 'ChevronRight')}<select id="pb-pages" aria-label="Playback page">${Array.from(
      { length: 8 },
      (_, i) => {
        const xs = this.list.filter((x) => Math.ceil(x.slot / 8) === i + 1);
        return `<option value="${i + 1}" ${i + 1 === this.page ? 'selected' : ''}>${i + 1 === this.page ? 'Page ' + pad(this.page) + ' / 8' : pad(i + 1) + ' · ' + esc(xs[0]?.name.slice(0, 21) ?? 'Empty')}</option>`;
      },
    ).join('')}</select>${button('next', 'Next playback page', 'ChevronRight')}</div>
    ${calls}<div ${calls?'class="pb-no-stack"':''}>${button('build', 'Design a playback page', 'LayoutGrid', 'Build page')}${button('sheet', 'Edit recorded events', 'ListVideo')}</div>
    <div ${calls?'class="pb-no-stack"':''}>${button('record', 'Record playback actions', 'Circle', 'Rec')}${button('replay', 'Replay from here · Shift to restart', 'Play', 'Replay')}</div>
    <div>${button('clear', 'Release all pages (Esc)', 'CircleOff', 'Release all')}<small id="pb-count"></small></div>
  </div><div class="pb-bank">${Array.from({ length: 8 }, (_, i) => tile(this.nth(i + 1), this.slot(this.nth(i + 1)))).join('')}</div>`;
    if(calls) for(const edit of el.querySelectorAll<HTMLButtonElement>('[data-pb="edit"]')){
       edit.disabled=true;edit.title='Exit Cue stack to edit playback programming';
    }
    if (h.setTakes()) {
      for (const control of el.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
        '.pb-bank button:not([data-pb="tracking"]), .pb-bank input, [data-pb="build"], [data-pb="sheet"]',
      ))
        control.disabled = true;
    }
    this.paint(this.rehearsing || h.setTakes() ? h.time() : now(), true);
  }
  private paint(t: number, force = false) {
    const el = this.row;
    if (el.hidden || (!force && performance.now() < this.paintAt + 50)) return;
    this.paintAt = performance.now();
    const s = this.h.show();
    const rec = el.querySelector<HTMLButtonElement>('[data-pb=record]')!;
    const rep = el.querySelector<HTMLButtonElement>('[data-pb=replay]')!;
    const toggle = (b: HTMLButtonElement, on: boolean, title: string, i: Icon, label: string) => {
      if (b.classList.contains('pb-active') !== on) {
        b.classList.toggle('pb-active', on);
        b.innerHTML = icon(on ? 'CircleStop' : i, 14) + (on ? 'Stop' : label);
        b.title = on ? 'Stop ' + title : title;
        b.setAttribute('aria-label', b.title);
      }
    };
    toggle(rec, !!this.rec, 'recording', 'Circle', 'Rec');
    const takes = this.h.setTakes();
    toggle(rep, this.replay || takes, takes ? 'take replay for this set' : 'replay', 'Play', 'Replay');
    rec.disabled = this.replay || takes;
    rep.disabled = !!this.rec || (!takes && !s.take?.length);
    const count = byId('pb-count');
    count.textContent = this.rec ? this.rec.events.length + ' rec' : this.rack.count + ' on';
    if (this.replay) {
      const range = this.hud.querySelector('input')!;
      range.value = String(t);
      range.style.setProperty('--pct', percent(t / s.duration));
      this.hud.querySelector('output')!.textContent = clock(t, true);
    }
    count.title = 'Across all pages · ' + this.rack.queued + ' queued';
    el.classList.toggle('pb-read', this.replay || takes);
    for (const tile of el.querySelectorAll<HTMLElement>('.pb-channel')) {
      const x = this.slot(Number(tile.dataset.slot));
      if (!x) continue;
      const v = this.rack.status(x, t, s.bpm);
      const level = tile.querySelector('input')!;
      level.style.setProperty('--pct', percent(v.level));
      if (Math.abs(level.valueAsNumber - v.level) > 0.0001) level.value = String(v.level);
      const info = tile.querySelector('.pb-info span')!;
      const status = v.muted
        ? 'Muted'
        : v.queued
        ? 'Queued'
        : v.tail
          ? 'Fading'
          : v.bump
            ? v.hold === 'swop' ? 'Swop' : v.hold === 'temp' ? 'Temp' : 'Bump'
            : v.on
              ? x.mode === 'manual'
                ? 'Active'
                : modes[x.mode]
              : modes[x.mode];
      const update = (target: Element, text: string) => {
        if (target.textContent !== text) target.textContent = text;
      };
      const assertion = x.steps[v.step]?.assert;
      update(info, status + (x.assertAll || assertion==='all' ? ' ◆' : assertion ? ' ◇' : ''));
      const assert = tile.querySelector<HTMLButtonElement>('[data-pb=assert]');
      if (assert) assert.disabled = this.replay || takes || !(v.on || v.bump);
      update(tile.querySelector('output')!, percent(v.level));
      update(
        tile.querySelector('small')!,
        x.steps.length > 1
          ? v.step + 1 + ' / ' + x.steps.length
          : x.trackingPriority !== undefined ? ''
          : x.motion
            ? 'Move'
            : x.blend === 'htp'
              ? 'HTP'
              : x.mode !== 'manual'
                ? x.beat + ' bt'
                : '',
      );
      tile.classList.toggle('pb-on', v.on || v.tail || v.bump);
      tile.classList.toggle('pb-queued', v.queued);
      tile.classList.toggle('pb-held', v.bump);
      tile.style.setProperty('--level', v.output.toFixed(3));
      tile.style.setProperty('--beat', String(v.progress));
      for (const pad of pads) {
        const { press } = assignment(x, pad);
        const b = tile.querySelector<HTMLButtonElement>('[data-pb=' + pad + ']')!;
        const held = v.hold === press;
        b.classList.toggle('pb-down', held);
        b.setAttribute('aria-pressed', String(held || ((press === 'go' || press === 'toggle') && v.on)));
      }
    }
  }
  private log(x: Executor, a: EventType, v?: number, t = this.h.time(), target?: ClaimTarget) {
    if (!this.rec) return;
    try {
      this.rec.append(clamp(t, 0, this.h.show().duration), x, a, v, target);
    } catch (e) {
      const rec = this.rec;
      this.rec = undefined;
      queueMicrotask(() => {
        this.store(rec);
        toast(e);
      });
    }
  }
  private perform(x: Executor, a: EventType, value?: number) {
    if (this.replay || this.h.setTakes() || (a !== 'release' && a !== 'off' && (!this.h.live() || !this.h.available())))
      return;
    if (a === 'off') this.grips.forget(x);
    const delay = a === 'go' ? this.h.delay() : 0;
    const t = this.rec ? this.h.time() : now();
    if (delay > 0) this.rack.queue(x, t + delay / 1000);
    else {
      this.rack.advance(t, this.h.show().bpm, this.fired);
      this.rack.change(x, a, t, this.h.show().bpm, value);
      this.log(x, a, value, t);
    }
    this.paint(t, true);
    this.h.dirty();
  }
  private fired = (x: Executor, t: number) => this.log(x, 'go', undefined, t);
  private press(id: string, n: number, pad: Pad) {
    const x = this.slot(n);
    if (!x || this.replay || this.h.setTakes() || !this.h.live() || !this.h.available()) return;
    this.grips.down(id, x, pad);
  }
  private lift(id: string, cancel = false) {
    this.grips.up(id, cancel || dialog.open || document.hidden || !this.h.live() || !this.h.available());
  }
  releaseHeld() {
    this.grips.cancel();
  }
  /** MIDI notes operate on the visible page. Releases remember the original slot. */
  midi(data: Uint8Array, channel: number) {
    const [status, n, v] = data,
      op = status & 240;
    if ((status & 15) + 1 !== channel || data.length !== 3) return;
    const note = op === 144 || op === 128;
    const number = note ? n - 36 : n - 20;
    if (note && number >= 0 && number < 24 && (op === 128 || !v)) {
      this.lift('m' + n);
      return;
    }
    if (dialog.open || document.hidden || this.hidden || (!v && note)) return;
    const x = this.slot(this.nth((number % 8) + 1));
    if (number < 0 || !x) return;
    if (op === 176 && number < 8) {
      const level = midiLevel(x, this.rack.level(x), v);
      if (level !== undefined) this.perform(x, 'level', level);
    }
    if (op === 144 && number < 24) this.press('m' + n, x.slot, pads[Math.floor(number / 8)]);
  }
  key(e: KeyboardEvent) {
    if (!this.h.live() || e.ctrlKey || e.altKey || e.metaKey || !this.h.available()) return false;
    if (e.key === 'Escape' && this.running) {
      if (!e.repeat) this.clear();
      return true;
    }
    if (this.hidden || !/^Digit[1-8]$/.test(e.code)) return false;
    if (!e.repeat) {
      const n = this.nth(Number(e.code.slice(-1)));
      this.press(e.code, n, e.shiftKey ? 'flash' : 'go');
    }
    return true;
  }
  private clear() {
    if (this.h.setTakes()) {
      this.rack.reset();
      this.h.stopSetTakes();
      this.render();
      this.h.dirty();
      toast('Take replay off for this set · Manual playbacks available.');
      return;
    }
    if (this.replay) {
      this.stopReplay();
      return;
    }
    this.rack.cancel();
    this.releaseHeld();
    this.paint(this.rec ? this.h.time() : now(), true);
    for (const x of this.rack.active()) this.perform(x, 'off');
  }
  private stopReplay() {
    this.replay = false;
    this.page = this.returnPage;
    this.rack.reset();
    this.h.dirty();
    this.render();
  }
  private finish(end = this.h.time()) {
    const rec = this.rec;
    if (!rec) return;
    this.rec = undefined;
    const at = clamp(Math.max(rec.events.at(-1)?.at ?? 0, end), 0, this.h.show().duration);
    for (const x of this.rack.active()) if (rec.events.length < 8192) rec.append(at, x, 'off');
    this.store(rec);
  }
  private store(rec: TakeRecorder) {
    if (rec.events.length) {
      this.save({ ...this.materialize(), take: rec.events });
      toast(rec.events.length + ' actions saved · Replay to rehearse or edit the event list.');
    } else {
      this.rack.reset();
      this.render();
      toast('No actions recorded. The show is unchanged.');
    }
  }
  private async run(replay: boolean, restart: boolean) {
    const h = this.h,
      s = h.show();
    h.editable();
    if (!h.followable())
      throw Error('Select the demo or an audio file and stop external timecode to rehearse.');
    if (this.rehearsing) return;
    if (replay && !s.take?.length) return;
    if (!replay && s.take?.length && !confirm('Replace the recorded take when you stop? Undo restores it.'))
      return;
    if (replay) {
      this.returnPage = this.page;
      const at = h.time();
      if (restart || at < s.take![0].at || at >= s.take!.at(-1)!.at - 0.5)
        h.seek(Math.max(0, s.take![0].at - 0.5));
    }
    this.saving = true;
    try {
      await h.start();
    } finally {
      this.saving = false;
    }
    if (!h.live() || h.show() !== s || !h.followable()) return;
    h.editable();
    this.releaseHeld();
    this.rack.reset();
    if (replay) {
      this.replay = true;
      this.eventTime = h.time();
      const x = s.executors?.find((x) => x.id === s.take?.[0].executor);
      if (x) this.focusSlot(x.slot);
    } else {
      this.eventTime = h.time();
      this.rec = new TakeRecorder(this.eventTime);
    }
    this.render();
    h.dirty();
    toast(
      replay
        ? 'Preview · Press Stop or Esc to exit replay.'
        : 'Recording playbacks · Keys 1–8 press the left button. Shift + number presses the middle button.',
    );
  }
  private async action(a: string, n: number, restart: boolean) {
    if (!this.h.live()) return;
    if (a === 'prev' || a === 'next') {
      this.page = ((this.page + (a === 'prev' ? 6 : 8)) % 8) + 1;
      this.render();
      return;
    }
    if (a === 'clear' || (a === 'replay' && this.h.setTakes())) return this.clear();
    if (a === 'assert') {
      const x = this.slot(n);
      if (x) this.perform(x, a);
      return;
    }
    if (a === 'tracking') {
      const x = this.slot(n);
      if (!x) return;
      if (this.list.some((item) => item.sequenceSource === x.id))
        throw Error('Detach linked playbacks before converting their source to tracking.');
      let readOnly = this.rehearsing || this.h.setTakes();
      if (!readOnly) {
        try { this.h.editable(); } catch { readOnly = true; }
      }
      const s = this.materialize();
      const stamp = () => this.rehearsing || this.h.setTakes() ? this.h.time() : now();
      const recording = this.rec;
      const reclaim = (target: ClaimTarget, expectedStep: number) => {
        if (this.h.show().executors !== s.executors || this.slot(n) !== x || recording !== this.rec ||
            this.replay || this.h.setTakes() || !this.h.live() || !this.h.available()) return false;
        const t = stamp();
        this.rack.advance(t, s.bpm, this.fired);
        const status = this.rack.status(x, t, s.bpm);
        if (status.step !== expectedStep || !status.output ||
            !this.rack.change(x, 'reclaim', t, s.bpm, undefined, target)) return false;
        this.log(x, 'reclaim', undefined, t, target);
        this.paint(t, true);
        this.h.dirty();
        return true;
      };
      return openPlaybackTracking(s, x, this.rack.status(x, stamp(), s.bpm).step,
        () => this.rack.sample(stamp(), s.bpm), this.save, readOnly,
        x.trackingPriority !== undefined && !this.replay && !this.saving && !this.h.setTakes() &&
          this.h.available() ? reclaim : undefined, !!recording);
    }
    if (a === 'record' && this.rec) return this.finish();
    if (a === 'replay' && this.replay) return this.stopReplay();
    if (this.rehearsing) throw Error('Stop the recording or replay before editing.');
    if (a === 'record' || a === 'replay') return this.run(a === 'replay', restart);
    this.h.editable();
    this.releaseHeld();
    const s = this.materialize();
    if (a === 'sheet') return openTakeEditor(s, this.save, this.h.seek);
    if (a === 'edit') return programSlot(s, n, this.h.cue(), this.save, this.h.audition);
    if (a === 'build') return openBuilder(s, this.page, this.save, this.h.time, this.h.previewPage);
  }
  frame(at: number): ExecutorFrame[] | undefined {
    // Purely follow the installed song. Never start/seek the player, call
    // editable(), or write into the recorded take. A song switch leaves
    // the desk and clears this rack before installing the next show.
    if (this.h.setTakes()) {
      const show = this.h.show();
      const frames = show.take?.length ? this.rack.read(show, at) : undefined;
      this.paint(at);
      if (frames?.length || this.lastPlaying) this.h.dirty();
      this.lastPlaying = !!frames?.length;
      return frames;
    }
    if (this.rec && at >= this.h.show().duration) {
      this.finish(at);
      return;
    }
    if (this.rec && at + 0.02 < this.eventTime) {
      this.finish(this.eventTime);
      return;
    }
    if (this.rec) this.eventTime = at;
    const t = this.replay || this.rec ? at : now();
    if (
      this.replay &&
      (at >= this.h.show().duration ||
        (at + 0.02 < this.eventTime && at < 0.25 && this.eventTime > this.h.show().duration - 0.5))
    ) {
      this.stopReplay();
      return;
    }
    if (this.replay) this.eventTime = at;
    if (!this.running && !this.lastPlaying) return;
    const frames = this.replay
      ? this.rack.read(this.h.show(), at)
      : this.rack.advance(t, this.h.show().bpm, this.fired);
    this.paint(t, !this.running);
    this.lastPlaying = this.running;
    this.h.dirty();
    return frames;
  }
}
function toastError(e: unknown) {
  toast(e, 5200);
}
