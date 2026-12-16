import { attached, openMonitor, type MonitorScreen, type MonitorTransport } from './operatorMonitor';
import { visibleColors } from './arcColor';
import { callLabel } from './callNumbers';
import { cueDuration } from './transition';
import type { SetRun } from './setRun';
import type { CueStack } from './cueStack';
import type { AudioAnalysisFrame } from '../types';
import { triggerLabel, type Cue, type Show } from './model';
import { clock, pad } from './ui';

export const launchModes = { now: 'Immediate', beat: 'Next beat', bar: 'Next bar' };
export type Launch = keyof typeof launchModes;
export function launchDelay(launch: Launch, a: AudioAnalysisFrame, bpm: number) {
  if (launch === 'now') return 0;
  const span = launch === 'bar' ? 4 : 1;
  const within = (launch === 'bar' ? (a.barBeat ?? 0) : 0) + (a.beatPhase ?? 0);
  return (Math.max(0, span - within) * 60000) / Math.max(40, bpm || 120);
}

function stackCountdown(stack: CueStack, next: Cue) {
  if (!stack.automatic) return 'Manual GO';
  const label = triggerLabel(next.trigger);
  if (next.trigger?.kind === 'hit') return label + ' · ' + Math.round(stack.signalLevel * 100) + '% input';
  const left = stack.remaining;
  if (left === null) return label;
  const countdown = left < 60 ? (Math.ceil(left * 100) / 100).toFixed(2) + ' s' : clock(Math.ceil(left));
  return label + ' · ' + countdown + ' left';
}

const defaultTransport: MonitorTransport = { playing: true, output: false, source: 'timeline' };

function countdown(seconds: number) {
  const hundredths = Math.max(0, Math.ceil(seconds * 100));
  return clock(Math.floor(hundredths / 100)) + '.' + pad(hundredths % 100);
}

function transportLabel(status: MonitorTransport, follow: boolean, stack?: CueStack) {
  if (stack) {
    if (stack.paused) return 'Stack paused';
    if (!stack.started) return 'Ready for GO';
    return stack.automatic ? 'Auto advance' : 'Manual GO';
  }
  if (status.source === 'console') return 'Console input';
  if (status.source === 'msc') return 'Show control';
  if (status.source === 'external') return status.locked ? 'Clock locked' : 'Clock hold';
  if (!follow) return status.playing ? 'Cue held · Track playing' : 'Cue held';
  return status.playing ? 'Playing' : 'Paused';
}

const sourceNames = {
  timeline: 'Timeline',
  external: 'Timecode',
  msc: 'MIDI Show Control',
  director: 'Show Director',
  console: 'Console input',
};

export class CueMonitor {
  private screen?: MonitorScreen;
  private last = -Infinity;

  open() {
    if (this.screen && attached(this.screen)) {
      this.screen.window.focus();
      return;
    }
    this.screen = openMonitor();
    this.last = -Infinity;
  }

  update(
    now: number,
    s: Show,
    i: number,
    t: number,
    follow: boolean,
    black: boolean,
    queued?: number,
    externalClock = '',
    run?: SetRun,
    stack?: CueStack,
    transport: MonitorTransport = defaultTransport,
  ) {
    const screen = this.screen;
    if (!screen || now - this.last < 55) return;
    if (!attached(screen)) {
      this.screen = undefined;
      return;
    }
    this.last = now;
    try {
      const doc = screen.document;
      const node = (id: string) => doc.getElementById(id)!;
      const label = (key: string, value: string) => {
        const el = node(key);
        if (el.textContent !== value) {
          el.textContent = value;
          if (key === 'notes' || key === 'nextNotes') el.scrollTop = 0;
        }
      };
      const index = stack?.current ?? i,
        c = s.cues[index],
        j = stack?.next ?? queued ?? index + 1,
        n = s.cues[j]; // Stack uses -1 for the end. Never wrap to the final cue.
      if (!c) return;
      const nextSong = n ? undefined : run?.nextItem;
      const external = transport.source === 'external';
      const consoleInput = transport.source === 'console';
      const msc = transport.source === 'msc';
      const director = transport.source === 'director';
      const liveDirector = director && transport.liveDirector;
      const singleLook = consoleInput || (director && (liveDirector || !follow));
      const timed = follow && !singleLook && !msc && (!external || transport.locked);
      const moving = external ? !!transport.locked : transport.playing;
      doc.body.toggleAttribute('data-paused', stack ? stack.paused : !consoleInput && !(follow && !msc && moving));
      doc.body.toggleAttribute('data-output', transport.output);
      doc.body.toggleAttribute('data-black', black);
      node('black').hidden = !black;
      label('output', transport.output ? 'Output connected' : 'Preview');
      label('transport', transportLabel(transport, follow, stack));
      label('source', stack ? 'Live stack' : sourceNames[transport.source]);
      label('sequence', singleLook ? '' : 'Row ' + (index + 1) + ' of ' + s.cues.length);
      label('show', run ? pad(run.index + 1) + ' / ' + pad(run.list.items.length) + '  ·  ' + run.item.name : s.name);
      label('clock', consoleInput ? '' : clock(stack?.time ?? t, true));
      label('cue', singleLook ? c.name : callLabel(c, index) + '  ' + c.name);
      label('notes', [run?.item.notes, c.notes].filter(Boolean).join('\n'));
      let progress = 0;
      let meter = '';
      let countLabel = '';
      if (stack) {
        const phase = stack.paused || stack.remaining === null ? stack.status : clock(stack.age, true);
        const fade = stack.mix < 1 ? ' · Fade ' + Math.floor(stack.mix * 100) + '%' : '';
        label('state', 'Program · Live stack · ' + phase + ' · ' + Math.round(stack.rate * 100) + '% rate' + fade);
        label(
          'standby',
          n
            ? 'Standby · ' + (stack.automatic ? 'Auto' : 'GO') + ' ' + callLabel(n, j)
            : nextSong ? 'Standby song' : 'Stack complete',
        );
        label('until', n ? stackCountdown(stack, n) : nextSong ? 'Manual GO' : '');
        progress = stack.automatic ? stack.progress : stack.mix;
        meter = stack.automatic ? (n?.trigger?.kind === 'hit' ? 'Trigger level' : 'Automatic advance') : 'Fade';
      } else {
        const state = msc || external || consoleInput ? externalClock
          : follow ? externalClock || 'Following track' : 'Manual hold';
        label('state', consoleInput ? state : state + ' · ' + cueDuration(c).toFixed(2) + ' s fade');
        label('standby', singleLook ? 'Control' : nextSong ? 'Standby song' : queued != null ? 'Queued cue' : 'Next cue');
        let until = '';
        if (queued != null) {
          until = transport.queuedAt == null ? 'Queued' : countdown((transport.queuedAt - now) / 1000);
          if (transport.queuedAt != null) countLabel = 'Launch in';
        } else if (n && timed) {
          until = countdown(n.time - t);
          countLabel = moving ? 'Starts in' : 'Time to cue';
        } else if (n) {
          until = external ? 'Awaiting clock' : msc ? 'MSC GO' : 'Manual GO';
        } else if (nextSong && run) {
          const handoff = external ? 'Timecode hold' : msc ? 'MIDI hold'
            : run.transition === 'Auto next' && (!follow || black || document.hidden)
              ? 'Manual GO' : run.transition;
          until = handoff + (handoff === 'Auto next' ? ' · ' + countdown(s.duration - t) : '');
        }
        label('until', until);
        if (timed && queued == null && (n?.time ?? s.duration) > c.time) {
          progress = Math.min(1, Math.max(0, (t - c.time) / ((n?.time ?? s.duration) - c.time)));
          meter = 'Cue progress';
        }
      }
      label('countLabel', countLabel);
      let nextLabel = 'End of cue list';
      if (n) nextLabel = callLabel(n, j) + '  ' + n.name;
      else if (nextSong && run) nextLabel = pad(run.standby + 1) + '  ' + nextSong.name;
      else if (run) nextLabel = 'End of set';
      else if (stack) nextLabel = 'End of stack';
      else if (consoleInput) nextLabel = 'Listening to console';
      else if (director && !follow) nextLabel = 'Look held';
      else if (liveDirector) nextLabel = moving ? 'Following live music' : 'Waiting for music';
      label('next', nextLabel);
      label('nextNotes', n?.notes ?? nextSong?.notes ?? '');
      node('progress').style.visibility = meter ? 'visible' : 'hidden';
      node('progress').setAttribute('aria-label', meter || 'Cue progress');
      node('progress').setAttribute('aria-valuenow', String(Math.round(progress * 100)));
      node('fill').style.width = progress * 100 + '%';
      const layer = consoleInput ? undefined : c.layers.findLast(l => l.enabled);
      node('palette').hidden = !layer;
      if (layer) {
        const palette = visibleColors(c, layer);
        for (const [slot, color] of palette.entries()) node('ink' + slot).style.backgroundColor = color;
      }
      screen.received();
    } catch {
      // A monitor failure must never interrupt the primary desk.
      this.close();
    }
  }

  close() {
    const screen = this.screen;
    this.screen = undefined;
    if (!screen || !attached(screen)) return;
    screen.dispose();
    screen.window.close();
  }
}
